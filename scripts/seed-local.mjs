// Demo data for the LOCAL emulator, or with --demo for the separate demo database. Both targets are fixed below; the live shop database is never one of them. The Wattala address and phone come from the shop seal;
// everything else (second branch, people, prices, costs, stock, sales) is invented.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { bootstrap, hashPassword, insert, q } from "./bootstrap-lib.mjs";

const PASSWORD = "demo-password-1";
const { sql, id } = bootstrap({ businessName: "VJ Communication & Book Shop", ownerLogin: "owner", ownerName: "Demo Owner", ownerPassword: PASSWORD, ids: { biz: "vj", owner: "u-owner", rOwner: "r-owner", rManager: "r-manager", rCashier: "r-cashier", tpl: "tpl", tv: "tv1" } });
const t0 = Date.now(), iso = (ms) => new Date(ms).toISOString(), day = (ms) => iso(ms + 19800000).slice(0, 10), B = [["b1", "MAIN", "Wattala", "No. 292 Hendala Road, Wattala", "+94 72 742 1655"], ["b2", "TWN", "Demo Town Branch", "Demo address", "000 000 0000"]];
let seed = 7; const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
for (const [bid, code, name, address, phone] of B) sql.push(insert("branches", { id: bid, business_id: id.biz, code, name, address, phone, created_at: iso(t0) }));
const user = (uid, login, name, rows) => { sql.push(insert("users", { id: uid, business_id: id.biz, normalized_login: login, password_hash: hashPassword(PASSWORD), display_name: name, created_at: iso(t0) })); for (const [b, r] of rows) sql.push(insert("user_branch_roles", { business_id: id.biz, user_id: uid, branch_id: b, role_id: r })); };
user("u-manager", "manager", "Demo Manager", [["b1", "r-manager"]]); user("u-cashier", "cashier", "Demo Cashier", [["b1", "r-cashier"]]); user("u-cashier2", "cashier2", "Demo Cashier Two", [["b2", "r-cashier"]]);
const cats = ["Books", "Pens & Pencils", "Paper", "School Items", "Phone Accessories", "Printout", "Photocopy", "Photo Print", "Scan", "Other Services"];
cats.forEach((n, k) => sql.push(insert("categories", { id: `c${k}`, business_id: id.biz, name: n })));
// sku, English, Sinhala, category, unit, cost, price (rupees), opening, reorder level
const P = [
  ["BK-080", "Exercise Book 80 Pages", "අභ්‍යාස පොත පිටු 80", 0, "pcs", 85, 120, 240, 40], ["BK-120", "Exercise Book 120 Pages", "අභ්‍යාස පොත පිටු 120", 0, "pcs", 130, 180, 180, 40], ["BK-200", "Exercise Book 200 Pages", "අභ්‍යාස පොත පිටු 200", 0, "pcs", 215, 290, 90, 30],
  ["BK-CR2", "CR Book 2 Quire", "CR පොත ක්වයර් 2", 0, "pcs", 330, 450, 45, 15], ["BK-DRW", "Drawing Book A4", "චිත්‍ර පොත A4", 0, "pcs", 160, 230, 60, 20], ["PN-BLU", "Ballpoint Pen Blue", "නිල් පෑන", 1, "pcs", 22, 35, 400, 100],
  ["PN-BLK", "Ballpoint Pen Black", "කළු පෑන", 1, "pcs", 22, 35, 320, 100], ["PN-RED", "Ballpoint Pen Red", "රතු පෑන", 1, "pcs", 22, 35, 60, 80], ["PC-HB", "HB Pencil", "HB පැන්සල", 1, "pcs", 18, 30, 350, 100], ["PC-CLR", "Colour Pencils 12 Pack", "වර්ණ පැන්සල් 12", 1, "pack", 310, 420, 36, 12],
  ["PP-A4", "A4 Paper Ream 80gsm", "A4 කඩදාසි රීමය", 2, "ream", 1650, 1950, 48, 20], ["PP-A4C", "A4 Colour Paper Pack", "A4 වර්ණ කඩදාසි", 2, "pack", 420, 580, 22, 10], ["PP-BRW", "Brown Cover Paper Roll", "පොත් කවර කඩදාසි", 2, "roll", 145, 220, 70, 20],
  ["SC-GLU", "Glue Stick 21g", "ගම් ස්ටික් 21g", 3, "pcs", 95, 150, 85, 25], ["SC-GEO", "Geometry Box", "ජ්‍යාමිතික පෙට්ටිය", 3, "pcs", 380, 550, 28, 10], ["SC-SCS", "School Scissors", "කතුර", 3, "pcs", 130, 200, 8, 12], ["SC-ERS", "Eraser", "මකනය", 3, "pcs", 14, 25, 300, 60], ["SC-RUL", "Ruler 30cm", "අඩි කෝදුව 30cm", 3, "pcs", 40, 70, 110, 30],
  ["PH-USC", "USB-C Cable 1m", "USB-C කේබලය", 4, "pcs", 380, 750, 26, 10], ["PH-CHG", "Phone Charger 20W", "දුරකථන චාජරය 20W", 4, "pcs", 1250, 1950, 14, 5], ["PH-EAR", "Wired Earphones", "ඉයර්ෆෝන්", 4, "pcs", 420, 790, 5, 8], ["PH-GLS", "Screen Protector", "තිර ආවරණය", 4, "pcs", 90, 350, 55, 15],
];
// sku, English, Sinhala, category, unit, cost, price. The shop's own service list, with prices still to be confirmed.
const S = [["SV-PBW", "Printout A4 B&W", "ප්‍රින්ට් අවුට් A4 කළු-සුදු", 5, "page", 6, 20], ["SV-PCL", "Printout A4 Colour", "ප්‍රින්ට් අවුට් A4 වර්ණ", 5, "page", 28, 60], ["SV-CBW", "Photocopy A4 B&W", "ඡායා පිටපත් A4", 6, "page", 4, 10], ["SV-PHO", "Photo Print 4x6", "ඡායාරූප මුද්‍රණය 4x6", 7, "photo", 30, 80], ["SV-SCN", "Scan", "ස්කෑන් කිරීම", 8, "page", null, 30],
  ["SV-LAM", "Laminating A4", "ලැමිනේට් A4", 9, "sheet", 45, 120], ["SV-BND", "Spiral Binding", "ස්පයිරල් බයින්ඩින්", 9, "book", 110, 250], ["SV-TYP", "Typing per page", "ටයිප් කිරීම", 9, "page", null, 100]];
