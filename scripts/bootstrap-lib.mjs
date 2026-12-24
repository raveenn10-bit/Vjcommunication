// Builds the SQL for a new, empty business: roles, first owner, default receipt. Shared by the local seed, the tests and scripts/bootstrap.mjs.
import { randomBytes, pbkdf2Sync, randomUUID } from "node:crypto";

export const q = (v) => (v == null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
export const insert = (table, o) => `INSERT INTO ${table} (${Object.keys(o).join(",")}) VALUES (${Object.values(o).map(q).join(",")});`;
export function hashPassword(pw) {
  const salt = randomBytes(16);
  return `pbkdf2$100000$${salt.toString("base64")}$${pbkdf2Sync(pw, salt, 100000, 32, "sha256").toString("base64")}`;
}
const MANAGER = ["sales.create", "sales.read", "sales.reprint", "sales.discount", "sales.override_price", "returns.approve", "inventory.read", "inventory.adjust", "catalog.manage", "customers.manage", "credit.collect", "expenses.manage", "cash.close", "reports.read"];
const CASHIER = ["sales.create", "sales.reprint", "inventory.read", "customers.manage"];
export const RECEIPT = { paper: "80", language: "en", align: "center", fontSize: 12, lineGap: 2, showLogo: true, showAddress: true, showPhone: true, showCashier: true, showCustomer: true, showSku: false, showBarcode: true, headerText: "", footerText: "Thank you!" };

export function bootstrap({ businessName, ownerLogin, ownerName, ownerPassword, setupTokenHash, ids = {} }) {
  // With setupTokenHash no owner is created; the owner makes the account from the one-time link.
  if (!setupTokenHash && ownerPassword.length < 10) throw new Error("The owner password needs at least 10 characters");
  const t = new Date().toISOString(), id = { biz: randomUUID(), owner: randomUUID(), rOwner: randomUUID(), rManager: randomUUID(), rCashier: randomUUID(), tpl: randomUUID(), tv: randomUUID(), ...ids };
  const role = (rid, name, reserved, bp) => insert("roles", { id: rid, business_id: id.biz, name, reserved, max_discount_bp: bp });
  const sql = [
    insert("businesses", { id: id.biz, display_name: businessName, tax_policy_json: JSON.stringify({ enabled: false, name: "", rateBp: 0, inclusive: true }), created_at: t }),
    role(id.rOwner, "Owner", 1, 10000), role(id.rManager, "Manager", 0, 1000), role(id.rCashier, "Cashier", 0, 0),
    `INSERT INTO role_permissions (role_id, permission_code) SELECT ${q(id.rOwner)}, code FROM permissions;`,
    `INSERT INTO role_permissions (role_id, permission_code) SELECT ${q(id.rManager)}, code FROM permissions WHERE code IN (${MANAGER.map(q)});`,
    `INSERT INTO role_permissions (role_id, permission_code) SELECT ${q(id.rCashier)}, code FROM permissions WHERE code IN (${CASHIER.map(q)});`,
    ...(setupTokenHash ? [insert("setup_tokens", { token_hash: setupTokenHash, business_id: id.biz, role_id: id.rOwner, expires_at: new Date(Date.now() + 7 * 86400000).toISOString() })] : [
      insert("users", { id: id.owner, business_id: id.biz, normalized_login: ownerLogin.toLowerCase(), password_hash: hashPassword(ownerPassword), display_name: ownerName, created_at: t }),
      insert("user_business_roles", { business_id: id.biz, user_id: id.owner, role_id: id.rOwner }),
    ]),
    insert("invoice_templates", { id: id.tpl, business_id: id.biz, name: "Main receipt" }),
    insert("invoice_template_versions", { id: id.tv, template_id: id.tpl, version: 1, config_json: JSON.stringify(RECEIPT), created_by: id.owner, created_at: t }),
    `UPDATE invoice_templates SET active_version_id=${q(id.tv)} WHERE id=${q(id.tpl)};`,
  ];
  return { sql, id };
}
