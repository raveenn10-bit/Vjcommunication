import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkProduct, openShift, ORIGIN, prepare, PW, sell, setup, type Call } from "./harness";

let S: Awaited<ReturnType<typeof setup>>, owner: Call, manager: Call, cashier: Call, cashier2: Call;
const one = (sql: string, ...b: unknown[]) => S.db.prepare(sql).bind(...b).first<any>();
const stock = async (p: string, b = "b1") => (await one("SELECT qty_base AS q, inventory_value_minor AS v FROM branch_stock WHERE product_id=? AND branch_id=?", p, b)) ?? { q: 0, v: 0 };
beforeAll(async () => {
  S = await setup();
  owner = (await S.login("owner")).call; manager = (await S.login("manager")).call; cashier = (await S.login("cashier")).call; cashier2 = (await S.login("cashier2")).call;
  for (const [c, b] of [[owner, "b1"], [manager, "b1"], [cashier, "b1"], [cashier2, "b2"]] as const) expect((await openShift(c, b)).status).toBe(201);
});
afterAll(() => S.mf.dispose());

describe("sales", () => {
  it("2 x LKR 50, cash 200: total 100, change 100, stock -2, one invoice", async () => {
    const p = await mkProduct(owner, {}, { quantity: 10, unitCostMinor: 3000 }), r = await sell(cashier, [{ productId: p, quantity: 2 }], { tender: 20000 });
    expect(r.status).toBe(201);
    expect(r.data).toMatchObject({ totalMinor: 10000, invoiceNo: expect.stringMatching(/^MAIN-\d{6}$/) });
    expect(r.data.payments[0]).toMatchObject({ changeMinor: 10000, tenderedMinor: 20000 });
    expect(await stock(p)).toEqual({ q: 8, v: 24000 });
    expect((await one("SELECT cogs_minor AS c FROM sale_items WHERE sale_id=?", r.data.id)).c).toBe(6000);
  });
  it("service line: 5 pages x LKR 10, no stock movement", async () => {
    const p = await mkProduct(owner, { kind: "SERVICE", sellingMinor: 1000 }), r = await sell(cashier, [{ productId: p, quantity: 5 }]);
    expect(r.data.totalMinor).toBe(5000);
    expect((await one("SELECT COUNT(*) AS n FROM stock_movements WHERE source_id=?", r.data.id)).n).toBe(0);
  });
  it("sells a pack and takes base units from stock", async () => {
    const p = await mkProduct(owner, { units: [{ label: "box", multiplier: 10, sellingMinor: 45000 }] }, { quantity: 25, unitCostMinor: 100 });
    const unitId = (await owner("GET", `/products/${p}?branchId=b1`)).data.units[0].id;
    expect((await sell(cashier, [{ productId: p, unitId, quantity: 2 }])).data.totalMinor).toBe(90000);
    expect((await stock(p)).q).toBe(5);
    expect((await sell(cashier, [{ productId: p, unitId, quantity: 1 }])).error.code).toBe("INSUFFICIENT_STOCK");
  });
  it("enforces discount and price-change rights and limits", async () => {
    const p = await mkProduct(owner, {}, { quantity: 50, unitCostMinor: 100 }), it = { productId: p, quantity: 3 };
    expect((await sell(cashier, [it], { billDiscountMinor: 100 })).status).toBe(403);
    expect((await sell(cashier, [{ ...it, overridePriceMinor: 1, overrideReason: "x" }])).status).toBe(403);
    expect((await sell(manager, [it], { billDiscountMinor: 1501 })).error.code).toBe("DISCOUNT_LIMIT");
    const r = await sell(manager, [it, { productId: p, quantity: 1 }], { billDiscountMinor: 1001 });
    expect(r.data).toMatchObject({ totalMinor: 18999, discountMinor: 1001 });
    expect(r.data.items.reduce((s: number, x: any) => s + x.netMinor, 0)).toBe(18999);
    expect((await sell(manager, [{ ...it, overridePriceMinor: 4000 }])).status).toBe(422);
    expect((await sell(manager, [{ ...it, overridePriceMinor: 4000, overrideReason: "damaged cover" }])).data.totalMinor).toBe(12000);
  });
  it("many tills race for the last unit: exactly one wins and nothing is half-saved", async () => {
    const p = await mkProduct(owner, {}, { quantity: 1, unitCostMinor: 100 }), before = (await one("SELECT COUNT(*) AS n FROM sales")).n;
    const preps = await Promise.all(Array.from({ length: 6 }, () => prepare(cashier, [{ productId: p, quantity: 1 }])));
    const res = await Promise.all(preps.map((x) => cashier("POST", "/sales", x.input)));
    expect(res.filter((r) => r.status === 201)).toHaveLength(1);
    expect(res.filter((r) => r.error?.code === "INSUFFICIENT_STOCK")).toHaveLength(5);
    expect((await stock(p)).q).toBe(0);
    expect((await one("SELECT COUNT(*) AS n FROM sales")).n).toBe(before + 1);
    expect((await one("SELECT COUNT(*) AS n FROM payments p LEFT JOIN sales s ON s.id=p.sale_id WHERE s.id IS NULL OR s.status<>'POSTED'")).n).toBe(0);
  });
  it("parallel sales get unique numbers without gaps", async () => {
    const p = await mkProduct(owner, {}, { quantity: 100, unitCostMinor: 100 }), res = await Promise.all(Array.from({ length: 10 }, () => sell(cashier, [{ productId: p, quantity: 1 }])));
    const n = res.map((r) => Number(r.data.invoiceNo.split("-")[1])).sort((a, b) => a - b);
    expect(new Set(n).size).toBe(10); expect(n[9]! - n[0]!).toBe(9);
  });
  it("a repeated key returns the same bill; a changed body conflicts", async () => {
    const p = await mkProduct(owner, {}, { quantity: 10, unitCostMinor: 100 }), { input } = await prepare(cashier, [{ productId: p, quantity: 1 }]), h = { "Idempotency-Key": "same-key-123" };
    const all = await Promise.all([1, 2, 3].map(() => cashier("POST", "/sales", input, h)));
    expect(new Set(all.map((r) => r.data.id)).size).toBe(1);
    expect((await stock(p)).q).toBe(9);
    expect((await cashier("POST", "/sales", { ...input, payments: [{ ...input.payments[0], tenderedMinor: 999999 }] }, h)).error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect((await cashier("GET", "/sales/by-key/same-key-123")).data.id).toBe(all[0]!.data.id);
    expect((await cashier("GET", "/sales/by-key/unknown-key")).data).toBeNull();
  });
  it("a price change after the quote returns a fresh quote", async () => {
    const p = await mkProduct(owner, {}, { quantity: 10, unitCostMinor: 100 }), { input } = await prepare(cashier, [{ productId: p, quantity: 1 }]);
    await owner("PUT", `/products/${p}/branch-prices/b1`, { priceMinor: 6000 });
    const r = await cashier("POST", "/sales", input);
    expect(r.error).toMatchObject({ code: "PRICE_CHANGED", quote: { totalMinor: 6000 } });
    expect((await stock(p)).q).toBe(10);
  });
  it("a database error in the middle rolls everything back and does not use a number", async () => {
    const p = await mkProduct(owner, {}, { quantity: 10, unitCostMinor: 100 }), seq = () => one("SELECT next_number AS n FROM invoice_sequences WHERE branch_id='b1' AND series='INV'"), n = (await seq()).n, sales = (await one("SELECT COUNT(*) AS n FROM sales")).n;
    await S.db.prepare("CREATE TRIGGER boom BEFORE INSERT ON payments BEGIN SELECT RAISE(ABORT, 'boom'); END").run();
    const r = await sell(cashier, [{ productId: p, quantity: 1 }], { key: "boom-key-1" });
    await S.db.prepare("DROP TRIGGER boom").run();
    expect(r.status).toBe(503);
    expect([(await seq()).n, (await one("SELECT COUNT(*) AS n FROM sales")).n, (await stock(p)).q]).toEqual([n, sales, 10]);
    expect((await sell(cashier, [{ productId: p, quantity: 1 }], { key: "boom-key-1" })).status).toBe(201);
  });
  it("rejects bad payments and card numbers", async () => {
    const p = await mkProduct(owner, {}, { quantity: 10, unitCostMinor: 100 }), pay = (payments: unknown[]) => sell(cashier, [{ productId: p, quantity: 1 }], { set: { payments } });
    expect((await pay([{ method: "cash", appliedMinor: 4000, tenderedMinor: 9000 }])).error.code).toBe("PAYMENT_MISMATCH");
    expect((await pay([{ method: "cash", appliedMinor: 5000, tenderedMinor: 4000 }])).error.code).toBe("PAYMENT_MISMATCH");
    expect((await pay([{ method: "card", appliedMinor: 5000, reference: "4111 1111 1111 1111" }])).status).toBe(422);
    expect((await pay([{ method: "credit", appliedMinor: 5000 }])).status).toBe(422);
    const ok = await pay([{ method: "card", appliedMinor: 3000, reference: "SLIP 88" }, { method: "cash", appliedMinor: 2000, tenderedMinor: 5000 }]);
    expect(ok.data.payments).toHaveLength(2);
  });
  it("posted records cannot be edited, even by direct SQL", async () => {
    const p = await mkProduct(owner, {}, { quantity: 10, unitCostMinor: 100 }), r = await sell(cashier, [{ productId: p, quantity: 1 }]);
    for (const sql of ["UPDATE sales SET total_minor=1 WHERE id=?", "DELETE FROM sales WHERE id=?", "UPDATE sale_items SET net_minor=1 WHERE sale_id=?", "DELETE FROM payments WHERE sale_id=?", "UPDATE stock_movements SET signed_qty_base=-9 WHERE source_id=?"])
      await expect(S.db.prepare(sql).bind(r.data.id).run()).rejects.toThrow(/IMMUTABLE_RECORD/);
  });
});

describe("credit and returns", () => {
  it("books credit once, settles it without new revenue, and refuses overpayment", async () => {
    const p = await mkProduct(owner, {}, { quantity: 50, unitCostMinor: 100 }), cu = (await owner("POST", "/customers", { name: "School", phone: "+94 71 000 0001", creditLimitMinor: 20000 })).data;
    expect(cu.phone).toBe("0710000001");
    const buy = (q: number) => sell(cashier, [{ productId: p, quantity: q }], { set: { customerId: cu.id, payments: [{ method: "credit", appliedMinor: q * 5000 }] } });
    expect((await buy(3)).status).toBe(201);
    expect((await buy(2)).error.code).toBe("CREDIT_LIMIT");
    const net = async () => (await one("SELECT SUM(net_minor) AS n FROM sales_ledger")).n, before = await net();
    expect((await manager("POST", `/customers/${cu.id}/settlements`, { branchId: "b1", amountMinor: 15001, method: "cash" })).error.code).toBe("OVERPAYMENT");
    const both = await Promise.all([1, 2].map(() => manager("POST", `/customers/${cu.id}/settlements`, { branchId: "b1", amountMinor: 10000, method: "cash" })));
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await net()).toBe(before);
    const st = (await owner("GET", `/customers/${cu.id}/statement`)).data;
    expect([st.customer.balanceMinor, st.aging.total, st.rows.at(-1).balanceMinor]).toEqual([5000, 5000, 5000]);
    expect((await cashier("GET", `/customers/${cu.id}/statement`)).status).toBe(403);
    expect((await cashier("POST", "/customers", { name: "X", creditLimitMinor: 5 })).status).toBe(403);
  });
  it("partial returns keep the original price and cost, and stop at the sold quantity", async () => {
    const p = await mkProduct(owner, { sellingMinor: 3333 }, { quantity: 10, unitCostMinor: 1000 }), s = (await sell(manager, [{ productId: p, quantity: 3 }], { billDiscountMinor: 500 })).data, line = s.items[0].id;
    await owner("PUT", `/products/${p}/branch-prices/b1`, { priceMinor: 9900 });
    const ret = (quantity: number, restock = true, call = manager) => call("POST", `/sales/${s.id}/returns`, { reason: "changed mind", items: [{ saleItemId: line, quantity, restock }] });
    expect((await ret(1, true, cashier)).status).toBe(403);
    const a = await ret(1); expect(a.data.sale.returnStatus).toBe("PARTIAL"); expect((await stock(p)).q).toBe(8);
    expect((await ret(3)).error.code).toBe("RETURN_EXCEEDS_SALE");
    const race = await Promise.all([ret(2, false), ret(2, false)]);
    expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
    const f = (await owner("GET", `/sales/${s.id}`)).data;
    expect([f.returnStatus, f.returnedMinor, (await stock(p)).q]).toEqual(["FULL", s.totalMinor, 8]);
    // Two damaged items were not put back, so their cost stays as a loss.
    expect((await one("SELECT SUM(net_minor) AS n, SUM(cogs_minor) AS c FROM sales_ledger WHERE product_id=?", p))).toEqual({ n: 0, c: 2000 });
  });
  it("a return on a credit bill lowers the debt before paying cash out", async () => {
    const p = await mkProduct(owner, {}, { quantity: 10, unitCostMinor: 100 }), cu = (await owner("POST", "/customers", { name: "Class", creditLimitMinor: 50000 })).data;
    const s = (await sell(cashier, [{ productId: p, quantity: 4 }], { set: { customerId: cu.id, payments: [{ method: "credit", appliedMinor: 15000 }, { method: "cash", appliedMinor: 5000, tenderedMinor: 5000 }] } })).data;
    await manager("POST", `/customers/${cu.id}/settlements`, { branchId: "b1", amountMinor: 5000, method: "cash" });
    const r = await manager("POST", `/sales/${s.id}/returns`, { reason: "wrong size", items: [{ saleItemId: s.items[0].id, quantity: 3, restock: true }] });
    expect(r.data.sale.returns[0].refunds).toEqual(expect.arrayContaining([{ method: "credit", amountMinor: 10000 }, { method: "cash", amountMinor: 5000 }]));
    expect((await owner("GET", `/customers/${cu.id}`)).data.balanceMinor).toBe(0);
  });
});

