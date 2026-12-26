import type { Context } from "hono";
import type { z } from "zod";
import type { Permission } from "@vj/domain";

export interface Bindings { DB: D1Database; DEMO_DB?: D1Database; DEMO_MODE?: boolean; PIN_PEPPER?: string; QZ_KEY?: string; QZ_CERT?: string; ASSETS_BUCKET?: R2Bucket; ENVIRONMENT: string; ALLOWED_ORIGINS: string }
export interface BranchAccess { id: string; code: string; name: string; active: boolean; perms: Set<string>; maxDiscountBp: number; roleName: string }
export interface Actor { id: string; businessId: string; login: string; displayName: string; tokenHash: string; businessPerms: Set<string>; isOwner: boolean; roleName: string | null; branches: Map<string, BranchAccess> }
export type AppEnv = { Bindings: Bindings; Variables: { user: Actor; requestId: string } };
export type Ctx = Context<AppEnv>;
export type Row = Record<string, any>;

export const DEMO_COOKIE = "vj_demo";
/**
 * Demo mode: a request with the demo cookie uses the demo database for everything and cannot see the real one.
 * Sign-in and owner setup always use the real database, so a real password is never checked against demo data.
 */
export function pickDatabase(req: Request, env: Bindings): Bindings {
  const on = !!env.DEMO_DB && /(?:^|;\s*)vj_demo=[^;]/.test(req.headers.get("Cookie") ?? "") && !/\/auth\/(login|setup|device|pin-login)$/.test(new URL(req.url).pathname);
  return on ? { ...env, DB: env.DEMO_DB!, DEMO_DB: undefined, ASSETS_BUCKET: undefined, DEMO_MODE: true } : { ...env, DEMO_MODE: false };
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) { super(message); }
}
export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
export const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
export const sha256 = async (s: string | ArrayBuffer) => hex(await crypto.subtle.digest("SHA-256", typeof s === "string" ? new TextEncoder().encode(s) : s));

export async function body<T extends z.ZodType>(c: Ctx, schema: T): Promise<z.output<T>> {
  let raw: unknown;
  try { raw = await c.req.json(); } catch { throw new ApiError(400, "BAD_JSON", "The request was not valid JSON"); }
  const r = schema.safeParse(raw);
  if (r.success) return r.data;
  const fieldErrors: Record<string, string> = {};
  for (const i of r.error.issues) fieldErrors[i.path.join(".") || "_"] ??= i.message;
  throw new ApiError(422, "VALIDATION", "Check the highlighted fields", { fieldErrors });
}

export const can = (u: Actor, p: Permission, branchId: string) => u.branches.get(branchId)?.perms.has(p) ?? false;
export const canAny = (u: Actor, p: Permission) => u.businessPerms.has(p) || [...u.branches.values()].some((b) => b.perms.has(p));
const forbidden = () => new ApiError(403, "FORBIDDEN", "You do not have permission for this");
export function need(c: Ctx, p: Permission, branchId: string) { const u = c.var.user; if (!can(u, p, branchId)) throw forbidden(); return u; }
export function needAny(c: Ctx, p: Permission) { const u = c.var.user; if (!canAny(u, p)) throw forbidden(); return u; }
export function needBusiness(c: Ctx, p: Permission) { const u = c.var.user; if (!u.businessPerms.has(p)) throw forbidden(); return u; }
/** Branches where the user holds the permission, as JSON for `IN (SELECT value FROM json_each(?))`. Asking for one branch narrows it. */
export function scope(c: Ctx, p: Permission): { ids: string[]; json: string } {
  const want = c.req.query("branchId");
  const ids = [...c.var.user.branches.values()].filter((b) => b.perms.has(p) && (!want || b.id === want)).map((b) => b.id);
  if (!ids.length) throw forbidden();
  return { ids, json: JSON.stringify(ids) };
}
export const IN = "IN (SELECT value FROM json_each(?))";

