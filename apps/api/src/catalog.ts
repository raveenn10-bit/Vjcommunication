import { Hono } from "hono";
import { AdjustmentInput, BarcodesInput, BranchPriceInput, CategoryInput, ImportPreviewInput, ProductInput, ProductPatch, PurchaseInput, SupplierInput } from "@vj/contracts";
import { mulDivRound, normalizeBarcode, normalizePhone, parseCsv, parseLKR, toCsv } from "@vj/domain";
import { ApiError, audit, body, can, canAny, IN, like, need, needAny, needBusiness, now, page, paged, postOnce, removeOrHide, run, scope, sha256, uid, type AppEnv, type Ctx, type Row } from "./lib";

const COST = ["defaultCostMinor", "stockValueMinor", "avgCostMinor"];
/** Removes cost fields on the server unless the user may see them. */
const hideCost = (c: Ctx, r: Row, branchId?: string) => {
  if (!(branchId ? can(c.var.user, "cost.read", branchId) : canAny(c.var.user, "cost.read"))) for (const k of COST) delete r[k];
  return r;
};
const SELECT = `SELECT p.id, p.sku, p.name_en AS nameEn, p.name_si AS nameSi, p.kind, p.category_id AS categoryId, cat.name AS categoryName, p.base_unit AS baseUnit,
  COALESCE(bp.price_minor, p.selling_minor) AS priceMinor, p.selling_minor AS sellingMinor, bp.price_minor AS branchPriceMinor, p.default_cost_minor AS defaultCostMinor, p.taxable, p.active, p.min_qty AS minQty, p.version,
  CASE WHEN p.kind='STOCK' THEN COALESCE(s.qty_base,0) END AS stockQty, s.inventory_value_minor AS stockValueMinor,
  (SELECT json_group_array(code) FROM (SELECT normalized_code AS code FROM product_barcodes b WHERE b.product_id=p.id ORDER BY b.rowid)) AS barcodes,
  (SELECT json_group_array(json_object('id',id,'label',label,'multiplier',multiplier,'sellingMinor',selling_minor)) FROM product_units pu WHERE pu.product_id=p.id AND pu.active=1) AS units
  FROM products p LEFT JOIN categories cat ON cat.id=p.category_id LEFT JOIN branch_prices bp ON bp.product_id=p.id AND bp.branch_id=?1 LEFT JOIN branch_stock s ON s.product_id=p.id AND s.branch_id=?1`;
const shape = (r: Row) => ({ ...r, taxable: !!r.taxable, active: !!r.active, barcodes: JSON.parse(r.barcodes), units: JSON.parse(r.units) }) as Row;
const branchOf = (c: Ctx) => {
  const b = c.req.query("branchId") ?? [...c.var.user.branches.keys()][0];
  if (!b || !c.var.user.branches.has(b)) throw new ApiError(403, "FORBIDDEN", "You do not have access to this branch");
  return b;
};
const barcodeStmts = (db: D1Database, biz: string, id: string, codes: string[]) => [...new Set(codes.map(normalizeBarcode).filter(Boolean))].map((x) =>
  db.prepare("INSERT INTO product_barcodes (business_id, product_id, normalized_code) VALUES (?,?,?)").bind(biz, id, x));

/** Shop-made barcodes: 8 digits counting up from 20000001. One statement takes the next numbers, and the primary key forbids repeats, so no two products can share one. */
const shopBarcodes = (db: D1Database, biz: string, idsJson: string, onlyMissing: boolean) =>
  db.prepare(`INSERT INTO product_barcodes (business_id, product_id, normalized_code) SELECT ?1, p.id, printf('%08d', COALESCE((SELECT MAX(CAST(normalized_code AS INTEGER)) FROM product_barcodes WHERE business_id=?1 AND normalized_code GLOB '2[0-9][0-9][0-9][0-9][0-9][0-9][0-9]'), 20000000) + ROW_NUMBER() OVER (ORDER BY p.name_en, p.id))
    FROM products p WHERE p.business_id=?1 AND p.kind='STOCK' AND p.id IN (SELECT value FROM json_each(?2)) AND (NOT ?3 OR NOT EXISTS (SELECT 1 FROM product_barcodes b WHERE b.product_id=p.id))`).bind(biz, idsJson, +onlyMissing);