describe("cash, stock and import", () => {
  it("expected cash equals the ledger, and a closed shift takes no more money", async () => {
    const p = await mkProduct(owner, {}, { branchId: "b2", quantity: 50, unitCostMinor: 100 });
    await sell(cashier2, [{ productId: p, quantity: 2 }], { branchId: "b2", tender: 50000 });
    const cur = (await cashier2("GET", "/cash-sessions/current?branchId=b2")).data;
    expect(cur.expectedMinor).toBeNull();
    await cashier2("POST", `/cash-sessions/${cur.id}/movements`, { kind: "CASH_OUT", amountMinor: 2500, reason: "tea" });
    expect((await cashier("GET", `/cash-sessions/${cur.id}`)).status).toBe(404);
    const done = await cashier2("POST", `/cash-sessions/${cur.id}/close`, { declaredMinor: 107000, notes: "short" });
    expect(done.data).toMatchObject({ status: "CLOSED", expectedMinor: 107500, varianceMinor: -500 });
    expect((await cashier2("POST", `/cash-sessions/${cur.id}/movements`, { kind: "CASH_IN", amountMinor: 1, reason: "x" })).error.code).toBe("SHIFT_CLOSED");
    expect((await sell(cashier2, [{ productId: p, quantity: 1 }], { branchId: "b2" })).error.code).toBe("NO_SHIFT");
  });
  it("average cost follows purchases and value always equals the ledger", async () => {
    const p = await mkProduct(owner, {}, { quantity: 3, unitCostMinor: 1000 }), sp = (await owner("POST", "/suppliers", { name: "Supplier" })).data.id;
    await owner("POST", "/purchases", { branchId: "b1", supplierId: sp, receiptDate: "2026-12-20", items: [{ productId: p, quantity: 4, lineTotalMinor: 5001 }] });
    for (const q of [2, 1, 3]) await sell(cashier, [{ productId: p, quantity: q }]);
    await owner("POST", "/inventory/adjustments", { branchId: "b1", productId: p, kind: "DAMAGE", quantity: 1, reason: "wet" });
    expect(await stock(p)).toEqual({ q: 0, v: 0 });
    expect((await owner("POST", "/inventory/adjustments", { branchId: "b1", productId: p, kind: "ADJUST_OUT", quantity: 1, reason: "x" })).error.code).toBe("INSUFFICIENT_STOCK");
    const { results } = await S.db.prepare("SELECT s.product_id FROM branch_stock s LEFT JOIN (SELECT branch_id, product_id, SUM(signed_qty_base) q, SUM(signed_value_minor) v FROM stock_movements GROUP BY 1,2) m USING (branch_id, product_id) WHERE s.qty_base<>m.q OR s.inventory_value_minor<>m.v").all();
    expect(results).toHaveLength(0);
  });
  it("every product gets its own barcode: on creation, for a whole list, and when many ask at once", async () => {
    const codeOf = async (id: string) => (await owner("GET", `/products/${id}?branchId=b1`)).data.barcodes as string[], make = (productIds: string[], mode: string, by = owner) => by("POST", "/products/barcodes", { productIds, mode });
    const ids = await Promise.all(Array.from({ length: 6 }, () => mkProduct(owner))), factory = await mkProduct(owner, { barcodes: ["4006381333931"] }), service = await mkProduct(owner, { kind: "SERVICE" });
    const first = (await Promise.all(ids.map(codeOf))).flat(); expect(first.every((x) => /^2\d{7}$/.test(x))).toBe(true); expect(new Set(first).size).toBe(6);
    expect([await codeOf(factory), await codeOf(service)]).toEqual([["4006381333931"], []]);
    expect((await make([factory, ...ids], "missing")).data[factory]).toBe("4006381333931"); expect(await codeOf(ids[0]!)).toHaveLength(1);
    const runs = await Promise.all([make([...ids, factory, service], "new"), make([...ids, factory], "new")]); expect(runs.map((r) => r.status)).toEqual([201, 201]);
    const all = (await Promise.all([...ids, factory].map(codeOf))).flat(); expect(all).toHaveLength(7 * 3); expect(new Set(all).size).toBe(all.length); expect(await codeOf(service)).toEqual([]);
    // The old code and the new code both find the same product.
    const [old, , latest] = await codeOf(ids[2]!); for (const x of [old, latest]) expect((await cashier("GET", `/products/barcode/${x}?branchId=b1`)).data.id).toBe(ids[2]);
    expect((await make(ids, "new", cashier)).status).toBe(403);
  });
  it("import keeps leading zeros, flags bad rows, and repeating it adds nothing", async () => {
    const head = "sku,name_en,barcode,category,kind,unit,cost,price,opening_qty,branch_code\n";
    const bad = await owner("POST", "/imports/preview", { csv: `${head}IM1,A,,,STOCK,pcs,1,x,0,\nIM1,B,,,STOCK,pcs,,5,3,NOPE\n` });
    expect(bad.data.errorRows).toBe(2);
    expect((await owner("POST", `/imports/${bad.data.id}/commit`, {})).error.code).toBe("IMPORT_HAS_ERRORS");
    const rows = Array.from({ length: 130 }, (_, k) => `IMP-${k},Item ${k},000${1000 + k},New Cat,STOCK,pcs,10.50,20,5,MAIN`).join("\n");
    const ok = await owner("POST", "/imports/preview", { csv: head + rows });
    expect(ok.data).toMatchObject({ totalRows: 130, errorRows: 0 });
    expect((await owner("POST", `/imports/${ok.data.id}/commit`, {})).data.remaining).toBe(30);
    for (let k = 0; k < 2; k++) expect((await owner("POST", `/imports/${ok.data.id}/commit`, {})).data).toMatchObject({ remaining: 0, committed: 130 });
    const f = await cashier("GET", "/products/barcode/0001005?branchId=b1");
    expect(f.data).toMatchObject({ sku: "IMP-5", stockQty: 5 });
    expect((await one("SELECT COUNT(*) AS n FROM categories WHERE name='New Cat'")).n).toBe(1);
  });
});

