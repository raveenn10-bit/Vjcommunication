import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { ConfirmInput, LoginInput, PasswordInput, PinInput, PinLoginInput, SetupInput } from "@vj/contracts";
import { ApiError, audit, body, DEMO_COOKIE, now, run, sha256, uid, type Actor, type AppEnv, type Ctx, type Row } from "./lib";

// 100,000 is the most PBKDF2 iterations that Workers' Web Crypto accepts.
const ITER = 100_000, HOURS = 12, COOKIE = "vj_session", DEVICE = "vj_device", DEVICE_DAYS = 180, PIN_TRIES = 5, IDLE_HOURS = 4, FRESH_MS = 600_000;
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
/**
 * A 4-digit PIN has only 10,000 values, so its hash alone could be reversed from a stolen database.
 * Mixing in PIN_PEPPER, which lives only in the Worker's secrets, makes the database copy useless by itself.
 */
async function pepper(c: Ctx, pin: string) {
  if (!c.env.PIN_PEPPER) return pin;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(c.env.PIN_PEPPER), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64(new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(pin))));
}
/** Checks the signed-in person's own password. Tries are limited, so an unlocked till cannot be used to guess it. */
async function ownPassword(c: Ctx, password: string, field: string) {
  const db = c.env.DB, bucket = `c:${c.var.user.id}`, since = new Date(Date.now() - 900_000).toISOString();
  await db.prepare("INSERT INTO login_attempts (bucket, at) VALUES (?,?)").bind(bucket, now()).run();
  if ((await db.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE bucket=? AND at>?").bind(bucket, since).first<number>("n"))! > 5) throw new ApiError(429, "TOO_MANY_ATTEMPTS", "Too many attempts. Wait 15 minutes and try again");
  const h = await db.prepare("SELECT password_hash FROM users WHERE id=?").bind(c.var.user.id).first<string>("password_hash");
  if (!(await verifyPassword(password, h!))) throw new ApiError(422, "VALIDATION", "The password is not correct", { fieldErrors: { [field]: "Not correct" } });
  await db.prepare("DELETE FROM login_attempts WHERE bucket=?").bind(bucket).run();
}
/** Backups, staff and roles need the password within the last 10 minutes. A PIN or an unlocked screen is not enough. */
export const needFresh = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.env.DEMO_MODE) {
    const ok = await c.env.DB.prepare("SELECT 1 AS x FROM sessions WHERE token_hash=? AND via='password' AND created_at>?").bind(c.var.user.tokenHash, new Date(Date.now() - FRESH_MS).toISOString()).first();
    if (!ok) throw new ApiError(403, "NEED_PASSWORD", "Enter your password to continue");
  }
  await next();
});
const DUMMY = `pbkdf2$${ITER}$${b64(new Uint8Array(16))}$${b64(new Uint8Array(32))}`;

