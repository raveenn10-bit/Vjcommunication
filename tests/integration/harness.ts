import { readdirSync, readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { pickDatabase } from "../../apps/api/src/lib";
import { app } from "../../apps/api/src/index";
import { bootstrap, hashPassword, insert } from "../../scripts/bootstrap-lib.mjs";

const DIR = new URL("../../packages/db/migrations/", import.meta.url);
/** Splits on a `;` that ends an unindented statement, so trigger bodies stay whole. */
const split = (s: string) => s.replace(/^--.*$/gm, "").split(/;\s*\n(?=\S)|;\s*$/).map((x) => x.trim()).filter(Boolean);
export const PW = "test-password-1", ORIGIN = "http://localhost:8787";
const hash = hashPassword(PW);

export async function setup() {
  // An in-memory local D1 and R2; no account and no saved files.
  const mf = await getPlatformProxy<any>({ configPath: "wrangler.local.jsonc", persist: false });
  const db = mf.env.DB as D1Database;
  const exec = (list: string[]) => db.batch(list.map((s) => db.prepare(s)));
  for (const f of readdirSync(DIR).sort()) await exec(split(readFileSync(new URL(f, DIR), "utf8")));
  const b = bootstrap({ businessName: "Test Shop", ownerLogin: "owner", ownerName: "Owner", ownerPassword: PW, ids: { biz: "biz", owner: "owner", rOwner: "rO", rManager: "rM", rCashier: "rC", tpl: "tpl", tv: "tv1" } });
  const t = new Date().toISOString(), extra: string[] = [];
  for (const [id, code] of [["b1", "MAIN"], ["b2", "TWN"]] as const) extra.push(insert("branches", { id, business_id: "biz", code, name: code, created_at: t }));
  for (const [id, br, role] of [["manager", "b1", "rM"], ["cashier", "b1", "rC"], ["cashier2", "b2", "rC"]] as const)
    extra.push(insert("users", { id, business_id: "biz", normalized_login: id, password_hash: hash, display_name: id, created_at: t }), insert("user_branch_roles", { business_id: "biz", user_id: id, branch_id: br, role_id: role }));
  await exec([...b.sql, ...extra].map((s) => s.replace(/;$/, "")));
  const env = { DB: db, ASSETS_BUCKET: mf.env.ASSETS_BUCKET, ENVIRONMENT: "local", PIN_PEPPER: "test-pepper", ALLOWED_ORIGINS: ORIGIN } as any;
  const client = (cookie: string) => async (method: string, path: string, data?: unknown, headers: Record<string, string> = {}) => {
    const raw = data instanceof Uint8Array;
    const r = await app.request(`/api/v1${path}`, { method, headers: { Cookie: cookie, Origin: ORIGIN, "X-VJ-Client": "1", ...(method === "POST" ? { "Idempotency-Key": crypto.randomUUID() } : {}), ...headers }, body: data === undefined ? undefined : raw ? (data as any) : JSON.stringify(data) }, pickDatabase(new Request(`${ORIGIN}/api/v1${path}`, { headers: { Cookie: cookie } }), env));
    const text = await r.text();
    let json: any = {}; try { json = JSON.parse(text); } catch { /* CSV */ }
    return { status: r.status, data: json.data, meta: json.meta, error: json.error, text, headers: r.headers };
  };
  const login = async (login: string, password = PW) => {
    const r = await client("")("POST", "/auth/login", { login, password });
    return { ...r, call: client((r.headers.get("set-cookie") ?? "").split(";")[0]!) };
  };
  return { mf, db, env, client, login };
}
export type Call = ReturnType<Awaited<ReturnType<typeof setup>>["client"]>;

export const mkProduct = async (call: Call, o: Record<string, unknown> = {}, stock?: { branchId?: string; quantity: number; unitCostMinor: number }) => {
  const r = await call("POST", "/products", { sku: `S${crypto.randomUUID().slice(0, 8)}`, nameEn: "Item", kind: "STOCK", sellingMinor: 5000, ...o });
  if (r.status !== 201) throw new Error(JSON.stringify(r.error));
  if (stock) { const a = await call("POST", "/inventory/adjustments", { branchId: "b1", kind: "OPENING", reason: "opening", ...stock, productId: r.data.id }); if (a.status !== 201) throw new Error(JSON.stringify(a.error)); }
  return r.data.id as string;
};
export const openShift = (call: Call, branchId = "b1", openingFloatMinor = 100000) => call("POST", "/cash-sessions/open", { branchId, openingFloatMinor });
/** Quotes, then builds a sale paid in cash unless `pay` says otherwise. */
export async function prepare(call: Call, items: Record<string, unknown>[], o: Record<string, any> = {}) {
  const branchId = o.branchId ?? "b1", q = await call("POST", "/sales/quote", { branchId, items, billDiscountMinor: o.billDiscountMinor ?? 0 });
  if (q.status !== 200) return { q, input: null as any };
  const total = q.data.totalMinor;
  return { q, input: { branchId, items, billDiscountMinor: 0, quoteVersion: q.data.quoteVersion, expectedTotalMinor: total, payments: [{ method: "cash", appliedMinor: total, tenderedMinor: o.tender ?? total }], ...o.set } };
}
export async function sell(call: Call, items: Record<string, unknown>[], o: Record<string, any> = {}) {
  const { q, input } = await prepare(call, items, { ...o, set: { ...(o.billDiscountMinor ? { billDiscountMinor: o.billDiscountMinor } : {}), ...o.set } });
  return input ? call("POST", "/sales", input, o.key ? { "Idempotency-Key": o.key } : {}) : q;
}