export const audit = (c: Ctx, action: string, targetType: string, targetId: string, detail: unknown = {}, branchId: string | null = null) =>
  c.env.DB.prepare("INSERT INTO audit_logs (id, business_id, actor_id, branch_id, action, target_type, target_id, request_id, detail_json, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .bind(uid(), c.var.user.businessId, c.var.user.id, branchId, action, targetType, targetId, c.var.requestId, JSON.stringify(detail), now());

const KNOWN: Record<string, [number, string]> = {
  INSUFFICIENT_STOCK: [409, "There is not enough stock"], PRICE_CHANGED: [409, "A price or product changed. Check the bill again"],
  CREDIT_LIMIT: [409, "This goes over the customer's credit limit"], OVERPAYMENT: [409, "The amount is more than the customer owes"],
  SHIFT_CLOSED: [409, "This shift is closed. Open a shift first"], RETURN_CONFLICT: [409, "Another return was just made on this bill. Reload it"],
  RETURN_EXCEEDS_SALE: [409, "More items than were sold"], BRANCH_INACTIVE: [409, "This branch is not active"], NOT_A_STOCK_ITEM: [422, "Services have no stock"],
  SETUP_USED: [409, "This link was already used. Sign in instead"], IMMUTABLE_RECORD: [409, "Posted records cannot be changed"], SALE_UNBALANCED: [500, "The bill did not balance, so nothing was saved"], LAST_OWNER: [409, "At least one active owner is needed"],
};
export function dbError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  const m = String((e as Error)?.message ?? e);
  for (const [code, [status, msg]] of Object.entries(KNOWN)) if (m.includes(code)) return new ApiError(status, code, msg);
  if (m.includes("UNIQUE constraint failed: products.business_id, products.sku")) return new ApiError(409, "DUPLICATE", "This SKU is already used", { fieldErrors: { sku: "Already used" } });
  if (m.includes("product_barcodes")) return new ApiError(409, "DUPLICATE", "This barcode belongs to another product", { fieldErrors: { barcodes: "Already used" } });
  if (m.includes("UNIQUE constraint failed: cash_sessions")) return new ApiError(409, "SHIFT_OPEN", "You already have an open shift here");
  if (m.includes("UNIQUE constraint failed")) return new ApiError(409, "DUPLICATE", "A record with this name, number or phone already exists");
  if (m.includes("FOREIGN KEY constraint failed")) return new ApiError(422, "BAD_REFERENCE", "A selected record does not exist");
  console.error("db", m);
  return new ApiError(503, "DATABASE", "The database did not answer. Try again");
}
export const run = async (c: Ctx, stmts: D1PreparedStatement[]) => { try { return await c.env.DB.batch(stmts); } catch (e) { throw dbError(e); } };

/**
 * Posts once per Idempotency-Key. The key row is the first statement of the same D1 batch as the posting, so
 * a repeated or parallel request can never post twice, and a failed posting leaves no key behind.
 */
export async function postOnce(c: Ctx, operation: string, input: unknown, build: (id: string) => Promise<D1PreparedStatement[]>): Promise<{ id: string; replayed: boolean }> {
  const key = c.req.header("Idempotency-Key") ?? "";
  if (!/^[\w-]{8,80}$/.test(key)) throw new ApiError(400, "IDEMPOTENCY_KEY", "Idempotency-Key header is required");
  const u = c.var.user, hash = await sha256(JSON.stringify(input));
  const lookup = async () => {
    const r = await c.env.DB.prepare("SELECT request_hash, result_id FROM idempotency_keys WHERE business_id=? AND user_id=? AND operation=? AND key=?").bind(u.businessId, u.id, operation, key).first<Row>();
    if (!r) return null;
    if (r.request_hash !== hash) throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "This key was already used for a different request");
    return { id: r.result_id as string, replayed: true };
  };
  const prior = await lookup();
  if (prior) return prior;
  const id = uid(), stmts = await build(id);
  try {
    await c.env.DB.batch([c.env.DB.prepare("INSERT INTO idempotency_keys (business_id, user_id, operation, key, request_hash, result_id, created_at) VALUES (?,?,?,?,?,?,?)").bind(u.businessId, u.id, operation, key, hash, id, now()), ...stmts]);
  } catch (e) {
    const won = await lookup();
    if (won) return won;
    throw dbError(e);
  }
  return { id, replayed: false };
}

/** Next number of a branch series, for use inside the same batch as the bump. */
export const bumpSeries = (db: D1Database, branchId: string, series: string) =>
  db.prepare("INSERT INTO invoice_sequences (branch_id, series, next_number) VALUES (?,?,2) ON CONFLICT (branch_id, series) DO UPDATE SET next_number = next_number + 1").bind(branchId, series);