describe("reports and receipts", () => {
  it("branch totals add up to the all-branch total and match the bills", async () => {
    const all = (await owner("GET", "/reports/sales-daily")).data.totals.net, by = (await owner("GET", "/reports/branches")).data;
    const parts = await Promise.all(["b1", "b2"].map(async (b) => (await owner("GET", `/reports/sales-daily?branchId=${b}`)).data.totals.net));
    expect([by.totals.net, parts[0] + parts[1]]).toEqual([all, all]);
    const raw = await one("SELECT (SELECT SUM(total_minor-tax_minor) FROM sales WHERE status='POSTED') - (SELECT SUM(total_minor-tax_minor) FROM returns) AS n");
    expect(raw.n).toBe(all);
    expect((await owner("GET", "/dashboard")).data.current.net).toBe(all);
    for (const t of ["sales-monthly", "products", "categories", "staff", "profit"]) expect((await owner("GET", `/reports/${t}`)).data.totals.net, t).toBe(all);
    for (const t of ["payments", "credit", "stock", "low-stock", "expenses", "closings"]) expect((await owner("GET", `/reports/${t}`)).status, t).toBe(200);
  });
  it("a new receipt design or tax rule does not change old bills", async () => {
    const p = await mkProduct(owner, { kind: "SERVICE", sellingMinor: 11800 }), old = (await sell(cashier, [{ productId: p, quantity: 1 }])).data;
    const tpl = (await owner("GET", "/receipt-templates")).data[0], v = await owner("POST", `/receipt-templates/${tpl.id}/versions`, { config: { ...tpl.versions[0].config, paper: "58", footerText: "New" } });
    await owner("POST", `/receipt-templates/${tpl.id}/activate`, { versionId: v.data.id });
    const s = (await owner("GET", "/settings")).data;
    const { input } = await prepare(cashier, [{ productId: p, quantity: 1 }]);
    expect((await owner("PATCH", "/settings", { ...s, displayName: "Renamed", tax: { enabled: true, name: "VAT", rateBp: 1800, inclusive: true } })).status).toBe(200);
    expect((await cashier("POST", "/sales", input)).error.code).toBe("PRICE_CHANGED");
    const fresh = (await sell(cashier, [{ productId: p, quantity: 1 }])).data, again = (await cashier("GET", `/sales/${old.id}`)).data;
    expect(fresh).toMatchObject({ taxMinor: 1800, totalMinor: 11800, receipt: { paper: "58" }, identity: { businessName: "Renamed" } });
    expect(again).toMatchObject({ taxMinor: 0, receipt: { paper: "80" }, identity: { businessName: "Test Shop" } });
    await owner("PATCH", "/settings", { ...s, version: s.version + 1 });
  });
  it("a backup is complete, checksummed and has no passwords", async () => {
    const b = await owner("POST", "/backups/export", {}), f = await owner("GET", `/backups/${b.data.id}`), j = JSON.parse(f.text);
    const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(f.text)))].map((x) => x.toString(16).padStart(2, "0")).join("");
    expect(digest).toBe(b.data.checksum); expect(j.tables.sales.length).toBe(b.data.counts.sales); expect(f.text).not.toContain("pbkdf2");
  });
});

