import { Hono } from "hono";
import { BranchInput, BusinessInput, RoleInput, RolesInput, StaffInput, StaffPatch, TemplateInput } from "@vj/contracts";
import { PERMISSIONS } from "@vj/domain";
import { ApiError, audit, body, dbError, getFile, needBusiness, now, page, paged, putFile, removeOrHide, run, sha256, uid, type Actor, type AppEnv, type Ctx, type Row } from "./lib";
import { hashPassword, needFresh } from "./auth";

const owners = "(SELECT COUNT(*) FROM users u JOIN user_business_roles x ON x.user_id=u.id JOIN roles r ON r.id=x.role_id WHERE u.business_id=? AND u.active=1 AND r.name='Owner' AND r.reserved=1)";
/** Last statement of a batch: when no active owner is left it inserts invalid JSON, the CHECK fails, and the whole batch rolls back. */
const keepOwner = (db: D1Database, biz: string) => db.prepare(`INSERT INTO audit_logs (id,business_id,action,target_type,target_id,request_id,detail_json,created_at) SELECT 'x',?,'x','x','x','x','LAST_OWNER','x' WHERE ${owners}=0`).bind(biz, biz);
async function ownerSafe(c: Ctx, stmts: D1PreparedStatement[]) {
  try { return await c.env.DB.batch([...stmts, keepOwner(c.env.DB, c.var.user.businessId)]); }
  catch (e) { if (String(e).includes("json_valid")) throw new ApiError(409, "LAST_OWNER", "At least one active owner is needed"); throw dbError(e); }
}
async function target(c: Ctx, id: string) {
  const t = await c.env.DB.prepare("SELECT u.id, r.name AS role, r.reserved FROM users u LEFT JOIN user_business_roles x ON x.user_id=u.id LEFT JOIN roles r ON r.id=x.role_id WHERE u.id=? AND u.business_id=?").bind(id, c.var.user.businessId).first<Row>();
  if (!t) throw new ApiError(404, "NOT_FOUND", "Staff member not found");
  if (t.role && !c.var.user.isOwner) throw new ApiError(403, "FORBIDDEN", "Only an owner can change this person");
  return t;
}
const holdsAll = (u: Actor, codes: string[]) => u.isOwner || codes.every((p) => u.businessPerms.has(p));
const revoke = (db: D1Database, id: string) => db.prepare("UPDATE users SET auth_version=auth_version+1 WHERE id=?").bind(id);