export const seriesSql = (series: "INV" | "RET" | "SET") =>
  `(SELECT b.code || '-${series === "INV" ? "" : `${series}-`}' || printf('%06d', q.next_number - 1) FROM invoice_sequences q JOIN branches b ON b.id = q.branch_id WHERE q.branch_id = ? AND q.series = '${series}')`;

export const openSession = (c: Ctx, branchId: string) =>
  c.env.DB.prepare("SELECT id FROM cash_sessions WHERE branch_id=? AND cashier_id=? AND status='OPEN'").bind(branchId, c.var.user.id).first<string>("id");
export async function needSession(c: Ctx, branchId: string) {
  const s = await openSession(c, branchId);
  if (!s) throw new ApiError(409, "NO_SHIFT", "Open your shift before taking or paying out cash");
  return s;
}
/**
 * Deletes a record that was never used. A record with history (a sold product, a customer with bills) must stay readable
 * on old bills, so it is hidden instead. `hide` is null when hiding makes no sense.
 */
export async function removeOrHide(c: Ctx, type: string, id: string, del: D1PreparedStatement[], hide: D1PreparedStatement[] | null, after: D1PreparedStatement[] = []): Promise<"deleted" | "hidden"> {
  try { await c.env.DB.batch([...del, ...after, audit(c, `${type}.delete`, type, id)]); return "deleted"; }
  catch (e) {
    if (!/FOREIGN KEY|IMMUTABLE_RECORD/.test(String(e))) throw String(e).includes("json_valid") ? new ApiError(409, "LAST_OWNER", "At least one active owner is needed") : dbError(e);
    if (!hide) throw new ApiError(409, "IN_USE", "This is still in use, so it cannot be deleted");
    await run(c, [...hide, audit(c, `${type}.hide`, type, id)]);
    return "hidden";
  }
}
export const page = (c: Ctx, max = 100) => ({ limit: Math.min(Math.max(Number(c.req.query("limit")) || 50, 1), max), cursor: c.req.query("cursor") ?? "" });
export const paged = (rows: Row[], limit: number, key: (r: Row) => string) => ({ data: rows.slice(0, limit), meta: { nextCursor: rows.length > limit ? key(rows[limit - 1]!) : null } });
/** Escapes LIKE wildcards typed by the user. */
export const like = (s: string) => `%${s.replace(/[\\%_]/g, "\\$&")}%`;
export function range(c: Ctx, today: string) {
  const ok = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);
  const to = ok(c.req.query("to")) ?? today, from = ok(c.req.query("from")) ?? to;
  if (from > to || Date.parse(to) - Date.parse(from) > 800 * 86400000) throw new ApiError(422, "BAD_RANGE", "Choose a valid date range of up to two years");
  return { from, to };
}

/** Private files: R2 when a bucket is connected, otherwise 1 MB pieces in D1. */
const CHUNK = 1_000_000;
export async function putFile(env: Bindings, key: string, data: Uint8Array, contentType: string) {
  if (env.ASSETS_BUCKET) { await env.ASSETS_BUCKET.put(key, data, { httpMetadata: { contentType } }); return; }
  const n = Math.ceil(data.length / CHUNK);
  if (n > 20) throw new ApiError(507, "FILE_TOO_LARGE", "The backup is too large for this storage. Connect an R2 bucket");
  await env.DB.batch(Array.from({ length: n }, (_, k) => env.DB.prepare("INSERT INTO file_chunks (key, n, body) VALUES (?,?,?)").bind(key, k, data.slice(k * CHUNK, (k + 1) * CHUNK).buffer)));
}
export async function getFile(env: Bindings, key: string): Promise<Uint8Array | null> {
  if (env.ASSETS_BUCKET) { const o = await env.ASSETS_BUCKET.get(key); return o && new Uint8Array(await o.arrayBuffer()); }
  const { results } = await env.DB.prepare("SELECT body FROM file_chunks WHERE key=? ORDER BY n").bind(key).all<{ body: number[] }>();
  if (!results.length) return null;
  const parts = results.map((r) => Uint8Array.from(r.body)), out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