describe("security", () => {
  it("needs a sign-in, an allowed origin and the client header", async () => {
    expect((await S.client("")("GET", "/auth/me")).status).toBe(401);
    expect((await owner("POST", "/categories", { name: "z" }, { Origin: "https://evil.example" })).error.code).toBe("BAD_ORIGIN");
    expect((await owner("POST", "/categories", { name: "z" }, { "X-VJ-Client": "" })).error.code).toBe("BAD_ORIGIN");
    expect(ORIGIN).toContain("localhost");
  });
  it("keeps staff inside their branch", async () => {
    const p = await mkProduct(owner, {}, { quantity: 5, unitCostMinor: 100 }), s = (await sell(cashier, [{ productId: p, quantity: 1 }])).data;
    for (const path of [`/sales/${s.id}`, "/inventory/movements?branchId=b1", "/products?branchId=b1", "/sales?branchId=b1", "/held-bills?branchId=b1"]) expect([403, 404], path).toContain((await cashier2("GET", path)).status);
    expect((await manager("GET", "/reports/branches?branchId=b2")).status).toBe(403);
    expect((await manager("GET", "/reports/branches")).data.rows.every((r: any) => r.branch === "MAIN")).toBe(true);
    expect((await cashier2("GET", "/sales")).data.every((r: any) => r.branchId === "b2")).toBe(true);
  });
  it("hides cost and profit in every response", async () => {
    const p = await mkProduct(owner, { defaultCostMinor: 777 }, { quantity: 5, unitCostMinor: 777 }), s = (await sell(cashier, [{ productId: p, quantity: 1 }])).data;
    expect(s.items[0]).not.toHaveProperty("cogsMinor");
    for (const c of [cashier, manager]) {
      const r = (await c("GET", `/products/${p}?branchId=b1`)).data; expect(r).not.toHaveProperty("defaultCostMinor"); expect(r).not.toHaveProperty("stockValueMinor");
      const m = (await c("GET", `/inventory/movements?productId=${p}`)).data; expect(m.every((x: any) => !("valueMinor" in x))).toBe(true);
    }
    expect((await manager("GET", "/reports/products/export")).text).not.toMatch(/Gross profit/);
    expect((await owner("GET", "/reports/products/export")).text).toMatch(/Gross profit/);
    expect((await manager("GET", "/reports/profit")).status).toBe(403);
    for (const path of ["/reports/products", "/dashboard", "/staff", "/settings", "/audit-logs", "/backups", "/roles"]) expect((await cashier("GET", path)).status, path).toBe(403);
    const cur = (await manager("GET", `/products/${p}?branchId=b1`)).data;
    await manager("PATCH", `/products/${p}`, { ...cur, sku: cur.sku, nameEn: "Renamed", defaultCostMinor: null });
    expect((await owner("GET", `/products/${p}?branchId=b1`)).data).toMatchObject({ nameEn: "Renamed", defaultCostMinor: 777 });
  });
  it("disables, resets and protects accounts", async () => {
    const id = (await owner("POST", "/staff", { login: "temp", displayName: "Temp", password: PW })).data.id;
    await owner("PUT", `/staff/${id}/roles`, { businessRoleId: null, branches: [{ branchId: "b1", roleId: "rC" }] });
    const t = await S.login("temp"); expect((await t.call("GET", "/auth/me")).status).toBe(200);
    await owner("PATCH", `/staff/${id}`, { active: false });
    expect((await t.call("GET", "/auth/me")).status).toBe(401); expect((await S.login("temp")).status).toBe(401);
    expect((await owner("PATCH", "/staff/owner", { active: false })).error.code).toBe("LAST_OWNER");
    expect((await owner("PUT", "/staff/owner/roles", { businessRoleId: null, branches: [] })).error.code).toBe("LAST_OWNER");
    expect((await owner("GET", "/auth/me")).status).toBe(200);
    expect((await owner("PATCH", "/roles/rO", { name: "x", permissions: [], maxDiscountBp: 0 })).error.code).toBe("RESERVED_ROLE");
  });
  it("a delegated staff manager cannot raise their own rights", async () => {
    const role = (await owner("POST", "/roles", { name: "HR", permissions: ["staff.manage"], maxDiscountBp: 0 })).data.id, id = (await owner("POST", "/staff", { login: "hr-lead", displayName: "HR", password: PW })).data.id;
    await owner("PUT", `/staff/${id}/roles`, { businessRoleId: role, branches: [] });
    const hr = (await S.login("hr-lead")).call;
    expect((await hr("PATCH", `/roles/${role}`, { name: "HR", permissions: ["staff.manage", "profit.read"], maxDiscountBp: 0 })).status).toBe(403);
    expect((await hr("PUT", "/staff/cashier/roles", { businessRoleId: "rO", branches: [] })).status).toBe(403);
    expect((await hr("PUT", "/staff/cashier/roles", { businessRoleId: null, branches: [{ branchId: "b1", roleId: "rM" }] })).status).toBe(403);
    expect((await hr("PATCH", "/staff/owner", { password: "hacked-password" })).status).toBe(403);
  });
  it("limits password guessing and gives the same answer for unknown users", async () => {
    const a = await S.login("nobody", "wrong-password"), b = await S.login("cashier2", "wrong-password");
    expect(a.error.message).toBe(b.error.message);
    for (let k = 0; k < 4; k++) await S.login("cashier2", "wrong-password");
    expect((await S.login("cashier2")).status).toBe(429);
  });
  it("the owner can remove anything; used records are hidden, and others cannot delete", async () => {
    const del = (path: string, by = owner) => by("DELETE", path), fresh = await mkProduct(owner, { barcodes: ["DEL-1"] }), used = await mkProduct(owner, {}, { quantity: 5, unitCostMinor: 100 });
    const cu = (await owner("POST", "/customers", { name: "Buyer", creditLimitMinor: 99999 })).data.id, sale = (await sell(cashier, [{ productId: used, quantity: 1 }], { set: { customerId: cu, payments: [{ method: "credit", appliedMinor: 5000 }] } })).data;
    expect((await del(`/products/${fresh}`, manager)).status).toBe(403);
    expect((await del(`/products/${fresh}`)).data.result).toBe("deleted"); expect((await owner("GET", `/products/${fresh}?branchId=b1`)).status).toBe(404);
    expect((await del(`/products/${used}`)).data.result).toBe("hidden"); expect((await owner("GET", `/sales/${sale.id}`)).data.items[0].nameEn).toBe("Item");
    expect((await del(`/customers/${cu}`)).error.code).toBe("OWES_MONEY");
    // Cancelling the bill clears the debt; then the customer can be hidden.
    expect((await owner("POST", `/sales/${sale.id}/returns`, { reason: "Cancelled: test", items: [{ saleItemId: sale.items[0].id, quantity: 1, restock: true }] })).data.sale.returnStatus).toBe("FULL");
    expect((await del(`/customers/${cu}`)).data.result).toBe("hidden");
    const cat = (await owner("POST", "/categories", { name: "Temp cat" })).data.id, sp = (await owner("POST", "/suppliers", { name: "Temp sup" })).data.id, br = (await owner("POST", "/branches", { code: "TMP", name: "Temp" })).data.id, role = (await owner("POST", "/roles", { name: "Temp role", permissions: [], maxDiscountBp: 0 })).data.id, st = (await owner("POST", "/staff", { login: "temp-del", displayName: "T", password: PW })).data.id;
    for (const path of [`/categories/${cat}`, `/suppliers/${sp}`, `/branches/${br}`, `/roles/${role}`, `/staff/${st}`]) expect((await del(path)).data?.result, path).toBe("deleted");
    expect((await del("/roles/rC")).error.code).toBe("IN_USE"); expect((await del("/roles/rO")).error.code).toBe("RESERVED_ROLE"); expect((await del("/staff/owner")).error.code).toBe("OWN_ACCOUNT");
    expect((await del("/branches/b2")).data.result).toBe("hidden"); await owner("PATCH", "/branches/b2", { name: "TWN", active: true });
  });
  it("demo mode uses only the demo database, for owners only, and refuses a stale page", async () => {
    const D = await setup(); // a second, separate system plays the demo
    S.env.DEMO_DB = D.db;
    try {
      const real = await S.login("owner"), rc = real.headers.get("set-cookie")!.split(";")[0]!, live = (await one("SELECT COUNT(*) AS n FROM categories")).n;
      expect((await cashier("POST", "/auth/demo", {})).status).toBe(403);
      const on = await real.call("POST", "/auth/demo", {}), dc = on.headers.get("set-cookie")!.split(";")[0]!; expect(dc).toMatch(/^vj_demo=/);
      const both = S.client(`${rc}; ${dc}`), M = { "X-VJ-Mode": "demo" };
      expect((await both("GET", "/auth/me")).data).toMatchObject({ demoMode: true, demoAvailable: false });
      // A page opened before the switch still says "live": nothing may be saved on either side.
      expect((await both("POST", "/categories", { name: "Stale" })).error.code).toBe("MODE_CHANGED");
      expect((await real.call("POST", "/categories", { name: "Stale" }, M)).error.code).toBe("MODE_CHANGED");
      expect((await both("POST", "/categories", { name: "Only demo" }, M)).status).toBe(201);
      expect((await one("SELECT COUNT(*) AS n FROM categories")).n).toBe(live);
      expect((await D.db.prepare("SELECT COUNT(*) AS n FROM categories").first<any>()).n).toBe(1);
      // The real session token is worth nothing in the demo, and the demo token nothing in the real system.
      expect((await S.client(`vj_session=${dc.split("=")[1]}`)("GET", "/auth/me")).status).toBe(401);
      expect((await S.client(`${rc}; vj_demo=${rc.split("=")[1]}`)("GET", "/auth/me")).error.code).toBe("MODE_CHANGED");
      const off = await both("POST", "/auth/logout", {}, M); expect(off.headers.get("set-cookie")).toMatch(/^vj_demo=;/);
      expect((await real.call("GET", "/auth/me")).data).toMatchObject({ demoMode: false, demoAvailable: true });
    } finally { S.env.DEMO_DB = undefined; await D.mf.dispose(); }
  });
  it("a PIN works only on its own device, stops after 5 wrong tries, and ends with a password change", async () => {
    const id = (await owner("POST", "/staff", { login: "pin-user", displayName: "Pin User", password: PW })).data.id; await owner("PUT", `/staff/${id}/roles`, { businessRoleId: null, branches: [{ branchId: "b1", roleId: "rC" }] });
    const first = await S.login("pin-user"), sess = first.headers.get("set-cookie")!.split(";")[0]!;
    expect((await first.call("POST", "/auth/pin", { pin: "1111" })).status).toBe(422);
    const set = await first.call("POST", "/auth/pin", { pin: "2580" }), device = set.headers.get("set-cookie")!.split(";")[0]!; expect(device).toMatch(/^vj_device=/); expect(set.headers.get("set-cookie")).toMatch(/HttpOnly/);
    expect((await S.client(`${sess}; ${device}`)("GET", "/auth/me")).data).toMatchObject({ pinSet: true, freshPassword: true });
    const till = S.client(device), go = (pin: string, by = till) => by("POST", "/auth/pin-login", { userId: id, pin });
    expect((await till("GET", "/auth/device")).data).toEqual([{ id, name: "Pin User" }]);
    // Knowing the right PIN is useless anywhere else.
    expect((await S.client("")("GET", "/auth/device")).data).toEqual([]); expect((await go("2580", S.client(""))).error.code).toBe("PIN_OFF"); expect((await go("2580", S.client("vj_device=guess"))).status).toBe(401);
    expect((await go("0001")).error).toMatchObject({ code: "BAD_PIN", left: 4 });
    const ok = await go("2580"), pinSess = ok.headers.get("set-cookie")!.split(";")[0]!; expect(ok.status).toBe(200);
    // Someone at an unlocked till cannot replace the PIN without the password.
    const unlocked = S.client(`${pinSess}; ${device}`); expect((await unlocked("POST", "/auth/pin", { pin: "7391" })).status).toBe(422); expect((await unlocked("POST", "/auth/pin", { pin: "7391", password: PW })).status).toBe(200);
    const tries = await Promise.all(Array.from({ length: 12 }, (_, k) => go(String(5000 + k)))); expect(tries.filter((r) => r.error.code === "BAD_PIN")).toHaveLength(4);
    expect((await go("7391")).error.code).toBe("PIN_OFF"); expect((await till("GET", "/auth/device")).data).toEqual([]);
    const again = await S.login("pin-user"), c2 = again.headers.get("set-cookie")!.split(";")[0]!; await S.client(`${c2}; ${device}`)("POST", "/auth/pin", { pin: "2580" }); expect((await go("2580")).status).toBe(200);
    await owner("PATCH", `/staff/${id}`, { password: "another-password" }); expect((await go("2580")).error.code).toBe("PIN_OFF");
  });
  it("backups, staff and roles need a recent password, and guessing it is limited", async () => {
    const s = await S.login("manager"), tok = s.headers.get("set-cookie")!.split(";")[0]!, o = await S.login("owner"), oc = o.headers.get("set-cookie")!.split(";")[0]!;
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(oc.split("=")[1]!)))].map((x) => x.toString(16).padStart(2, "0")).join("");
    expect((await o.call("POST", "/backups/export", {})).status).toBe(201);
    await S.db.prepare("UPDATE sessions SET via='pin' WHERE token_hash=?").bind(hash).run();
    for (const [m, p, b] of [["POST", "/backups/export", {}], ["GET", "/backups/x", undefined], ["POST", "/staff", { login: "zed", displayName: "Z", password: PW }], ["PATCH", "/staff/cashier", { active: false }], ["PATCH", "/roles/rC", { name: "Cashier", permissions: [], maxDiscountBp: 0 }]] as const) expect((await o.call(m, p, b)).error.code, p).toBe("NEED_PASSWORD");
    expect((await o.call("GET", "/dashboard")).status).toBe(200);
    expect((await o.call("POST", "/auth/confirm", { password: "wrong" })).status).toBe(422);
    const ok = await o.call("POST", "/auth/confirm", { password: PW }), nc = ok.headers.get("set-cookie")!.split(";")[0]!; expect(ok.status).toBe(200);
    expect((await o.call("GET", "/auth/me")).status).toBe(401); // the older token is dead
    expect((await S.client(nc)("POST", "/backups/export", {})).status).toBe(201);
    const m = S.client(tok); for (let k = 0; k < 5; k++) expect((await m("POST", "/auth/confirm", { password: "wrong" })).status).toBe(422);
    expect((await m("POST", "/auth/confirm", { password: PW })).status).toBe(429); await S.db.prepare("DELETE FROM login_attempts").run();
  });
  it("ends idle sessions and does not let a cashier list every customer", async () => {
    await owner("POST", "/customers", { name: "Findme Silva", phone: "0711112222" });
    expect((await cashier("GET", "/customers")).data).toEqual([]); expect((await cashier("GET", "/customers?q=a")).data).toEqual([]);
    const f = await cashier("GET", "/customers?q=Findme"); expect(f.data).toHaveLength(1); expect(f.meta.nextCursor).toBeNull(); expect((await manager("GET", "/customers")).data.length).toBeGreaterThan(0);
    const s = await S.login("cashier"), hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s.headers.get("set-cookie")!.split(";")[0]!.split("=")[1]!)))].map((x) => x.toString(16).padStart(2, "0")).join("");
    expect((await s.call("GET", "/auth/me")).status).toBe(200);
    await S.db.prepare("UPDATE sessions SET last_seen=? WHERE token_hash=?").bind(new Date(Date.now() - 5 * 3600_000).toISOString(), hash).run(); expect((await s.call("GET", "/auth/me")).status).toBe(401);
  });
  it("PIN hashes depend on a secret that is not in the database", async () => {
    const s = await S.login("cashier"), sess = s.headers.get("set-cookie")!.split(";")[0]!, dev = (await S.client(sess)("POST", "/auth/pin", { pin: "2580" })).headers.get("set-cookie")!.split(";")[0]!, go = () => S.client(dev)("POST", "/auth/pin-login", { userId: "cashier", pin: "2580" });
    expect((await go()).status).toBe(200); S.env.PIN_PEPPER = "other"; expect((await go()).error.code).toBe("BAD_PIN"); S.env.PIN_PEPPER = "test-pepper"; expect((await go()).status).toBe(200);
  });
  it("a setup link makes one owner, once", async () => {
    const T = "t".repeat(40), hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(T)))].map((x) => x.toString(16).padStart(2, "0")).join("");
    await S.db.batch([S.db.prepare("INSERT INTO roles (id,business_id,name,reserved) VALUES ('rNew','biz','Fresh owner',1)"), S.db.prepare("INSERT INTO setup_tokens (token_hash,business_id,role_id,expires_at) VALUES (?,'biz','rNew','2999-01-01')").bind(hash)]);
    const go = (login: string, token = T) => S.client("")("POST", "/auth/setup", { token, login, displayName: "N", password: PW });
    expect((await go("wrong", "x".repeat(40))).status).toBe(403);
    expect((await Promise.all([go("first"), go("second")])).map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await go("third")).error.code).toBe("SETUP_USED");
  });
  it("stores files in D1 when there is no bucket", async () => {
    const saved = S.env.ASSETS_BUCKET; S.env.ASSETS_BUCKET = undefined;
    try {
      const png = new Uint8Array(999_000).map((_, k) => k % 251); png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const r = await owner("POST", "/assets", png); expect(r.status).toBe(201); expect((await owner("GET", `/assets/${r.data.id}`)).status).toBe(200);
      const b = await owner("POST", "/backups/export", {}), f = await owner("GET", `/backups/${b.data.id}`); expect(JSON.parse(f.text).tables.sales.length).toBe(b.data.counts.sales);
    } finally { S.env.ASSETS_BUCKET = saved; }
  });
  it("accepts only real PNG or JPEG logos", async () => {
    expect((await owner("POST", "/assets", new TextEncoder().encode("<svg onload=alert(1)>"))).error.code).toBe("FILE_TYPE");
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]), r = await owner("POST", "/assets", png);
    expect(r.status).toBe(201); expect((await owner("GET", `/assets/${r.data.id}`)).headers.get("content-type")).toBe("image/png");
  });
  it("treats SQL and wildcard characters as plain text", async () => {
    expect((await cashier("GET", `/products?branchId=b1&q=${encodeURIComponent("%' OR 1=1 --")}`)).data).toHaveLength(0);
    expect((await cashier("GET", `/products?branchId=b1&q=${encodeURIComponent("%")}`)).data).toHaveLength(0);
  });
});