const ean = (d) => d + ((10 - ([...d].reduce((n, x, i) => n + x * (i % 2 ? 3 : 1), 0) % 10)) % 10);
const prod = [];
P.forEach(([sku, en, si, c, unit, cost, price, open, min], k) => {
  const pid = `p${k}`; prod.push({ pid, sku, en, si, unit, kind: "STOCK", cost: cost * 100, price: price * 100 });
  sql.push(insert("products", { id: pid, business_id: id.biz, sku, name_en: en, name_si: si, kind: "STOCK", category_id: `c${c}`, base_unit: unit, selling_minor: price * 100, default_cost_minor: cost * 100, min_qty: min, created_at: iso(t0), updated_at: iso(t0) }));
  if (sku !== "PH-GLS") sql.push(insert("product_barcodes", { business_id: id.biz, product_id: pid, normalized_code: ean(`20000000${String(k + 1).padStart(4, "0")}`) }));
  if (sku.startsWith("PN-")) sql.push(insert("product_units", { id: `un${k}`, business_id: id.biz, product_id: pid, label: "box of 10", multiplier: 10, selling_minor: 32000 }));
  for (const [bid] of B) { const n = bid === "b1" ? open : Math.ceil(open / 2); sql.push(insert("stock_movements", { id: `m-${bid}-${k}`, business_id: id.biz, branch_id: bid, product_id: pid, signed_qty_base: n, signed_value_minor: n * cost * 100, kind: "OPENING", source_type: "SEED", source_id: "seed", source_line_id: `${bid}-${k}`, reason: "Demo opening stock", actor_id: id.owner, created_at: iso(t0 - 20 * 86400000) })); }
});
S.forEach(([sku, en, si, cat, unit, cost, price], k) => { const pid = `s${k}`; prod.push({ pid, sku, en, si, unit, kind: "SERVICE", cost: cost == null ? null : cost * 100, price: price * 100 }); sql.push(insert("products", { id: pid, business_id: id.biz, sku, name_en: en, name_si: si, kind: "SERVICE", category_id: `c${cat}`, base_unit: unit, selling_minor: price * 100, default_cost_minor: cost == null ? null : cost * 100, created_at: iso(t0), updated_at: iso(t0) })); });
sql.push(insert("customers", { id: "cu1", business_id: id.biz, name: "Demo School Office", phone_normalized: "0700000001", credit_limit_minor: 5000000, created_at: iso(t0) }), insert("customers", { id: "cu2", business_id: id.biz, name: "Demo Tuition Class", phone_normalized: "0700000002", credit_limit_minor: 2000000, created_at: iso(t0) }), insert("customers", { id: "cu3", business_id: id.biz, name: "Demo Customer", phone_normalized: "0700000003", created_at: iso(t0) }));
sql.push(insert("suppliers", { id: "sp1", business_id: id.biz, name: "Demo Stationery Supplier", phone: "0700000009" }));
const no = { b1: 0, b2: 0 }, ident = (b, cashier, cust) => JSON.stringify({ businessName: "VJ Communication & Book Shop", legalName: "", logoAssetId: "logo", branchName: b[2], address: b[3], phone: b[4], cashier, customer: cust });
for (let d = 13; d >= 0; d--) for (const b of B) {
  const cashier = b[0] === "b1" ? ["u-cashier", "Demo Cashier"] : ["u-cashier2", "Demo Cashier Two"], base = Date.parse(`${day(t0 - d * 86400000)}T03:00:00Z`), sess = `ses-${b[0]}-${d}`; let cashIn = 0;
  sql.push(insert("cash_sessions", { id: sess, business_id: id.biz, branch_id: b[0], cashier_id: cashier[0], opened_at: iso(base), opening_float_minor: 500000, status: "OPEN" }));
  const bills = (b[0] === "b1" ? 7 : 4) + rnd(4);
  for (let n = 0; n < bills; n++) {
    const at = base + (n + 1) * 2400000; if (at > t0) break;
    const sid = `sale-${b[0]}-${d}-${n}`, lines = [], used = new Set(), credit = b[0] === "b1" && n === 2 && d % 4 === 1;
    for (let k = 0; k < 1 + rnd(4); k++) { const p = rnd(3) === 0 ? prod[P.length + rnd(S.length)] : prod[rnd(P.length)]; if (used.has(p.pid) || (p.pid === "p15" || p.pid === "p20") && rnd(3)) continue; used.add(p.pid); lines.push({ p, n: p.kind === "SERVICE" ? 1 + rnd(20) : p.price > 40000 ? 1 : 1 + rnd(4) }); }
    if (!lines.length) lines.push({ p: prod[5], n: 2 });
    const total = lines.reduce((s, l) => s + l.n * l.p.price, 0), cust = credit ? ["cu1", "Demo School Office"] : [null, null], seq = ++no[b[0]], card = !credit && n % 5 === 4;
    sql.push(insert("sales", { id: sid, business_id: id.biz, branch_id: b[0], invoice_no: `${b[1]}-${String(seq).padStart(6, "0")}`, cashier_id: cashier[0], customer_id: cust[0], cash_session_id: sess, business_date: day(at), status: "POSTING", line_count: lines.length, subtotal_minor: total, discount_minor: 0, tax_minor: 0, total_minor: total, business_version: 1, template_version_id: "tv1", identity_json: ident(b, cashier[1], cust[1]), currency: "LKR", committed_at: iso(at) }));
    lines.forEach((l, k) => {
      const net = l.n * l.p.price, bpv = 0;
      sql.push(insert("sale_items", { id: `${sid}-${k}`, sale_id: sid, business_id: id.biz, line_no: k + 1, product_id: l.p.pid, kind: l.p.kind, sku: l.p.sku, name_en: l.p.en, name_si: l.p.si, unit_label: l.p.unit, unit_multiplier: 1, quantity: l.n, qty_base: l.n, list_minor: l.p.price, selling_minor: l.p.price, gross_minor: net, discount_minor: 0, tax_minor: 0, net_minor: net, cogs_minor: l.p.kind === "SERVICE" && l.p.cost != null ? l.p.cost * l.n : null, tax_snapshot_json: '{"enabled":false,"name":"","rateBp":0,"inclusive":true}', product_version: 1, branch_price_version: bpv }));
      if (l.p.kind === "STOCK") sql.push(insert("stock_movements", { id: `sm-${sid}-${k}`, business_id: id.biz, branch_id: b[0], product_id: l.p.pid, signed_qty_base: -l.n, kind: "SALE", source_type: "SALE", source_id: sid, source_line_id: `${sid}-${k}`, actor_id: cashier[0], created_at: iso(at) }));
    });
    const method = credit ? "credit" : card ? "card" : "cash", tender = Math.ceil(total / 50000) * 50000;
    sql.push(insert("payments", { id: `pay-${sid}`, sale_id: sid, method, applied_minor: total, tendered_minor: method === "cash" ? tender : null, change_minor: method === "cash" ? tender - total : null, reference: card ? "DEMO-SLIP" : "", status: "CONFIRMED", cash_session_id: method === "cash" ? sess : null }));
    if (method === "cash") { cashIn += total; sql.push(insert("cash_movements", { id: `cm-${sid}`, cash_session_id: sess, kind: "SALE", signed_minor: total, source_id: sid, actor_id: cashier[0], created_at: iso(at) })); }
    if (credit) sql.push(insert("credit_transactions", { id: `ct-${sid}`, business_id: id.biz, customer_id: "cu1", branch_id: b[0], sale_id: sid, kind: "SALE", signed_minor: total, source_id: sid, actor_id: cashier[0], business_date: day(at), created_at: iso(at) }));
    sql.push(`UPDATE sales SET status='POSTED' WHERE id=${q(sid)};`);
  }
  const exp = 500000 + cashIn, dif = d === 5 && b[0] === "b1" ? -15000 : 0;
  sql.push(insert("daily_closings", { cash_session_id: sess, expected_minor: exp, declared_minor: exp + dif, variance_minor: dif, notes: dif ? "Demo shortage" : "", closed_by: cashier[0], closed_at: iso(Math.min(base + 36000000, t0)) }), `UPDATE cash_sessions SET status='CLOSED', closed_at=${q(iso(Math.min(base + 36000000, t0)))} WHERE id=${q(sess)};`);
}
for (const b of B) sql.push(insert("invoice_sequences", { branch_id: b[0], series: "INV", next_number: no[b[0]] + 1 }));
sql.push(insert("expenses", { id: "ex1", business_id: id.biz, branch_id: "b1", category: "Electricity", amount_minor: 450000, expense_date: day(t0 - 2 * 86400000), from_drawer: 0, note: "Demo", actor_id: id.owner, created_at: iso(t0) }));