export const catalog = new Hono<AppEnv>()
  .get("/categories", async (c) => c.json({ data: (await c.env.DB.prepare("SELECT c.id, c.name, c.active, (SELECT COUNT(*) FROM products p WHERE p.category_id=c.id AND p.active=1) AS productCount FROM categories c WHERE business_id=? ORDER BY c.name").bind(c.var.user.businessId).all()).results }))
  .post("/categories", async (c) => {
    const u = needAny(c, "catalog.manage"), i = await body(c, CategoryInput), id = uid();
    await run(c, [c.env.DB.prepare("INSERT INTO categories (id, business_id, name, active) VALUES (?,?,?,?)").bind(id, u.businessId, i.name, +i.active), audit(c, "category.create", "category", id, i)]);
    return c.json({ data: { id } }, 201);
  })
  .patch("/categories/:id", async (c) => {
    const u = needAny(c, "catalog.manage"), i = await body(c, CategoryInput), id = c.req.param("id");
    await run(c, [c.env.DB.prepare("UPDATE categories SET name=?, active=? WHERE id=? AND business_id=?").bind(i.name, +i.active, id, u.businessId), audit(c, "category.update", "category", id, i)]);
    return c.json({ data: { id } });
  })
  .get("/products", async (c) => {
    const u = c.var.user, b = branchOf(c), { limit, cursor } = page(c, 200), q = (c.req.query("q") ?? "").trim(), cat = c.req.query("categoryId") ?? "", kind = c.req.query("kind") ?? "";
    const all = c.req.query("active") === "all" && canAny(u, "catalog.manage"), low = c.req.query("low") === "1";
    const { results } = await c.env.DB.prepare(`${SELECT} WHERE p.business_id=?2 AND (?3='' OR p.name_en LIKE ?4 ESCAPE '\\' OR p.name_si LIKE ?4 ESCAPE '\\' OR p.sku LIKE ?4 ESCAPE '\\' OR EXISTS (SELECT 1 FROM product_barcodes x WHERE x.product_id=p.id AND x.normalized_code LIKE ?5 ESCAPE '\\'))
      AND (?6='' OR p.category_id=?6) AND (?7='' OR p.kind=?7) AND (?8 OR p.active=1) AND (NOT ?9 OR (p.kind='STOCK' AND COALESCE(s.qty_base,0) <= p.min_qty)) AND p.name_en || '|' || p.id > ?10
      ORDER BY p.name_en || '|' || p.id LIMIT ?11`).bind(b, u.businessId, q, like(q), like(normalizeBarcode(q)), cat, kind, +all, +low, cursor, limit + 1).all<Row>();
    return c.json(paged(results.map((r) => hideCost(c, shape(r), b)), limit, (r) => `${r.nameEn}|${r.id}`));
  })
  .get("/products/barcode/:code", async (c) => {
    const b = branchOf(c), code = c.req.param("code");
    const r = await c.env.DB.prepare(`${SELECT} WHERE p.business_id=?2 AND p.active=1 AND (p.id=(SELECT product_id FROM product_barcodes WHERE business_id=?2 AND normalized_code=?3) OR p.sku=?4) LIMIT 1`)
      .bind(b, c.var.user.businessId, normalizeBarcode(code), code.trim().toUpperCase()).first<Row>();
    if (!r) throw new ApiError(404, "NOT_FOUND", "No product has this barcode");
    return c.json({ data: hideCost(c, shape(r), b) });
  })
  .get("/products/:id", async (c) => {
    const b = branchOf(c), r = await c.env.DB.prepare(`${SELECT} WHERE p.business_id=?2 AND p.id=?3`).bind(b, c.var.user.businessId, c.req.param("id")).first<Row>();
    if (!r) throw new ApiError(404, "NOT_FOUND", "Product not found");
    return c.json({ data: hideCost(c, shape(r), b) });
  })
  .post("/products", async (c) => {
    const u = needAny(c, "catalog.manage"), i = await body(c, ProductInput), id = uid(), t = now(), db = c.env.DB;
    await run(c, [
      db.prepare("INSERT INTO products (id,business_id,sku,name_en,name_si,kind,category_id,base_unit,selling_minor,default_cost_minor,taxable,active,min_qty,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(id, u.businessId, i.sku, i.nameEn, i.nameSi, i.kind, i.categoryId, i.baseUnit, i.sellingMinor, i.defaultCostMinor, +i.taxable, +i.active, i.minQty, t, t),
      ...barcodeStmts(db, u.businessId, id, i.barcodes), shopBarcodes(db, u.businessId, JSON.stringify([id]), true),
      ...i.units.map((x) => db.prepare("INSERT INTO product_units (id,business_id,product_id,label,multiplier,selling_minor) VALUES (?,?,?,?,?,?)").bind(uid(), u.businessId, id, x.label, x.multiplier, x.sellingMinor)),
      audit(c, "product.create", "product", id, { sku: i.sku, sellingMinor: i.sellingMinor }),
    ]);
    return c.json({ data: { id } }, 201);
  })
  .patch("/products/:id", async (c) => {
    const u = needAny(c, "catalog.manage"), i = await body(c, ProductPatch), id = c.req.param("id"), db = c.env.DB;
    const old = await db.prepare("SELECT version, selling_minor, default_cost_minor FROM products WHERE id=? AND business_id=?").bind(id, u.businessId).first<Row>();
    if (!old) throw new ApiError(404, "NOT_FOUND", "Product not found");
    if (old.version !== i.version) throw new ApiError(409, "STALE", "Someone else changed this product. Reload it");
    // A user who cannot see cost cannot blank it by saving the form.
    const cost = canAny(u, "cost.read") ? i.defaultCostMinor : old.default_cost_minor, keep = JSON.stringify(i.units.flatMap((x) => x.id ?? []));
    await run(c, [
      db.prepare("UPDATE products SET sku=?, name_en=?, name_si=?, category_id=?, base_unit=?, selling_minor=?, default_cost_minor=?, taxable=?, active=?, min_qty=?, version=version+1, updated_at=? WHERE id=? AND version=?")
        .bind(i.sku, i.nameEn, i.nameSi, i.categoryId, i.baseUnit, i.sellingMinor, cost, +i.taxable, +i.active, i.minQty, now(), id, i.version),
      db.prepare("DELETE FROM product_barcodes WHERE product_id=?").bind(id), ...barcodeStmts(db, u.businessId, id, i.barcodes),
      db.prepare(`UPDATE product_units SET active=0 WHERE product_id=? AND id NOT ${IN}`).bind(id, keep),
      ...i.units.map((x) => x.id ? db.prepare("UPDATE product_units SET label=?, multiplier=?, selling_minor=? WHERE id=? AND product_id=?").bind(x.label, x.multiplier, x.sellingMinor, x.id, id)
        : db.prepare("INSERT INTO product_units (id,business_id,product_id,label,multiplier,selling_minor) VALUES (?,?,?,?,?,?)").bind(uid(), u.businessId, id, x.label, x.multiplier, x.sellingMinor)),
      audit(c, "product.update", "product", id, { fromPrice: old.selling_minor, toPrice: i.sellingMinor, active: i.active }),
    ]);
    return c.json({ data: { id } });
  })
  .post("/products/barcodes", async (c) => {
    // mode "missing" fills in products without a barcode; "new" gives every product another one. Older codes keep working, because labels may already be on the goods.
    const u = needAny(c, "catalog.manage"), i = await body(c, BarcodesInput), db = c.env.DB, ids = JSON.stringify([...new Set(i.productIds)]);
    await run(c, [
      db.prepare(`UPDATE products SET version=version+1 WHERE business_id=? AND kind='STOCK' AND id ${IN}`).bind(u.businessId, ids),
      shopBarcodes(db, u.businessId, ids, i.mode === "missing"), audit(c, "product.barcodes", "product", i.productIds.length === 1 ? i.productIds[0]! : "many", { mode: i.mode, products: i.productIds.length }),
    ]);
    const { results } = await db.prepare(`SELECT product_id AS id, normalized_code AS code FROM product_barcodes WHERE business_id=? AND product_id ${IN} ORDER BY rowid`).bind(u.businessId, ids).all<Row>();
    return c.json({ data: Object.fromEntries(results.map((r) => [r.id, r.code])) }, 201);
  })
  .delete("/products/:id", async (c) => {
    const u = needBusiness(c, "catalog.manage"), id = c.req.param("id"), db = c.env.DB, own = "(SELECT id FROM products WHERE id=? AND business_id=?)";
    const result = await removeOrHide(c, "product", id, [
      ...["product_barcodes", "product_units", "branch_prices"].map((t) => db.prepare(`DELETE FROM ${t} WHERE product_id IN ${own}`).bind(id, u.businessId)),
      db.prepare("DELETE FROM products WHERE id=? AND business_id=?").bind(id, u.businessId),
    ], [db.prepare("UPDATE products SET active=0, version=version+1 WHERE id=? AND business_id=?").bind(id, u.businessId)]);
    return c.json({ data: { result } });
  })
  .delete("/categories/:id", async (c) => {
    const u = needBusiness(c, "catalog.manage"), id = c.req.param("id"), db = c.env.DB;
    return c.json({ data: { result: await removeOrHide(c, "category", id, [db.prepare("DELETE FROM categories WHERE id=? AND business_id=?").bind(id, u.businessId)], [db.prepare("UPDATE categories SET active=0 WHERE id=? AND business_id=?").bind(id, u.businessId)]) } });
  })
  .delete("/suppliers/:id", async (c) => {
    const u = needBusiness(c, "inventory.adjust"), id = c.req.param("id"), db = c.env.DB;
    return c.json({ data: { result: await removeOrHide(c, "supplier", id, [db.prepare("DELETE FROM suppliers WHERE id=? AND business_id=?").bind(id, u.businessId)], [db.prepare("UPDATE suppliers SET active=0 WHERE id=? AND business_id=?").bind(id, u.businessId)]) } });
  })
  .put("/products/:id/branch-prices/:branchId", async (c) => {
    const b = c.req.param("branchId"), u = need(c, "catalog.manage", b), i = await body(c, BranchPriceInput), id = c.req.param("id");
    await run(c, [
      c.env.DB.prepare("INSERT INTO branch_prices (business_id,branch_id,product_id,price_minor) VALUES (?,?,?,?) ON CONFLICT (branch_id,product_id) DO UPDATE SET price_minor=excluded.price_minor, version=version+1").bind(u.businessId, b, id, i.priceMinor),
      audit(c, "product.branch_price", "product", id, i, b),
    ]);
    return c.json({ data: { id } });
  })

  .get("/inventory/movements", async (c) => {
    const s = scope(c, "inventory.read"), { limit, cursor } = page(c), pid = c.req.query("productId") ?? "";
    const { results } = await c.env.DB.prepare(`SELECT m.id, m.branch_id AS branchId, b.code AS branchCode, m.product_id AS productId, p.name_en AS nameEn, p.sku, m.signed_qty_base AS qty, m.signed_value_minor AS valueMinor, m.kind, m.source_id AS sourceId, m.reason, u.display_name AS actor, m.created_at AS createdAt
      FROM stock_movements m JOIN products p ON p.id=m.product_id JOIN branches b ON b.id=m.branch_id JOIN users u ON u.id=m.actor_id
      WHERE m.business_id=? AND m.branch_id ${IN} AND (?='' OR m.product_id=?) AND (?='' OR m.created_at||m.id < ?) ORDER BY m.created_at||m.id DESC LIMIT ?`)
      .bind(c.var.user.businessId, s.json, pid, pid, cursor, cursor, limit + 1).all<Row>();
    for (const r of results) if (!can(c.var.user, "cost.read", r.branchId)) delete r.valueMinor;
    return c.json(paged(results, limit, (r) => r.createdAt + r.id));
  })
  .post("/inventory/adjustments", async (c) => {
    const i = await body(c, AdjustmentInput), u = need(c, "inventory.adjust", i.branchId), db = c.env.DB, incoming = i.kind === "OPENING" || i.kind === "ADJUST_IN";
    const r = await postOnce(c, "stock.adjust", i, async (id) => {
      let value: number | null = null;
      if (incoming) {
        const p = await db.prepare("SELECT p.default_cost_minor AS d, s.qty_base AS q, s.inventory_value_minor AS v FROM products p LEFT JOIN branch_stock s ON s.product_id=p.id AND s.branch_id=? WHERE p.id=? AND p.business_id=?").bind(i.branchId, i.productId, u.businessId).first<Row>();
        if (!p) throw new ApiError(404, "NOT_FOUND", "Product not found");
        if (i.unitCostMinor != null) value = i.unitCostMinor * i.quantity;
        else if (p.q > 0) value = mulDivRound(p.v, i.quantity, p.q);
        else if (p.d != null) value = p.d * i.quantity;
        else throw new ApiError(422, "VALIDATION", "Enter the cost price for this stock", { fieldErrors: { unitCostMinor: "Needed" } });
      }
      return [
        db.prepare("INSERT INTO stock_movements (id,business_id,branch_id,product_id,signed_qty_base,signed_value_minor,kind,source_type,source_id,source_line_id,reason,actor_id,created_at) VALUES (?,?,?,?,?,?,?,'ADJUSTMENT',?,?,?,?,?)")
          .bind(uid(), u.businessId, i.branchId, i.productId, incoming ? i.quantity : -i.quantity, value, i.kind, id, id, i.reason, u.id, now()),
        audit(c, "stock.adjust", "product", i.productId, { kind: i.kind, quantity: i.quantity, reason: i.reason }, i.branchId),
      ];
    });
    return c.json({ data: r }, 201);
  })

  .get("/suppliers", async (c) => { needAny(c, "inventory.adjust"); return c.json({ data: (await c.env.DB.prepare("SELECT id,name,phone,address,active FROM suppliers WHERE business_id=? ORDER BY name").bind(c.var.user.businessId).all()).results }); })
  .post("/suppliers", async (c) => {
    const u = needAny(c, "inventory.adjust"), i = await body(c, SupplierInput), id = uid();
    await run(c, [c.env.DB.prepare("INSERT INTO suppliers (id,business_id,name,phone,address,active) VALUES (?,?,?,?,?,?)").bind(id, u.businessId, i.name, normalizePhone(i.phone), i.address, +i.active), audit(c, "supplier.create", "supplier", id, { name: i.name })]);
    return c.json({ data: { id } }, 201);
  })
  .patch("/suppliers/:id", async (c) => {
    const u = needAny(c, "inventory.adjust"), i = await body(c, SupplierInput), id = c.req.param("id");
    await run(c, [c.env.DB.prepare("UPDATE suppliers SET name=?,phone=?,address=?,active=? WHERE id=? AND business_id=?").bind(i.name, normalizePhone(i.phone), i.address, +i.active, id, u.businessId), audit(c, "supplier.update", "supplier", id, { name: i.name })]);
    return c.json({ data: { id } });
  })
  .get("/purchases", async (c) => {
    const s = scope(c, "inventory.adjust"), { limit, cursor } = page(c);
    const { results } = await c.env.DB.prepare(`SELECT p.id, p.branch_id AS branchId, b.code AS branchCode, s.name AS supplier, p.supplier_ref AS supplierRef, p.receipt_date AS receiptDate, p.total_minor AS totalMinor, p.posted_at AS postedAt,
      (SELECT json_group_array(json_object('productId',x.id,'nameEn',x.name_en,'sku',x.sku,'quantity',i.qty_base,'lineTotalMinor',i.line_total_minor)) FROM purchase_items i JOIN products x ON x.id=i.product_id WHERE i.purchase_id=p.id) AS items
      FROM purchases p JOIN suppliers s ON s.id=p.supplier_id JOIN branches b ON b.id=p.branch_id WHERE p.business_id=? AND p.branch_id ${IN} AND (?='' OR p.posted_at||p.id < ?) ORDER BY p.posted_at||p.id DESC LIMIT ?`).bind(c.var.user.businessId, s.json, cursor, cursor, limit + 1).all<Row>();
    return c.json(paged(results.map((r) => {
      const items = JSON.parse(r.items) as Row[], see = can(c.var.user, "cost.read", r.branchId);
      if (!see) { delete r.totalMinor; items.forEach((x) => delete x.lineTotalMinor); }
      return { ...r, items };
    }), limit, (r) => r.postedAt + r.id));
  })
  .post("/purchases", async (c) => {
    const i = await body(c, PurchaseInput), u = need(c, "inventory.adjust", i.branchId), db = c.env.DB;
    const r = await postOnce(c, "purchase.post", i, async (id) => {
      const t = now(), items = JSON.stringify(i.items.map((x) => ({ ...x, id: uid(), mid: uid() }))), total = i.items.reduce((s, x) => s + x.lineTotalMinor, 0);
      return [
        db.prepare("INSERT INTO purchases (id,business_id,branch_id,supplier_id,supplier_ref,status,receipt_date,total_minor,actor_id,posted_at) VALUES (?,?,?,?,?,'POSTED',?,?,?,?)").bind(id, u.businessId, i.branchId, i.supplierId, i.supplierRef, i.receiptDate, total, u.id, t),
        db.prepare("INSERT INTO purchase_items (id,purchase_id,business_id,product_id,qty_base,line_total_minor) SELECT value->>'id',?,?,value->>'productId',value->>'quantity',value->>'lineTotalMinor' FROM json_each(?)").bind(id, u.businessId, items),
        db.prepare("INSERT INTO stock_movements (id,business_id,branch_id,product_id,signed_qty_base,signed_value_minor,kind,source_type,source_id,source_line_id,actor_id,created_at) SELECT value->>'mid',?,?,value->>'productId',value->>'quantity',value->>'lineTotalMinor','PURCHASE','PURCHASE',?,value->>'id',?,? FROM json_each(?)").bind(u.businessId, i.branchId, id, u.id, t, items),
        audit(c, "purchase.post", "purchase", id, { lines: i.items.length, total }, i.branchId),
      ];
    });
    return c.json({ data: r }, 201);
  })

  .get("/imports/template", (c) => {
    needAny(c, "catalog.manage");
    return c.body(toCsv([COLUMNS, ["EX-001", "Example exercise book 80 pages", "", "4790000000001", "Books", "STOCK", "pcs", "90.00", "120.00", "50", "MAIN", "10"], ["EX-S01", "Example photocopy A4", "", "", "Services", "SERVICE", "page", "", "10.00", "", "", ""]]), 200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="product-import-template.csv"' });
  })
  .post("/imports/preview", async (c) => {
    const u = needAny(c, "catalog.manage"), { csv } = await body(c, ImportPreviewInput), db = c.env.DB, biz = u.businessId;
    let rows: string[][];
    try { rows = parseCsv(csv); } catch (e) { throw new ApiError(422, "BAD_CSV", (e as Error).message); }
    const head = rows.shift()?.map((h) => h.trim().toLowerCase()) ?? [], missing = ["sku", "name_en", "kind", "price"].filter((x) => !head.includes(x));
    if (missing.length) throw new ApiError(422, "BAD_CSV", `Missing columns: ${missing.join(", ")}`);
    if (!rows.length || rows.length > 5000) throw new ApiError(422, "BAD_CSV", "The file must have 1 to 5,000 product rows");
    const recs = rows.map((r) => Object.fromEntries(head.map((h, k) => [h, (r[k] ?? "").trim()])) as Record<string, string>);
    const [sk, bc] = await db.batch<Row>([
      db.prepare(`SELECT sku FROM products WHERE business_id=? AND sku ${IN}`).bind(biz, JSON.stringify(recs.map((r) => (r.sku ?? "").toUpperCase()))),
      db.prepare(`SELECT normalized_code AS code FROM product_barcodes WHERE business_id=? AND normalized_code ${IN}`).bind(biz, JSON.stringify(recs.map((r) => normalizeBarcode(r.barcode ?? "")))),
    ]);
    const skus = new Set(sk!.results.map((r) => r.sku)), codes = new Set(bc!.results.map((r) => r.code)), seenS = new Set<string>(), seenB = new Set<string>();
    const byCode = new Map([...u.branches.values()].map((b) => [b.code, b]));
    const out = recs.map((r, k) => {
      const e: string[] = [], sku = (r.sku ?? "").toUpperCase(), barcode = normalizeBarcode(r.barcode ?? ""), kind = (r.kind ?? "").toUpperCase(), price = parseLKR(r.price ?? ""), cost = r.cost ? parseLKR(r.cost) : null;
      const int = (v: string | undefined, label: string) => { if (!v) return 0; if (!/^\d{1,7}$/.test(v)) { e.push(`${label} must be a whole number`); return 0; } return Number(v); };
      const qty = int(r.opening_qty, "opening_qty"), minQty = int(r.min_qty, "min_qty"), branch = byCode.get((r.branch_code ?? "").toUpperCase());
      if (!sku || sku.length > 40) e.push("SKU is needed (up to 40 characters)"); else if (skus.has(sku)) e.push("SKU already exists"); else if (seenS.has(sku)) e.push("SKU is repeated in this file");
      seenS.add(sku);
      if (barcode) { if (/E\+?\d+$/.test(barcode) && (r.barcode ?? "").includes(".")) e.push("Barcode was changed by Excel. Format the column as text"); else if (codes.has(barcode)) e.push("Barcode already exists"); else if (seenB.has(barcode)) e.push("Barcode is repeated in this file"); seenB.add(barcode); }
      if (!r.name_en || r.name_en.length > 160) e.push("name_en is needed (up to 160 characters)");
      if (kind !== "STOCK" && kind !== "SERVICE") e.push("kind must be STOCK or SERVICE");
      if (price == null) e.push("price is not a valid amount");
      if (r.cost && cost == null) e.push("cost is not a valid amount");
      if (qty > 0) {
        if (kind === "SERVICE") e.push("Services cannot have opening stock");
        if (cost == null) e.push("cost is needed when there is opening stock");
        if (!branch) e.push("branch_code is not one of your branches"); else if (!branch.perms.has("inventory.adjust")) e.push("You cannot add stock to this branch");
      }
      return { rowNo: k + 2, errors: e, data: { id: uid(), sku, nameEn: r.name_en ?? "", nameSi: r.name_si ?? "", barcode, category: r.category ?? "", kind, unit: r.unit || "pcs", cost, price, qty, minQty, branchId: qty > 0 ? branch?.id ?? null : null } };
    });
    const id = uid(), bad = out.filter((o) => o.errors.length).length, stmts = [db.prepare("INSERT INTO import_jobs (id,business_id,actor_id,status,validated_hash,total_rows,error_rows,created_at) VALUES (?,?,?,'PREVIEW',?,?,?,?)").bind(id, biz, u.id, await sha256(csv), out.length, bad, now())];
    for (let k = 0; k < out.length; k += 500) stmts.push(db.prepare("INSERT INTO import_rows (job_id,row_no,normalized_json,errors_json,status) SELECT ?, value->>'rowNo', value->'data', value->'errors', CASE WHEN json_array_length(value->'errors')=0 THEN 'VALID' ELSE 'ERROR' END FROM json_each(?)").bind(id, JSON.stringify(out.slice(k, k + 500))));
    await run(c, stmts);
    return c.json({ data: { id, totalRows: out.length, errorRows: bad, rows: [...out.filter((o) => o.errors.length).slice(0, 200), ...out.filter((o) => !o.errors.length).slice(0, 50)].map((o) => ({ rowNo: o.rowNo, errors: o.errors, sku: o.data.sku, nameEn: o.data.nameEn, price: o.data.price, qty: o.data.qty })) } }, 201);
  })
  .post("/imports/:id/commit", async (c) => {
    // One call saves up to 100 rows as a single transaction; the client repeats until `remaining` is 0. Repeating a finished chunk is harmless.
    const u = needAny(c, "catalog.manage"), id = c.req.param("id"), db = c.env.DB, t = now(), biz = u.businessId;
    const job = await db.prepare("SELECT error_rows FROM import_jobs WHERE id=? AND business_id=? AND actor_id=?").bind(id, biz, u.id).first<Row>();
    if (!job) throw new ApiError(404, "NOT_FOUND", "Import not found");
    if (job.error_rows > 0) throw new ApiError(409, "IMPORT_HAS_ERRORS", "Fix the rows with errors and upload the file again");
    const { results } = await db.prepare("SELECT row_no, normalized_json FROM import_rows WHERE job_id=? AND status='VALID' ORDER BY row_no LIMIT 100").bind(id).all<Row>();
    if (results.length) {
      const j = `[${results.map((r) => r.normalized_json).join(",")}]`, nos = JSON.stringify(results.map((r) => r.row_no));
      for (const r of results) { const d = JSON.parse(r.normalized_json); if (d.qty > 0) need(c, "inventory.adjust", d.branchId); }
      await run(c, [
        db.prepare("INSERT INTO categories (id,business_id,name) SELECT lower(hex(randomblob(16))), ?1, n FROM (SELECT DISTINCT value->>'category' COLLATE NOCASE AS n FROM json_each(?2)) WHERE n<>'' AND NOT EXISTS (SELECT 1 FROM categories WHERE business_id=?1 AND name=n COLLATE NOCASE)").bind(biz, j),
        db.prepare("INSERT INTO products (id,business_id,sku,name_en,name_si,kind,category_id,base_unit,selling_minor,default_cost_minor,min_qty,created_at,updated_at) SELECT value->>'id',?1,value->>'sku',value->>'nameEn',value->>'nameSi',value->>'kind',(SELECT id FROM categories WHERE business_id=?1 AND name=value->>'category' COLLATE NOCASE),value->>'unit',value->>'price',value->>'cost',value->>'minQty',?2,?2 FROM json_each(?3)").bind(biz, t, j),
        db.prepare("INSERT INTO product_barcodes (business_id,product_id,normalized_code) SELECT ?,value->>'id',value->>'barcode' FROM json_each(?) WHERE value->>'barcode'<>''").bind(biz, j),
        shopBarcodes(db, biz, JSON.stringify(results.map((r) => JSON.parse(r.normalized_json).id)), true),
        db.prepare("INSERT INTO stock_movements (id,business_id,branch_id,product_id,signed_qty_base,signed_value_minor,kind,source_type,source_id,source_line_id,reason,actor_id,created_at) SELECT lower(hex(randomblob(16))),?,value->>'branchId',value->>'id',value->>'qty',(value->>'qty')*(value->>'cost'),'OPENING','IMPORT',?,value->>'id','CSV import',?,? FROM json_each(?) WHERE value->>'qty'>0").bind(biz, id, u.id, t, j),
        db.prepare(`UPDATE import_rows SET status='COMMITTED' WHERE job_id=? AND row_no ${IN}`).bind(id, nos),
        db.prepare("UPDATE import_jobs SET status=CASE WHEN EXISTS (SELECT 1 FROM import_rows WHERE job_id=?1 AND status='VALID') THEN 'COMMITTING' ELSE 'DONE' END WHERE id=?1").bind(id),
        audit(c, "import.commit", "import", id, { rows: results.length }),
      ]);
    }
    const n = await db.prepare("SELECT SUM(status='VALID') AS remaining, SUM(status='COMMITTED') AS committed FROM import_rows WHERE job_id=?").bind(id).first<Row>();
    return c.json({ data: { id, remaining: n!.remaining, committed: n!.committed } });
  });
const COLUMNS = ["sku", "name_en", "name_si", "barcode", "category", "kind", "unit", "cost", "price", "opening_qty", "branch_code", "min_qty"];
