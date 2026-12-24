// Writes the starting SQL for the real shop: business, Wattala branch, roles, receipt, logo and service list. No demo data, no accounts.
// The four services start switched off at price 0, because their real prices are not confirmed. Connects to nothing.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { bootstrap, insert } from "./bootstrap-lib.mjs";
const t = new Date().toISOString(), logo = readFileSync(new URL("../apps/web/public/logo.png", import.meta.url)), key = "vj/logo/first";
const { sql } = bootstrap({ businessName: "VJ Communication & Book Shop", setupTokenHash: "unused", ids: { biz: "vj", rOwner: "r-owner", rManager: "r-manager", rCashier: "r-cashier", owner: "system", tpl: "tpl", tv: "tv1" } });
const out = sql.filter((s) => !s.includes("INTO setup_tokens"));
out.push(insert("branches", { id: "wattala", business_id: "vj", code: "WAT", name: "Wattala", address: "No. 292 Hendala Road, Wattala", phone: "+94 72 742 1655", created_at: t }));
[["Printout", "ප්‍රින්ට් අවුට්", "page"], ["Photocopy", "ඡායා පිටපත්", "page"], ["Photo Print", "ඡායාරූප මුද්‍රණය", "photo"], ["Scan", "ස්කෑන් කිරීම", "page"]].forEach(([en, si, unit], k) => {
  out.push(insert("categories", { id: `cat-${k + 1}`, business_id: "vj", name: en }));
  out.push(insert("products", { id: `svc-${k + 1}`, business_id: "vj", sku: `SV-${k + 1}`, name_en: en, name_si: si, kind: "SERVICE", category_id: `cat-${k + 1}`, base_unit: unit, selling_minor: 0, active: 0, created_at: t, updated_at: t }));
});
for (let n = 0; n * 40000 < logo.length; n++) out.push(`INSERT INTO file_chunks (key,n,body) VALUES ('${key}',${n},x'${logo.subarray(n * 40000, (n + 1) * 40000).toString("hex")}');`);
out.push(insert("assets", { id: "logo", business_id: "vj", r2_key: key, purpose: "logo", mime: "image/png", byte_size: logo.length, sha256: createHash("sha256").update(logo).digest("hex"), created_at: t }), "UPDATE businesses SET logo_asset_id='logo' WHERE id='vj';");
console.log(JSON.stringify(out));