const SIGNATURES: [string, number[]][] = [["image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]], ["image/jpeg", [0xff, 0xd8, 0xff]]];
const TABLES = ["businesses", "branches", "roles", "role_permissions", "user_business_roles", "user_branch_roles", "categories", "products", "product_barcodes", "product_units", "branch_prices", "branch_stock", "stock_movements", "suppliers", "purchases", "purchase_items", "customers", "customer_credit_balances", "credit_transactions", "credit_settlements",
  "invoice_sequences", "invoice_templates", "invoice_template_versions", "cash_sessions", "cash_movements", "daily_closings", "sales", "sale_items", "payments", "returns", "return_items", "refunds", "expenses", "audit_logs"];

export const admin = new Hono<AppEnv>()
  .get("/branches", async (c) => {
    const u = c.var.user, { results } = await c.env.DB.prepare("SELECT id, code, name, address, phone, active FROM branches WHERE business_id=? ORDER BY code").bind(u.businessId).all<Row>();
    return c.json({ data: results.filter((b) => u.branches.has(b.id)).map((b) => ({ ...b, active: !!b.active })) });
  })
  .post("/branches", async (c) => {
    const u = needBusiness(c, "settings.manage"), i = await body(c, BranchInput), id = uid();
    await run(c, [c.env.DB.prepare("INSERT INTO branches (id,business_id,code,name,address,phone,active,created_at) VALUES (?,?,?,?,?,?,?,?)").bind(id, u.businessId, i.code, i.name, i.address, i.phone, +i.active, now()), audit(c, "branch.create", "branch", id, i, id)]);
    return c.json({ data: { id } }, 201);
  })
  .patch("/branches/:id", async (c) => {
    // The code is part of issued invoice numbers, so it stays fixed.
    const u = needBusiness(c, "settings.manage"), i = await body(c, BranchInput.omit({ code: true })), id = c.req.param("id");
    await run(c, [c.env.DB.prepare("UPDATE branches SET name=?,address=?,phone=?,active=? WHERE id=? AND business_id=?").bind(i.name, i.address, i.phone, +i.active, id, u.businessId), audit(c, "branch.update", "branch", id, i, id)]);
    return c.json({ data: { id } });
  })

  .delete("/branches/:id", async (c) => {
    const u = needBusiness(c, "settings.manage"), id = c.req.param("id"), db = c.env.DB;
    const others = await db.prepare("SELECT COUNT(*) AS n FROM branches WHERE business_id=? AND active=1 AND id<>?").bind(u.businessId, id).first<number>("n");
    if (!others) throw new ApiError(409, "LAST_BRANCH", "At least one active branch is needed");
    return c.json({ data: { result: await removeOrHide(c, "branch", id, [...["user_branch_roles", "branch_prices"].map((t) => db.prepare(`DELETE FROM ${t} WHERE branch_id=? AND business_id=?`).bind(id, u.businessId)), db.prepare("DELETE FROM branches WHERE id=? AND business_id=?").bind(id, u.businessId)], [db.prepare("UPDATE branches SET active=0 WHERE id=? AND business_id=?").bind(id, u.businessId)]) } });
  })

  .get("/staff", async (c) => {
    const u = needBusiness(c, "staff.manage"), { results } = await c.env.DB.prepare(`SELECT u.id, u.normalized_login AS login, u.display_name AS displayName, u.active, x.role_id AS businessRoleId, (SELECT json_group_array(json_object('branchId',branch_id,'roleId',role_id)) FROM user_branch_roles b WHERE b.user_id=u.id) AS branches,
      (SELECT MAX(last_seen) FROM sessions s WHERE s.user_id=u.id) AS lastSeen FROM users u LEFT JOIN user_business_roles x ON x.user_id=u.id WHERE u.business_id=? ORDER BY u.display_name`).bind(u.businessId).all<Row>();
    return c.json({ data: results.map((r) => ({ ...r, active: !!r.active, branches: JSON.parse(r.branches) })) });
  })
  .post("/staff", needFresh, async (c) => {
    const u = needBusiness(c, "staff.manage"), i = await body(c, StaffInput), id = uid();
    await run(c, [c.env.DB.prepare("INSERT INTO users (id,business_id,normalized_login,password_hash,display_name,created_at) VALUES (?,?,?,?,?,?)").bind(id, u.businessId, i.login, await hashPassword(i.password), i.displayName, now()), audit(c, "staff.create", "user", id, { login: i.login })]);
    return c.json({ data: { id } }, 201);
  })
  .patch("/staff/:id", needFresh, async (c) => {
    needBusiness(c, "staff.manage");
    const i = await body(c, StaffPatch), t = await target(c, c.req.param("id")), db = c.env.DB, s: D1PreparedStatement[] = [];
    if (i.displayName) s.push(db.prepare("UPDATE users SET display_name=? WHERE id=?").bind(i.displayName, t.id));
    if (i.active !== undefined) s.push(db.prepare("UPDATE users SET active=? WHERE id=?").bind(+i.active, t.id));
    if (i.password) s.push(db.prepare("UPDATE users SET password_hash=? WHERE id=?").bind(await hashPassword(i.password), t.id));
    if (i.password || i.active === false) s.push(revoke(db, t.id));
    await ownerSafe(c, [...s, audit(c, "staff.update", "user", t.id, { displayName: i.displayName, active: i.active, passwordReset: !!i.password })]);
    return c.json({ data: { id: t.id } });
  })
  .put("/staff/:id/roles", needFresh, async (c) => {
    const u = needBusiness(c, "staff.manage"), i = await body(c, RolesInput), t = await target(c, c.req.param("id")), db = c.env.DB;
    if (i.businessRoleId && !u.isOwner) throw new ApiError(403, "FORBIDDEN", "Only an owner can give access to all branches");
    if (new Set(i.branches.map((b) => b.branchId)).size !== i.branches.length) throw new ApiError(422, "VALIDATION", "Choose each branch once");
    const { results } = await db.prepare("SELECT DISTINCT permission_code AS p FROM role_permissions WHERE role_id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(i.branches.map((b) => b.roleId))).all<Row>();
    if (!holdsAll(u, results.map((r) => r.p))) throw new ApiError(403, "FORBIDDEN", "You cannot give permissions that you do not have");
    await ownerSafe(c, [
      db.prepare("DELETE FROM user_business_roles WHERE user_id=?").bind(t.id), db.prepare("DELETE FROM user_branch_roles WHERE user_id=?").bind(t.id),
      ...(i.businessRoleId ? [db.prepare("INSERT INTO user_business_roles (business_id,user_id,role_id) VALUES (?,?,?)").bind(u.businessId, t.id, i.businessRoleId)] : []),
      ...i.branches.map((b) => db.prepare("INSERT INTO user_branch_roles (business_id,user_id,branch_id,role_id) VALUES (?,?,?,?)").bind(u.businessId, t.id, b.branchId, b.roleId)),
      ...(t.id === u.id ? [] : [revoke(db, t.id)]), audit(c, "staff.roles", "user", t.id, i),
    ]);
    return c.json({ data: { id: t.id } });
  })
  .delete("/staff/:id", needFresh, async (c) => {
    const u = needBusiness(c, "staff.manage"), t = await target(c, c.req.param("id")), db = c.env.DB;
    if (t.id === u.id) throw new ApiError(409, "OWN_ACCOUNT", "You cannot delete your own account");
    // Activity rows keep only the ID, so check them too: a person with any history is switched off, not erased.
    const used = await db.prepare("SELECT 1 AS x FROM audit_logs WHERE actor_id=? AND action<>'auth.login' LIMIT 1").bind(t.id).first();
    const off = [db.prepare("UPDATE users SET active=0, auth_version=auth_version+1 WHERE id=?").bind(t.id)];
    if (used) { await ownerSafe(c, [...off, audit(c, "user.hide", "user", t.id)]); return c.json({ data: { result: "hidden" } }); }
    return c.json({ data: { result: await removeOrHide(c, "user", t.id, [...["sessions", "user_business_roles", "user_branch_roles"].map((x) => db.prepare(`DELETE FROM ${x} WHERE user_id=?`).bind(t.id)), db.prepare("DELETE FROM users WHERE id=?").bind(t.id)], off, [keepOwner(db, u.businessId)]) } });
  })
  .post("/staff/:id/revoke-sessions", async (c) => {
    needBusiness(c, "staff.manage");
    const t = await target(c, c.req.param("id"));
    await run(c, [revoke(c.env.DB, t.id), audit(c, "staff.revoke_sessions", "user", t.id)]);
    return c.json({ data: { id: t.id } });
  })
  .get("/permissions", (c) => { needBusiness(c, "staff.manage"); return c.json({ data: Object.entries(PERMISSIONS).map(([code, description]) => ({ code, description })) }); })
  .get("/roles", async (c) => {
    const u = needBusiness(c, "staff.manage"), { results } = await c.env.DB.prepare("SELECT id, name, reserved, max_discount_bp AS maxDiscountBp, (SELECT json_group_array(permission_code) FROM role_permissions p WHERE p.role_id=r.id) AS permissions FROM roles r WHERE business_id=? ORDER BY reserved DESC, name").bind(u.businessId).all<Row>();
    return c.json({ data: results.map((r) => ({ ...r, reserved: !!r.reserved, permissions: JSON.parse(r.permissions) })) });
  })
  .post("/roles", needFresh, async (c) => {
    const u = needBusiness(c, "staff.manage"), i = await body(c, RoleInput), id = uid(), db = c.env.DB;
    if (!holdsAll(u, i.permissions)) throw new ApiError(403, "FORBIDDEN", "You cannot give permissions that you do not have");
    await run(c, [db.prepare("INSERT INTO roles (id,business_id,name,max_discount_bp) VALUES (?,?,?,?)").bind(id, u.businessId, i.name, i.maxDiscountBp), db.prepare("INSERT INTO role_permissions (role_id,permission_code) SELECT ?, value FROM json_each(?)").bind(id, JSON.stringify([...new Set(i.permissions)])), audit(c, "role.create", "role", id, i)]);
    return c.json({ data: { id } }, 201);
  })
  .patch("/roles/:id", needFresh, async (c) => {
    const u = needBusiness(c, "staff.manage"), i = await body(c, RoleInput), id = c.req.param("id"), db = c.env.DB;
    const old = await db.prepare("SELECT reserved, (SELECT json_group_array(permission_code) FROM role_permissions WHERE role_id=roles.id) AS p FROM roles WHERE id=? AND business_id=?").bind(id, u.businessId).first<Row>();
    if (!old) throw new ApiError(404, "NOT_FOUND", "Role not found");
    if (old.reserved) throw new ApiError(409, "RESERVED_ROLE", "The Owner role cannot be changed");
    if (!holdsAll(u, [...i.permissions, ...JSON.parse(old.p)])) throw new ApiError(403, "FORBIDDEN", "You cannot change permissions that you do not have");
    await run(c, [db.prepare("UPDATE roles SET name=?, max_discount_bp=? WHERE id=?").bind(i.name, i.maxDiscountBp, id), db.prepare("DELETE FROM role_permissions WHERE role_id=?").bind(id), db.prepare("INSERT INTO role_permissions (role_id,permission_code) SELECT ?, value FROM json_each(?)").bind(id, JSON.stringify([...new Set(i.permissions)])), audit(c, "role.update", "role", id, { before: JSON.parse(old.p), after: i.permissions })]);
    return c.json({ data: { id } });
  })

  .delete("/roles/:id", needFresh, async (c) => {
    const u = needBusiness(c, "staff.manage"), id = c.req.param("id"), db = c.env.DB;
    if (await db.prepare("SELECT 1 AS x FROM roles WHERE id=? AND business_id=? AND reserved=1").bind(id, u.businessId).first()) throw new ApiError(409, "RESERVED_ROLE", "The Owner role cannot be changed");
    return c.json({ data: { result: await removeOrHide(c, "role", id, [db.prepare("DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE id=? AND business_id=?)").bind(id, u.businessId), db.prepare("DELETE FROM roles WHERE id=? AND business_id=?").bind(id, u.businessId)], null) } });
  })

  .get("/settings", async (c) => {
    const u = needBusiness(c, "settings.manage"), b = await c.env.DB.prepare("SELECT display_name, legal_name, locale, logo_asset_id, tax_policy_json, version FROM businesses WHERE id=?").bind(u.businessId).first<Row>();
    return c.json({ data: { displayName: b!.display_name, legalName: b!.legal_name, locale: b!.locale, logoAssetId: b!.logo_asset_id, tax: JSON.parse(b!.tax_policy_json), version: b!.version } });
  })
  .patch("/settings", async (c) => {
    const u = needBusiness(c, "settings.manage"), i = await body(c, BusinessInput), db = c.env.DB, old = await db.prepare("SELECT version, tax_policy_json AS t FROM businesses WHERE id=?").bind(u.businessId).first<Row>();
    if (old!.version !== i.version) throw new ApiError(409, "STALE", "Someone else changed the settings. Reload the page");
    if (i.logoAssetId && !(await db.prepare("SELECT 1 AS x FROM assets WHERE id=? AND business_id=?").bind(i.logoAssetId, u.businessId).first())) throw new ApiError(422, "BAD_REFERENCE", "Logo not found");
    await run(c, [db.prepare("UPDATE businesses SET display_name=?, legal_name=?, locale=?, logo_asset_id=?, tax_policy_json=?, version=version+1 WHERE id=? AND version=?").bind(i.displayName, i.legalName, i.locale, i.logoAssetId, JSON.stringify(i.tax), u.businessId, i.version), audit(c, "settings.update", "business", u.businessId, { displayName: i.displayName, taxBefore: JSON.parse(old!.t), taxAfter: i.tax })]);
    return c.json({ data: { ok: true } });
  })
  .get("/receipt-templates", async (c) => {
    const u = needBusiness(c, "settings.manage"), { results } = await c.env.DB.prepare("SELECT t.id, t.name, t.branch_id AS branchId, t.active_version_id AS activeVersionId, (SELECT json_group_array(json_object('id',v.id,'version',v.version,'config',json(v.config_json),'createdAt',v.created_at)) FROM invoice_template_versions v WHERE v.template_id=t.id) AS versions FROM invoice_templates t WHERE t.business_id=?").bind(u.businessId).all<Row>();
    return c.json({ data: results.map((r) => ({ ...r, versions: (JSON.parse(r.versions) as Row[]).sort((a, b) => b.version - a.version) })) });
  })
  .post("/receipt-templates/:id/versions", async (c) => {
    const u = needBusiness(c, "settings.manage"), i = await body(c, TemplateInput), id = uid(), t = c.req.param("id"), db = c.env.DB;
    if (!(await db.prepare("SELECT 1 AS x FROM invoice_templates WHERE id=? AND business_id=?").bind(t, u.businessId).first())) throw new ApiError(404, "NOT_FOUND", "Template not found");
    await run(c, [db.prepare("INSERT INTO invoice_template_versions (id,template_id,version,config_json,created_by,created_at) SELECT ?,?,COALESCE(MAX(version),0)+1,?,?,? FROM invoice_template_versions WHERE template_id=?").bind(id, t, JSON.stringify(i.config), u.id, now(), t), audit(c, "receipt.version", "receipt_template", t, { versionId: id })]);
    return c.json({ data: { id } }, 201);
  })
  .post("/receipt-templates/:id/activate", async (c) => {
    const u = needBusiness(c, "settings.manage"), { versionId } = await c.req.json<{ versionId: string }>().catch(() => ({ versionId: "" })), t = c.req.param("id"), db = c.env.DB;
    if (!(await db.prepare("SELECT 1 AS x FROM invoice_template_versions v JOIN invoice_templates t ON t.id=v.template_id WHERE v.id=? AND t.id=? AND t.business_id=?").bind(String(versionId ?? ""), t, u.businessId).first())) throw new ApiError(404, "NOT_FOUND", "Version not found");
    await run(c, [db.prepare("UPDATE invoice_templates SET active_version_id=? WHERE id=?").bind(versionId, t), audit(c, "receipt.activate", "receipt_template", t, { versionId })]);
    return c.json({ data: { ok: true } });
  })

  .post("/assets", async (c) => {
    const u = needBusiness(c, "settings.manage"), buf = await c.req.arrayBuffer(), b = new Uint8Array(buf);
    if (b.length > 1_000_000) throw new ApiError(422, "FILE_TOO_LARGE", "Use an image smaller than 1 MB");
    const mime = SIGNATURES.find(([, sig]) => sig.every((x, k) => b[k] === x))?.[0];
    if (!mime) throw new ApiError(422, "FILE_TYPE", "Use a PNG or JPEG image");
    const id = uid(), key = `${u.businessId}/logo/${id}`;
    await putFile(c.env, key, b, mime);
    await run(c, [c.env.DB.prepare("INSERT INTO assets (id,business_id,r2_key,purpose,mime,byte_size,sha256,created_at) VALUES (?,?,?,'logo',?,?,?,?)").bind(id, u.businessId, key, mime, b.length, await sha256(buf), now()), audit(c, "asset.upload", "asset", id, { mime, bytes: b.length })]);
    return c.json({ data: { id } }, 201);
  })
  .get("/assets/:id", async (c) => {
    const a = await c.env.DB.prepare("SELECT r2_key, mime FROM assets WHERE id=? AND business_id=?").bind(c.req.param("id"), c.var.user.businessId).first<Row>(), o = a && (await getFile(c.env, a.r2_key));
    if (!o) throw new ApiError(404, "NOT_FOUND", "Image not found");
    return c.body(o.buffer as ArrayBuffer, 200, { "Content-Type": a!.mime, "Content-Disposition": "inline" });
  })

  .get("/audit-logs", async (c) => {
    const u = needBusiness(c, "audit.read"), { limit, cursor } = page(c), q = c.req.query("action") ?? "";
    const { results } = await c.env.DB.prepare("SELECT a.id, a.action, a.target_type AS targetType, a.target_id AS targetId, a.detail_json, a.created_at AS createdAt, u.display_name AS actor, b.name AS branch FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id LEFT JOIN branches b ON b.id=a.branch_id WHERE a.business_id=? AND (?='' OR a.action LIKE ?||'%') AND (?='' OR a.created_at||a.id<?) ORDER BY a.created_at||a.id DESC LIMIT ?").bind(u.businessId, q, q, cursor, cursor, limit + 1).all<Row>();
    return c.json(paged(results.map(({ detail_json, ...r }) => ({ ...r, detail: JSON.parse(detail_json) }) as Row), limit, (r) => r.createdAt + r.id));
  })
  .get("/backups", async (c) => { const u = needBusiness(c, "backup.export"); return c.json({ data: (await c.env.DB.prepare("SELECT id, checksum, byte_size AS bytes, row_counts_json AS counts, created_at AS createdAt FROM backup_records WHERE business_id=? ORDER BY created_at DESC LIMIT 30").bind(u.businessId).all<Row>()).results.map((r) => ({ ...r, counts: JSON.parse(r.counts) })) }); })
  .post("/backups/export", needFresh, async (c) => {
    const u = needBusiness(c, "backup.export"), db = c.env.DB, id = uid(), t = now();
    // One batch is one transaction, so every table is read at the same moment. Password hashes and sessions are left out.
    const res = await db.batch<Row>([...TABLES.map((x) => db.prepare(`SELECT * FROM ${x}`)), db.prepare("SELECT id, business_id, normalized_login, display_name, active, created_at FROM users")]);
    const names = [...TABLES, "users"], tables = Object.fromEntries(names.map((x, k) => [x, res[k]!.results])), counts = Object.fromEntries(names.map((x, k) => [x, res[k]!.results.length]));
    const json = JSON.stringify({ format: "vj-pos-backup", version: 1, createdAt: t, counts, tables }), key = `${u.businessId}/backups/${id}.json`, bytes = new TextEncoder().encode(json), sum = await sha256(json);
    // Without R2 only the newest copy is kept, so that backups do not fill the database.
    if (!c.env.ASSETS_BUCKET) await db.batch([db.prepare("DELETE FROM file_chunks WHERE key IN (SELECT r2_key FROM backup_records WHERE business_id=?)").bind(u.businessId), db.prepare("DELETE FROM backup_records WHERE business_id=?").bind(u.businessId)]);
    await putFile(c.env, key, bytes, "application/json");
    await run(c, [db.prepare("INSERT INTO backup_records (id,business_id,r2_key,checksum,row_counts_json,byte_size,created_by,created_at) VALUES (?,?,?,?,?,?,?,?)").bind(id, u.businessId, key, sum, JSON.stringify(counts), bytes.length, u.id, t), audit(c, "backup.export", "backup", id, { checksum: sum })]);
    return c.json({ data: { id, checksum: sum, counts } }, 201);
  })
  .get("/backups/:id", needFresh, async (c) => {
    const u = needBusiness(c, "backup.export"), r = await c.env.DB.prepare("SELECT r2_key, created_at FROM backup_records WHERE id=? AND business_id=?").bind(c.req.param("id"), u.businessId).first<Row>(), o = r && (await getFile(c.env, r.r2_key));
    if (!o) throw new ApiError(404, "NOT_FOUND", "Backup not found");
    await run(c, [audit(c, "backup.download", "backup", c.req.param("id"))]);
    return c.body(o.buffer as ArrayBuffer, 200, { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="vj-backup-${r!.created_at.slice(0, 10)}.json"` });
  });