// The client's logo, stored the same way as an upload on the Settings page.
const LOGO = "apps/web/public/logo.png", logo = readFileSync(LOGO);
sql.push(insert("assets", { id: "logo", business_id: id.biz, r2_key: "vj/logo/logo", purpose: "logo", mime: "image/png", byte_size: logo.length, sha256: createHash("sha256").update(logo).digest("hex"), created_at: iso(t0) }), `UPDATE businesses SET logo_asset_id='logo' WHERE id=${q(id.biz)};`);
const DEMO = process.argv.includes("--demo"), LOCAL_DEMO = process.argv.includes("--local-demo");
if (DEMO || LOCAL_DEMO) for (let n = 0; n * 40000 < logo.length; n++) sql.push(`INSERT INTO file_chunks (key,n,body) VALUES ('vj/logo/logo',${n},x'${logo.subarray(n * 40000, (n + 1) * 40000).toString("hex")}');`);
else execFileSync("pnpm", ["exec", "wrangler", "r2", "object", "put", "vj-pos-local/vj/logo/logo", "--local", "-c", "wrangler.local.jsonc", "--file", LOGO, "--content-type", "image/png"], { stdio: ["ignore", "ignore", "inherit"] });
mkdirSync(".wrangler", { recursive: true }); writeFileSync(".wrangler/seed.sql", sql.join("\n"));
const target = DEMO ? ["vj-pos-demo", "--remote", "-c", "wrangler.jsonc", "--env", "demo"] : [LOCAL_DEMO ? "vj-pos-local-demo" : "vj-pos-local", "--local", "-c", "wrangler.local.jsonc"];
execFileSync("pnpm", ["exec", "wrangler", "d1", "execute", ...target, "--file", ".wrangler/seed.sql", "--yes"], { stdio: ["ignore", DEMO ? "inherit" : "ignore", "inherit"] });
console.log(`Demo data ready. Sign in as owner, manager, cashier or cashier2 with the password ${PASSWORD}`);
