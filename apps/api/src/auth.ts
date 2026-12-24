import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { LoginInput, PasswordInput, SetupInput } from "@vj/contracts";
import { ApiError, audit, body, DEMO_COOKIE, now, run, sha256, uid, type Actor, type AppEnv, type Ctx, type Row } from "./lib";

// 100,000 is the most PBKDF2 iterations that Workers' Web Crypto accepts.
const ITER = 100_000, HOURS = 12, COOKIE = "vj_session";
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function derive(pw: string, salt: Uint8Array, iterations: number) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, k, 256));
}
export async function hashPassword(pw: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITER}$${b64(salt)}$${b64(await derive(pw, salt, ITER))}`;
}
async function verifyPassword(pw: string, stored: string) {
  const [, iter, salt, want] = stored.split("$");
  const got = await derive(pw, unb64(salt!), Number(iter)), w = unb64(want!);
  let diff = got.length ^ w.length;
  for (let i = 0; i < got.length; i++) diff |= got[i]! ^ (w[i] ?? 0);
  return diff === 0;
}
const DUMMY = `pbkdf2$${ITER}$${b64(new Uint8Array(16))}$${b64(new Uint8Array(32))}`;

const cookieName = (c: Ctx) => (c.env.DEMO_MODE ? DEMO_COOKIE : COOKIE);
async function startSession(c: Ctx, userId: string, authVersion: number, name = cookieName(c), db = c.env.DB) {
  const token = b64(crypto.getRandomValues(new Uint8Array(32))).replace(/[+/=]/g, (x) => ({ "+": "-", "/": "_", "=": "" })[x]!);
  const t = now(), exp = new Date(Date.now() + HOURS * 3600_000).toISOString();
  setCookie(c, name, token, { httpOnly: true, sameSite: "Strict", secure: c.env.ENVIRONMENT !== "local", path: "/", maxAge: HOURS * 3600 });
  return db.prepare("INSERT INTO sessions (token_hash, user_id, auth_version, expires_at, last_seen, created_at) VALUES (?,?,?,?,?,?)").bind(await sha256(token), userId, authVersion, exp, t, t);
}

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const token = getCookie(c, cookieName(c)), denied = new ApiError(401, "UNAUTHENTICATED", "Sign in to continue");
  if (!token) throw denied;
  const db = c.env.DB, th = await sha256(token);
  const s = await db.prepare(`SELECT u.id, u.business_id, u.normalized_login, u.display_name, s.last_seen FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.active=1 AND u.auth_version = s.auth_version`).bind(th, now()).first<Row>();
  if (!s) {
    // An ended demo must not lock the owner out of the real system.
    if (c.env.DEMO_MODE) { deleteCookie(c, DEMO_COOKIE, { path: "/" }); throw new ApiError(409, "MODE_CHANGED", "Demo mode has ended"); }
    throw denied;
  }
  const [biz, bizPerms, branches, perms] = await db.batch<Row>([
    db.prepare("SELECT r.name, r.reserved, r.max_discount_bp FROM user_business_roles ub JOIN roles r ON r.id=ub.role_id WHERE ub.user_id=?").bind(s.id),
    db.prepare("SELECT permission_code AS p FROM user_business_roles ub JOIN role_permissions rp ON rp.role_id=ub.role_id WHERE ub.user_id=?").bind(s.id),
    db.prepare("SELECT b.id, b.code, b.name, b.active, r.id AS role_id, r.name AS role_name, r.max_discount_bp FROM branches b LEFT JOIN user_branch_roles x ON x.branch_id=b.id AND x.user_id=? LEFT JOIN roles r ON r.id=x.role_id WHERE b.business_id=? ORDER BY b.code").bind(s.id, s.business_id),
    db.prepare("SELECT x.branch_id, rp.permission_code AS p FROM user_branch_roles x JOIN role_permissions rp ON rp.role_id=x.role_id WHERE x.user_id=?").bind(s.id),
  ]);
  const role = biz!.results[0], businessPerms = new Set(bizPerms!.results.map((r) => r.p as string));
  const map: Actor["branches"] = new Map();
  for (const b of branches!.results) if (role || b.role_id)
    map.set(b.id, { id: b.id, code: b.code, name: b.name, active: !!b.active, roleName: b.role_name ?? role?.name, maxDiscountBp: Math.max(role?.max_discount_bp ?? 0, b.max_discount_bp ?? 0),
      perms: new Set([...businessPerms, ...perms!.results.filter((p) => p.branch_id === b.id).map((p) => p.p as string)]) });
  c.set("user", { id: s.id, businessId: s.business_id, login: s.normalized_login, displayName: s.display_name, tokenHash: th, businessPerms, isOwner: !!role?.reserved && role.name === "Owner", roleName: role?.name ?? null, branches: map });
  if (Date.now() - Date.parse(s.last_seen) > 300_000) await db.prepare("UPDATE sessions SET last_seen=? WHERE token_hash=?").bind(now(), th).run();
  await next();
});

export const publicAuth = new Hono<AppEnv>().post("/auth/login", async (c) => {
  const { login, password } = await body(c, LoginInput), db = c.env.DB, name = login.toLowerCase();
  const ip = c.req.header("CF-Connecting-IP") ?? "local", byLogin = `l:${name}|${ip}`, byIp = `i:${ip}`, since = new Date(Date.now() - 900_000).toISOString();
  const n = await db.prepare("SELECT SUM(bucket=?) AS a, SUM(bucket=?) AS b FROM login_attempts WHERE bucket IN (?,?) AND at > ?").bind(byLogin, byIp, byLogin, byIp, since).first<Row>();
  if ((n?.a ?? 0) >= 5 || (n?.b ?? 0) >= 40) throw new ApiError(429, "TOO_MANY_ATTEMPTS", "Too many attempts. Wait 15 minutes and try again");
  const u = await db.prepare("SELECT id, business_id, password_hash, active, auth_version FROM users WHERE normalized_login=?").bind(name).first<Row>();
  const ok = await verifyPassword(password, u?.password_hash ?? DUMMY);
  if (!u || !ok || !u.active) {
    await db.batch([byLogin, byIp].map((b) => db.prepare("INSERT INTO login_attempts (bucket, at) VALUES (?,?)").bind(b, now())));
    throw new ApiError(401, "BAD_LOGIN", "The username or password is not correct");
  }
  await db.batch([
    db.prepare("DELETE FROM login_attempts WHERE bucket=? OR at < ?").bind(byLogin, new Date(Date.now() - 86400_000).toISOString()),
    db.prepare("DELETE FROM sessions WHERE user_id=? AND (expires_at < ? OR revoked_at IS NOT NULL)").bind(u.id, now()),
    await startSession(c, u.id, u.auth_version),
    db.prepare("INSERT INTO audit_logs (id,business_id,actor_id,action,target_type,target_id,request_id,created_at) VALUES (?,?,?,?,?,?,?,?)").bind(uid(), u.business_id, u.id, "auth.login", "user", u.id, c.var.requestId, now()),
  ]);
  return c.json({ data: { ok: true } });
});

publicAuth.post("/auth/setup", async (c) => {
  const i = await body(c, SetupInput), db = c.env.DB, h = await sha256(i.token), t = now(), id = uid();
  const s = await db.prepare("SELECT business_id, role_id, used_at FROM setup_tokens WHERE token_hash=? AND expires_at>?").bind(h, t).first<Row>();
  if (!s) throw new ApiError(403, "SETUP_LINK", "This setup link is not valid or has ended");
  await run(c, [
    db.prepare("UPDATE setup_tokens SET used_at=? WHERE token_hash=?").bind(t, h),
    db.prepare("INSERT INTO users (id,business_id,normalized_login,password_hash,display_name,created_at) VALUES (?,?,?,?,?,?)").bind(id, s.business_id, i.login, await hashPassword(i.password), i.displayName, t),
    db.prepare("INSERT INTO user_business_roles (business_id,user_id,role_id) VALUES (?,?,?)").bind(s.business_id, id, s.role_id),
    await startSession(c, id, 1),
    db.prepare("INSERT INTO audit_logs (id,business_id,actor_id,action,target_type,target_id,request_id,created_at) VALUES (?,?,?,?,?,?,?,?)").bind(uid(), s.business_id, id, "auth.setup", "user", id, c.var.requestId, t),
  ]);
  return c.json({ data: { ok: true } }, 201);
});

export const auth = new Hono<AppEnv>()
  .post("/auth/logout", async (c) => {
    await c.env.DB.prepare("UPDATE sessions SET revoked_at=? WHERE token_hash=?").bind(now(), c.var.user.tokenHash).run();
    deleteCookie(c, cookieName(c), { path: "/" });
    return c.json({ data: { ok: true } });
  })
  .post("/auth/demo", async (c) => {
    // Only a real owner can switch it on. They act as the demo owner in the demo database; their real sign-in stays as it is.
    const u = c.var.user, demo = c.env.DEMO_DB;
    if (!u.isOwner) throw new ApiError(403, "FORBIDDEN", "You do not have permission for this");
    if (!demo) throw new ApiError(409, "NO_DEMO", "Demo mode is not available here");
    const d = await demo.prepare("SELECT u.id, u.auth_version FROM users u JOIN user_business_roles x ON x.user_id=u.id JOIN roles r ON r.id=x.role_id WHERE u.active=1 AND r.reserved=1 AND r.name='Owner' LIMIT 1").first<Row>();
    if (!d) throw new ApiError(409, "NO_DEMO", "Demo mode is not available here");
    await demo.batch([await startSession(c, d.id, d.auth_version, DEMO_COOKIE, demo)]);
    await run(c, [audit(c, "auth.demo_on", "user", u.id)]);
    return c.json({ data: { ok: true } });
  })
  .get("/auth/me", async (c) => {
    const u = c.var.user;
    const b = await c.env.DB.prepare("SELECT display_name, locale, logo_asset_id, tax_policy_json, version FROM businesses WHERE id=?").bind(u.businessId).first<Row>();
    return c.json({ data: {
      id: u.id, login: u.login, displayName: u.displayName, isOwner: u.isOwner, roleName: u.roleName, businessPerms: [...u.businessPerms],
      branches: [...u.branches.values()].map((x) => ({ ...x, perms: [...x.perms] })),
      business: { displayName: b!.display_name, locale: b!.locale, logoAssetId: b!.logo_asset_id, tax: JSON.parse(b!.tax_policy_json), version: b!.version }, environment: c.env.ENVIRONMENT, demoMode: !!c.env.DEMO_MODE, demoAvailable: u.isOwner && !!c.env.DEMO_DB,
    } });
  })
  .post("/auth/change-password", async (c) => {
    const i = await body(c, PasswordInput), u = c.var.user, db = c.env.DB;
    const r = await db.prepare("SELECT password_hash, auth_version FROM users WHERE id=?").bind(u.id).first<Row>();
    if (!(await verifyPassword(i.currentPassword, r!.password_hash))) throw new ApiError(422, "VALIDATION", "The current password is not correct", { fieldErrors: { currentPassword: "Not correct" } });
    await run(c, [
      db.prepare("UPDATE users SET password_hash=?, auth_version=auth_version+1 WHERE id=?").bind(await hashPassword(i.newPassword), u.id),
      db.prepare("UPDATE sessions SET revoked_at=? WHERE user_id=?").bind(now(), u.id),
      await startSession(c, u.id, r!.auth_version + 1), audit(c, "auth.change_password", "user", u.id),
    ]);
    return c.json({ data: { ok: true } });
  });