const cookieName = (c: Ctx) => (c.env.DEMO_MODE ? DEMO_COOKIE : COOKIE);
const newToken = () => b64(crypto.getRandomValues(new Uint8Array(32))).replace(/[+/=]/g, (x) => ({ "+": "-", "/": "_", "=": "" })[x]!);
async function startSession(c: Ctx, userId: string, authVersion: number, name = cookieName(c), db = c.env.DB, via = "password") {
  const token = newToken();
  const t = now(), exp = new Date(Date.now() + HOURS * 3600_000).toISOString();
  setCookie(c, name, token, { httpOnly: true, sameSite: "Strict", secure: c.env.ENVIRONMENT !== "local", path: "/", maxAge: HOURS * 3600 });
  return db.prepare("INSERT INTO sessions (token_hash, user_id, auth_version, expires_at, last_seen, created_at, via) VALUES (?,?,?,?,?,?,?)").bind(await sha256(token), userId, authVersion, exp, t, t, via);
}

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const token = getCookie(c, cookieName(c)), denied = new ApiError(401, "UNAUTHENTICATED", "Sign in to continue");
  if (!token) throw denied;
  const db = c.env.DB, th = await sha256(token);
  const s = await db.prepare(`SELECT u.id, u.business_id, u.normalized_login, u.display_name, s.last_seen FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at > ? AND s.last_seen > ? AND u.active=1 AND u.auth_version = s.auth_version`).bind(th, now(), new Date(Date.now() - IDLE_HOURS * 3600_000).toISOString()).first<Row>();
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
  const ip = c.req.header("CF-Connecting-IP") ?? "local", byLogin = `l:${name}|${ip}`, byIp = `i:${ip}`, byName = `n:${name}`, since = new Date(Date.now() - 900_000).toISOString();
  // byName stops one account being guessed from many addresses at once.
  const n = await db.prepare("SELECT SUM(bucket=?1) AS a, SUM(bucket=?2) AS b, SUM(bucket=?3) AS d FROM login_attempts WHERE bucket IN (?1,?2,?3) AND at > ?4").bind(byLogin, byIp, byName, since).first<Row>();
  if ((n?.a ?? 0) >= 5 || (n?.b ?? 0) >= 40 || (n?.d ?? 0) >= 50) throw new ApiError(429, "TOO_MANY_ATTEMPTS", "Too many attempts. Wait 15 minutes and try again");
  const u = await db.prepare("SELECT id, business_id, password_hash, active, auth_version FROM users WHERE normalized_login=?").bind(name).first<Row>();
  const ok = await verifyPassword(password, u?.password_hash ?? DUMMY);
  if (!u || !ok || !u.active) {
    await db.batch([byLogin, byIp, byName].map((b) => db.prepare("INSERT INTO login_attempts (bucket, at) VALUES (?,?)").bind(b, now())));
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

const deviceHash = async (c: Ctx) => { const d = getCookie(c, DEVICE); return d ? sha256(d) : null; };
/** People who set a PIN on this device. Without the device's own secret cookie the list is empty. */
publicAuth.get("/auth/device", async (c) => {
  const h = await deviceHash(c);
  const { results } = h ? await c.env.DB.prepare("SELECT u.id, u.display_name AS name FROM device_pins d JOIN users u ON u.id=d.user_id WHERE d.device_hash=? AND d.expires_at>? AND d.failed<? AND u.active=1 AND u.auth_version=d.auth_version ORDER BY u.display_name").bind(h, now(), PIN_TRIES).all<Row>() : { results: [] };
  return c.json({ data: results });
});
publicAuth.post("/auth/pin-login", async (c) => {
  const i = await body(c, PinLoginInput), db = c.env.DB, h = await deviceHash(c), gone = new ApiError(401, "PIN_OFF", "Use your password to sign in");
  if (!h) throw gone;
  // The try is counted before the PIN is checked, so parallel guesses cannot get extra tries.
  const d = await db.prepare(`UPDATE device_pins SET failed=failed+1 WHERE device_hash=? AND user_id=? AND failed<? AND expires_at>? RETURNING pin_hash, auth_version, failed`).bind(h, i.userId, PIN_TRIES, now()).first<Row>();
  const u = d && await db.prepare("SELECT id, business_id FROM users WHERE id=? AND active=1 AND auth_version=?").bind(i.userId, d.auth_version).first<Row>();
  if (!d || !u) throw gone;
  if (!(await verifyPassword(await pepper(c, i.pin), d.pin_hash))) {
    const left = PIN_TRIES - d.failed;
    if (left > 0) throw new ApiError(401, "BAD_PIN", "Wrong PIN", { left });
    await db.batch([db.prepare("DELETE FROM device_pins WHERE device_hash=? AND user_id=?").bind(h, i.userId), db.prepare("INSERT INTO audit_logs (id,business_id,actor_id,action,target_type,target_id,request_id,created_at) VALUES (?,?,?,?,?,?,?,?)").bind(uid(), u.business_id, u.id, "auth.pin_blocked", "user", u.id, c.var.requestId, now())]);
    throw gone;
  }
  await db.batch([
    db.prepare("UPDATE device_pins SET failed=0 WHERE device_hash=? AND user_id=?").bind(h, u.id),
    db.prepare("DELETE FROM sessions WHERE user_id=? AND (expires_at < ? OR revoked_at IS NOT NULL)").bind(u.id, now()),
    await startSession(c, u.id, d.auth_version, COOKIE, db, "pin"),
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
  .post("/auth/pin", async (c) => {
    // Setting a PIN needs the password, or a password sign-in within the last 10 minutes: an unlocked till is not enough.
    const i = await body(c, PinInput), u = c.var.user, db = c.env.DB, t = now();
    if (c.env.DEMO_MODE) throw new ApiError(409, "NO_DEMO", "Turn demo mode off first");
    const s = await db.prepare("SELECT s.via, s.created_at, u.auth_version FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?").bind(u.tokenHash).first<Row>();
    const fresh = s!.via === "password" && Date.now() - Date.parse(s!.created_at) < FRESH_MS;
    if (!fresh) await ownPassword(c, i.password, "password");
    const token = getCookie(c, DEVICE) ?? newToken(), exp = new Date(Date.now() + DEVICE_DAYS * 86400_000).toISOString();
    setCookie(c, DEVICE, token, { httpOnly: true, sameSite: "Strict", secure: c.env.ENVIRONMENT !== "local", path: "/", maxAge: DEVICE_DAYS * 86400 });
    await run(c, [
      db.prepare("DELETE FROM device_pins WHERE expires_at<? OR (device_hash=? AND user_id=?)").bind(t, await sha256(token), u.id),
      db.prepare("INSERT INTO device_pins (device_hash,user_id,pin_hash,auth_version,expires_at,created_at) VALUES (?,?,?,?,?,?)").bind(await sha256(token), u.id, await hashPassword(await pepper(c, i.pin)), s!.auth_version, exp, t), audit(c, "auth.pin_set", "user", u.id),
    ]);
    return c.json({ data: { ok: true } });
  })
  .post("/auth/confirm", async (c) => {
    // A new session replaces the old one, so a token copied before this moment does not gain the extra rights.
    const { password } = await body(c, ConfirmInput), u = c.var.user, db = c.env.DB;
    await ownPassword(c, password, "password");
    const v = await db.prepare("SELECT auth_version FROM users WHERE id=?").bind(u.id).first<number>("auth_version");
    await run(c, [db.prepare("UPDATE sessions SET revoked_at=? WHERE token_hash=?").bind(now(), u.tokenHash), await startSession(c, u.id, v!), audit(c, "auth.confirm", "user", u.id)]);
    return c.json({ data: { ok: true } });
  })
  .delete("/auth/pin", async (c) => {
    const h = await deviceHash(c);
    if (h) await run(c, [c.env.DB.prepare("DELETE FROM device_pins WHERE device_hash=? AND user_id=?").bind(h, c.var.user.id), audit(c, "auth.pin_remove", "user", c.var.user.id)]);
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
    const h = await deviceHash(c), here = c.env.DEMO_MODE ? null : await c.env.DB.prepare("SELECT via='password' AND created_at>?1 AS fresh, EXISTS (SELECT 1 FROM device_pins d WHERE d.device_hash=?2 AND d.user_id=?3 AND d.failed<?4 AND d.expires_at>?5 AND d.auth_version=sessions.auth_version) AS pin FROM sessions WHERE token_hash=?6")
      .bind(new Date(Date.now() - FRESH_MS).toISOString(), h ?? "", u.id, PIN_TRIES, now(), u.tokenHash).first<Row>();
    return c.json({ data: {
      pinSet: !!here?.pin, freshPassword: !!here?.fresh,
      id: u.id, login: u.login, displayName: u.displayName, isOwner: u.isOwner, roleName: u.roleName, businessPerms: [...u.businessPerms],
      branches: [...u.branches.values()].map((x) => ({ ...x, perms: [...x.perms] })),
      business: { displayName: b!.display_name, locale: b!.locale, logoAssetId: b!.logo_asset_id, tax: JSON.parse(b!.tax_policy_json), version: b!.version }, environment: c.env.ENVIRONMENT, demoMode: !!c.env.DEMO_MODE, demoAvailable: u.isOwner && !!c.env.DEMO_DB,
    } });
  })
  .post("/auth/change-password", async (c) => {
    const i = await body(c, PasswordInput), u = c.var.user, db = c.env.DB;
    await ownPassword(c, i.currentPassword, "currentPassword");
    const r = await db.prepare("SELECT auth_version FROM users WHERE id=?").bind(u.id).first<Row>();
    await run(c, [
      db.prepare("UPDATE users SET password_hash=?, auth_version=auth_version+1 WHERE id=?").bind(await hashPassword(i.newPassword), u.id),
      db.prepare("UPDATE sessions SET revoked_at=? WHERE user_id=?").bind(now(), u.id),
      await startSession(c, u.id, r!.auth_version + 1), audit(c, "auth.change_password", "user", u.id),
    ]);
    return c.json({ data: { ok: true } });
  });
