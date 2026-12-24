import { Hono } from "hono";
import { HeldInput, QuoteInput, ReturnInput, SaleInput, type CartItemT } from "@vj/contracts";
import { businessDate, priceCart, prorate, type TaxPolicy } from "@vj/domain";
import { ApiError, audit, body, bumpSeries, can, IN, like, need, needSession, now, openSession, page, paged, postOnce, run, seriesSql, sha256, uid, type AppEnv, type Ctx, type Row } from "./lib";

/** Prices a cart from the database only. The browser's prices are never trusted. */
async function quote(c: Ctx, i: { branchId: string; items: CartItemT[]; billDiscountMinor: number }) {
  const u = need(c, "sales.create", i.branchId), db = c.env.DB, br = u.branches.get(i.branchId)!;
  const ids = JSON.stringify([...new Set(i.items.map((x) => x.productId))]);
  const [biz, prods, units] = await db.batch<Row>([
    db.prepare("SELECT version, tax_policy_json, currency FROM businesses WHERE id=?").bind(u.businessId),
    db.prepare(`SELECT p.*, COALESCE(bp.price_minor,p.selling_minor) AS price, COALESCE(bp.version,0) AS bpv, COALESCE(s.qty_base,0) AS stock FROM products p LEFT JOIN branch_prices bp ON bp.product_id=p.id AND bp.branch_id=?1 LEFT JOIN branch_stock s ON s.product_id=p.id AND s.branch_id=?1 WHERE p.business_id=?2 AND p.active=1 AND p.id IN (SELECT value FROM json_each(?3))`).bind(i.branchId, u.businessId, ids),
    db.prepare(`SELECT * FROM product_units WHERE active=1 AND product_id ${IN}`).bind(ids),
  ]);
  const tax = JSON.parse(biz!.results[0]!.tax_policy_json) as TaxPolicy, P = new Map(prods!.results.map((p) => [p.id, p])), U = new Map(units!.results.map((x) => [x.id, x]));
  const lines = i.items.map((x) => {
    const p = P.get(x.productId);
    if (!p) throw new ApiError(409, "PRICE_CHANGED", "A product on this bill is no longer for sale", { productId: x.productId });
    const unit = x.unitId ? U.get(x.unitId) : null;
    if (x.unitId && unit?.product_id !== p.id) throw new ApiError(409, "PRICE_CHANGED", `The pack size of ${p.name_en} changed`, { productId: p.id });
    const list = (unit ? unit.selling_minor : p.price) as number;
    if (x.overridePriceMinor != null && x.overridePriceMinor !== list) {
      need(c, "sales.override_price", i.branchId);
      if (!x.overrideReason) throw new ApiError(422, "VALIDATION", "Enter a reason for the changed price", { productId: p.id });
    }
    return { x, p, mult: (unit?.multiplier ?? 1) as number, unitLabel: (unit?.label ?? p.base_unit) as string, list, price: x.overridePriceMinor ?? list };
  });
  let priced;
  try { priced = priceCart(lines.map((l) => ({ quantity: l.x.quantity, unitMinor: l.price, lineDiscountMinor: l.x.lineDiscountMinor, taxable: !!l.p.taxable })), i.billDiscountMinor, tax); }
  catch { throw new ApiError(422, "VALIDATION", "The discount is more than the bill"); }
  if (priced.discountMinor > 0) {
    need(c, "sales.discount", i.branchId);
    if (priced.discountMinor * 10000 > priced.subtotalMinor * br.maxDiscountBp) throw new ApiError(403, "DISCOUNT_LIMIT", `Your discount limit is ${br.maxDiscountBp / 100}%`);
  }
  const wanted = new Map<string, number>();
  for (const l of lines) if (l.p.kind === "STOCK") wanted.set(l.p.id, (wanted.get(l.p.id) ?? 0) + l.x.quantity * l.mult);
  const short = [...wanted].filter(([id, q]) => q > P.get(id)!.stock).map(([id, q]) => ({ productId: id, nameEn: P.get(id)!.name_en, wanted: q, available: P.get(id)!.stock }));
  const version = (await sha256(JSON.stringify([biz!.results[0]!.version, lines.map((l) => [l.p.id, l.p.version, l.p.bpv, l.x.unitId])]))).slice(0, 32);
  const { lines: pl, ...totals } = priced;
  return { biz: biz!.results[0]!, tax, lines, pl, totals, short, version };
}
type Quote = Awaited<ReturnType<typeof quote>>;
const quoteDto = (q: Quote) => ({
  quoteVersion: q.version, ...q.totals, tax: q.tax, short: q.short,
  lines: q.lines.map((l, k) => ({ productId: l.p.id, unitId: l.x.unitId, nameEn: l.p.name_en, nameSi: l.p.name_si, unitLabel: l.unitLabel, quantity: l.x.quantity, listMinor: l.list, priceMinor: l.price, ...q.pl[k]! })),
});

export async function saleDetail(c: Ctx, id: string): Promise<Row> {
  const u = c.var.user, db = c.env.DB;
  const s = await db.prepare(`SELECT s.id, s.branch_id AS branchId, s.invoice_no AS invoiceNo, s.cashier_id AS cashierId, s.customer_id AS customerId, s.business_date AS businessDate, s.subtotal_minor AS subtotalMinor, s.discount_minor AS discountMinor, s.tax_minor AS taxMinor, s.total_minor AS totalMinor,
    s.currency, s.committed_at AS committedAt, s.identity_json, t.config_json, t.version AS receiptVersion, cu.phone_normalized AS customerPhone FROM sales s LEFT JOIN customers cu ON cu.id=s.customer_id JOIN invoice_template_versions t ON t.id=s.template_version_id WHERE s.id=? AND s.business_id=? AND s.status='POSTED'`).bind(id, u.businessId).first<Row>();
  if (!s || !u.branches.has(s.branchId) || !(can(u, "sales.read", s.branchId) || s.cashierId === u.id)) throw new ApiError(404, "NOT_FOUND", "Bill not found");
  const [items, pays, rets, bal] = await db.batch<Row>([
    db.prepare(`SELECT i.id, i.product_id AS productId, i.sku, i.name_en AS nameEn, i.name_si AS nameSi, i.unit_label AS unitLabel, i.quantity, i.list_minor AS listMinor, i.selling_minor AS priceMinor, i.gross_minor AS grossMinor, i.discount_minor AS discountMinor, i.tax_minor AS taxMinor, i.net_minor AS netMinor, i.cogs_minor AS cogsMinor, i.kind, i.tax_snapshot_json,
      COALESCE((SELECT SUM(quantity) FROM return_items r WHERE r.sale_item_id=i.id),0) AS returnedQty FROM sale_items i WHERE i.sale_id=? ORDER BY i.line_no`).bind(id),
    db.prepare("SELECT method, applied_minor AS appliedMinor, tendered_minor AS tenderedMinor, change_minor AS changeMinor, reference FROM payments WHERE sale_id=?").bind(id),
    db.prepare("SELECT r.id, r.return_no AS returnNo, r.reason, r.total_minor AS totalMinor, r.created_at AS createdAt, (SELECT json_group_array(json_object('method',method,'amountMinor',amount_minor)) FROM refunds f WHERE f.return_id=r.id) AS refunds, (SELECT json_group_array(json_object('nameEn',si.name_en,'nameSi',si.name_si,'quantity',x.quantity,'refundMinor',x.refund_minor)) FROM return_items x JOIN sale_items si ON si.id=x.sale_item_id WHERE x.return_id=r.id) AS items FROM returns r WHERE r.sale_id=? ORDER BY r.created_at").bind(id),
    db.prepare("SELECT balance_minor AS b FROM customer_credit_balances WHERE customer_id=?").bind(s.customerId ?? ""),
  ]);
  const profit = can(u, "profit.read", s.branchId), { identity_json, config_json, ...rest } = s;
  const tax = JSON.parse(items!.results[0]!.tax_snapshot_json) as TaxPolicy;
  const returned = rets!.results.reduce((n, r) => n + r.totalMinor, 0);
  return { ...rest, identity: JSON.parse(identity_json), receipt: JSON.parse(config_json), tax, customerBalanceMinor: bal!.results[0]?.b ?? null, returnedMinor: returned,
    returnStatus: returned === 0 && !rets!.results.length ? "NONE" : items!.results.every((x) => x.returnedQty === x.quantity) ? "FULL" : "PARTIAL",
    items: items!.results.map(({ tax_snapshot_json: _, cogsMinor, ...x }) => (profit ? { ...x, cogsMinor } : x)), payments: pays!.results,
    returns: rets!.results.map((r) => ({ ...r, refunds: JSON.parse(r.refunds), items: JSON.parse(r.items) })) };
}

export const sales = new Hono<AppEnv>()
  .post("/sales/quote", async (c) => c.json({ data: quoteDto(await quote(c, await body(c, QuoteInput))) }))
  .post("/sales", async (c) => {
    const i = await body(c, SaleInput), u = need(c, "sales.create", i.branchId), db = c.env.DB;
    let short: Quote["short"] = [];
    let r;
    try {
      r = await postOnce(c, "sale.post", i, async (id) => {
        const q = await quote(c, i), total = q.totals.totalMinor;
        if (q.version !== i.quoteVersion || total !== i.expectedTotalMinor) throw new ApiError(409, "PRICE_CHANGED", "Prices changed since this bill was priced. Check the new total", { quote: quoteDto(q) });
        if (q.short.length) throw new ApiError(409, "INSUFFICIENT_STOCK", "There is not enough stock", { items: q.short });
        short = q.short;
        if (i.payments.reduce((s, p) => s + p.appliedMinor, 0) !== total) throw new ApiError(422, "PAYMENT_MISMATCH", "Payments must add up to the bill total");
        if (i.payments.length > 1 && i.payments.some((p) => p.appliedMinor === 0)) throw new ApiError(422, "PAYMENT_MISMATCH", "Remove empty payments");
        for (const p of i.payments) {
          if (p.method === "cash" && (p.tenderedMinor ?? 0) < p.appliedMinor) throw new ApiError(422, "PAYMENT_MISMATCH", "Cash received is less than the cash amount");
          if ((p.method === "card" || p.method === "bank") && !p.reference) throw new ApiError(422, "VALIDATION", "Enter the slip or reference number");
          if (p.method === "credit" && !i.customerId) throw new ApiError(422, "VALIDATION", "Choose a customer for a credit sale");
        }
        const cash = i.payments.find((p) => p.method === "cash"), credit = i.payments.find((p) => p.method === "credit" && p.appliedMinor > 0);
        const session = cash ? await needSession(c, i.branchId) : await openSession(c, i.branchId);
        const meta = await db.prepare(`SELECT b.display_name, b.legal_name, b.logo_asset_id, br.name AS branch, br.address, br.phone, cu.name AS customer, cu.id AS cid,
          (SELECT active_version_id FROM invoice_templates t WHERE t.business_id=b.id AND (t.branch_id=br.id OR t.branch_id IS NULL) AND active_version_id IS NOT NULL ORDER BY t.branch_id IS NULL LIMIT 1) AS tv
          FROM businesses b JOIN branches br ON br.business_id=b.id LEFT JOIN customers cu ON cu.id=? AND cu.business_id=b.id WHERE br.id=?`).bind(i.customerId ?? "", i.branchId).first<Row>();
        if (i.customerId && !meta!.cid) throw new ApiError(422, "BAD_REFERENCE", "Customer not found");
        const t = now(), day = businessDate(), identity = { businessName: meta!.display_name, legalName: meta!.legal_name, logoAssetId: meta!.logo_asset_id, branchName: meta!.branch, address: meta!.address, phone: meta!.phone, cashier: u.displayName, customer: meta!.customer ?? null };
        const items = JSON.stringify(q.lines.map((l, k) => {
          const p = q.pl[k]!, qb = l.x.quantity * l.mult;
          return { id: uid(), mid: uid(), no: k + 1, pid: l.p.id, kind: l.p.kind, sku: l.p.sku, en: l.p.name_en, si: l.p.name_si, unit: l.unitLabel, mult: l.mult, q: l.x.quantity, qb, list: l.list, price: l.price, why: l.x.overrideReason,
            gross: p.grossMinor, disc: p.discountMinor, tax: p.taxMinor, net: p.netMinor, cogs: l.p.kind === "SERVICE" && l.p.default_cost_minor != null ? l.p.default_cost_minor * qb : null, pv: l.p.version, bpv: l.p.bpv };
        }));
        const stmts = [
          bumpSeries(db, i.branchId, "INV"),
          db.prepare(`INSERT INTO sales (id,business_id,branch_id,invoice_no,cashier_id,customer_id,cash_session_id,business_date,status,line_count,subtotal_minor,discount_minor,tax_minor,total_minor,business_version,template_version_id,identity_json,currency,committed_at)
            VALUES (?,?,?,${seriesSql("INV")},?,?,?,?,'POSTING',?,?,?,?,?,?,?,?,?,?)`).bind(id, u.businessId, i.branchId, i.branchId, u.id, i.customerId, session, day, q.lines.length, q.totals.subtotalMinor, q.totals.discountMinor, q.totals.taxMinor, total, q.biz.version, meta!.tv, JSON.stringify(identity), q.biz.currency, t),
          db.prepare(`INSERT INTO sale_items (id,sale_id,business_id,line_no,product_id,kind,sku,name_en,name_si,unit_label,unit_multiplier,quantity,qty_base,list_minor,selling_minor,override_reason,gross_minor,discount_minor,tax_minor,net_minor,cogs_minor,tax_snapshot_json,product_version,branch_price_version)
            SELECT value->>'id',?,?,value->>'no',value->>'pid',value->>'kind',value->>'sku',value->>'en',value->>'si',value->>'unit',value->>'mult',value->>'q',value->>'qb',value->>'list',value->>'price',value->>'why',value->>'gross',value->>'disc',value->>'tax',value->>'net',value->>'cogs',?,value->>'pv',value->>'bpv' FROM json_each(?)`).bind(id, u.businessId, JSON.stringify(q.tax), items),
          db.prepare(`INSERT INTO stock_movements (id,business_id,branch_id,product_id,signed_qty_base,kind,source_type,source_id,source_line_id,actor_id,created_at)
            SELECT value->>'mid',?,?,value->>'pid',-(value->>'qb'),'SALE','SALE',?,value->>'id',?,? FROM json_each(?) WHERE value->>'kind'='STOCK'`).bind(u.businessId, i.branchId, id, u.id, t, items),
          ...i.payments.map((p) => db.prepare("INSERT INTO payments (id,sale_id,method,applied_minor,tendered_minor,change_minor,reference,status,cash_session_id) VALUES (?,?,?,?,?,?,?,'CONFIRMED',?)")
            .bind(uid(), id, p.method, p.appliedMinor, p.method === "cash" ? p.tenderedMinor : null, p.method === "cash" ? p.tenderedMinor! - p.appliedMinor : null, p.reference, p.method === "cash" ? session : null)),
        ];
        if (cash && cash.appliedMinor > 0) stmts.push(db.prepare("INSERT INTO cash_movements (id,cash_session_id,kind,signed_minor,source_id,actor_id,created_at) VALUES (?,?,'SALE',?,?,?,?)").bind(uid(), session, cash.appliedMinor, id, u.id, t));
        if (credit) stmts.push(db.prepare("INSERT INTO credit_transactions (id,business_id,customer_id,branch_id,sale_id,kind,signed_minor,due_date,source_id,actor_id,business_date,created_at) VALUES (?,?,?,?,?,'SALE',?,?,?,?,?,?)").bind(uid(), u.businessId, i.customerId, i.branchId, id, credit.appliedMinor, i.dueDate, id, u.id, day, t));
        if (i.heldBillId) stmts.push(db.prepare("DELETE FROM held_bills WHERE id=? AND branch_id=?").bind(i.heldBillId, i.branchId));
        const special = q.lines.filter((l) => l.price !== l.list).map((l) => ({ sku: l.p.sku, from: l.list, to: l.price, reason: l.x.overrideReason }));
        if (special.length || q.totals.discountMinor) stmts.push(audit(c, "sale.special_price", "sale", id, { overrides: special, discountMinor: q.totals.discountMinor }, i.branchId));
        stmts.push(db.prepare("UPDATE sales SET status='POSTED' WHERE id=?").bind(id));
        return stmts;
      });
    } catch (e) {
      // Lost a race for the last items: tell the cashier which line ran out.
      if (e instanceof ApiError && e.code === "INSUFFICIENT_STOCK" && !e.extra.items) { short = (await quote(c, i)).short; e.extra.items = short; }
      throw e;
    }
    return c.json({ data: await saleDetail(c, r.id), meta: { replayed: r.replayed } }, r.replayed ? 200 : 201);
  })
  .get("/sales/by-key/:key", async (c) => {
    // After a lost connection the till asks here whether the bill was saved.
    const id = await c.env.DB.prepare("SELECT result_id AS id FROM idempotency_keys WHERE business_id=? AND user_id=? AND operation='sale.post' AND key=?").bind(c.var.user.businessId, c.var.user.id, c.req.param("key")).first<string>("id");
    return c.json({ data: id ? await saleDetail(c, id) : null });
  })
  .get("/sales", async (c) => {
    const u = c.var.user, { limit, cursor } = page(c), want = c.req.query("branchId"), q = (c.req.query("q") ?? "").trim(), from = c.req.query("from") ?? "", to = c.req.query("to") ?? "";
    const mine = [...u.branches.values()].filter((b) => !want || b.id === want);
    if (!mine.length) throw new ApiError(403, "FORBIDDEN", "You do not have access to this branch");
    const { results } = await c.env.DB.prepare(`SELECT s.id, s.invoice_no AS invoiceNo, s.branch_id AS branchId, b.name AS branchName, us.display_name AS cashier, cu.name AS customer, s.business_date AS businessDate, s.committed_at AS committedAt, s.total_minor AS totalMinor,
      (SELECT group_concat(method) FROM payments p WHERE p.sale_id=s.id) AS methods, COALESCE((SELECT SUM(total_minor) FROM returns r WHERE r.sale_id=s.id),0) AS returnedMinor
      FROM sales s JOIN branches b ON b.id=s.branch_id JOIN users us ON us.id=s.cashier_id LEFT JOIN customers cu ON cu.id=s.customer_id
      WHERE s.business_id=? AND s.status='POSTED' AND (s.branch_id ${IN} OR (s.branch_id ${IN} AND s.cashier_id=?)) AND (?='' OR s.business_date>=?) AND (?='' OR s.business_date<=?)
      AND (?='' OR s.invoice_no LIKE ? ESCAPE '\\' OR cu.name LIKE ? ESCAPE '\\') AND (?='' OR s.committed_at||s.id < ?) ORDER BY s.committed_at||s.id DESC LIMIT ?`)
      .bind(u.businessId, JSON.stringify(mine.filter((b) => b.perms.has("sales.read")).map((b) => b.id)), JSON.stringify(mine.map((b) => b.id)), u.id, from, from, to, to, q, like(q), like(q), cursor, cursor, limit + 1).all<Row>();
    return c.json(paged(results, limit, (r) => r.committedAt + r.id));
  })
  .get("/sales/:id", async (c) => c.json({ data: await saleDetail(c, c.req.param("id")) }))
  .get("/sales/:id/receipt", async (c) => c.json({ data: await saleDetail(c, c.req.param("id")) }))
  .post("/sales/:id/reprint", async (c) => {
    const s = await saleDetail(c, c.req.param("id"));
    need(c, "sales.reprint", s.branchId as string);
    await run(c, [audit(c, "sale.reprint", "sale", s.id as string, { invoiceNo: s.invoiceNo }, s.branchId as string)]);
    return c.json({ data: s });
  })
  .post("/sales/:id/returns", async (c) => {
    const i = await body(c, ReturnInput), saleId = c.req.param("id"), db = c.env.DB, u = c.var.user;
    const s = await db.prepare("SELECT id, branch_id, customer_id FROM sales WHERE id=? AND business_id=? AND status='POSTED'").bind(saleId, u.businessId).first<Row>();
    if (!s || !u.branches.has(s.branch_id)) throw new ApiError(404, "NOT_FOUND", "Bill not found");
    need(c, "returns.approve", s.branch_id);
    if (new Set(i.items.map((x) => x.saleItemId)).size !== i.items.length) throw new ApiError(422, "VALIDATION", "Each line can be returned once per request");
    const r = await postOnce(c, "return.post", [saleId, i], async (id) => {
      const [lines, money] = await db.batch<Row>([
        db.prepare("SELECT i.*, COALESCE((SELECT SUM(quantity) FROM return_items r WHERE r.sale_item_id=i.id),0) AS prior, COALESCE((SELECT SUM(cost_reversal_minor) FROM return_items r WHERE r.sale_item_id=i.id),0) AS priorCost FROM sale_items i WHERE i.sale_id=?").bind(saleId),
        db.prepare("SELECT COALESCE((SELECT applied_minor FROM payments WHERE sale_id=?1 AND method='credit'),0) AS credit, COALESCE((SELECT SUM(f.amount_minor) FROM refunds f JOIN returns r ON r.id=f.return_id WHERE r.sale_id=?1 AND f.method='credit'),0) AS credited, COALESCE((SELECT balance_minor FROM customer_credit_balances WHERE customer_id=?2),0) AS balance").bind(saleId, s.customer_id ?? ""),
      ]);
      const byId = new Map(lines!.results.map((l) => [l.id, l]));
      const items = i.items.map((x) => {
        const l = byId.get(x.saleItemId);
        if (!l) throw new ApiError(422, "BAD_REFERENCE", "This line is not on the bill");
        if (l.prior + x.quantity > l.quantity) throw new ApiError(409, "RETURN_EXCEEDS_SALE", `Only ${l.quantity - l.prior} of ${l.name_en} can still be returned`);
        const back = x.restock && l.kind === "STOCK";
        return { id: uid(), mid: uid(), sid: l.id, pid: l.product_id, q: x.quantity, qb: x.quantity * l.unit_multiplier, prior: l.prior, refund: prorate(l.net_minor, l.quantity, l.prior, x.quantity), tax: prorate(l.tax_minor, l.quantity, l.prior, x.quantity), restock: +back, cost: back ? prorate(l.cogs_minor, l.quantity, l.prior, x.quantity) : 0 };
      });
      const total = items.reduce((n, x) => n + x.refund, 0), tax = items.reduce((n, x) => n + x.tax, 0), m = money!.results[0]!;
      // Unpaid credit on this bill is cancelled first; only the rest is handed back.
      const toCredit = Math.min(total, m.credit - m.credited, m.balance), out = total - toCredit;
      const session = out > 0 && i.refundMethod === "cash" ? await needSession(c, s.branch_id) : null;
      if (out > 0 && i.refundMethod !== "cash" && !i.reference) throw new ApiError(422, "VALIDATION", "Enter the refund reference number");
      const t = now(), day = businessDate(), j = JSON.stringify(items);
      const stmts = [
        bumpSeries(db, s.branch_id, "RET"),
        db.prepare(`INSERT INTO returns (id,business_id,sale_id,branch_id,return_no,reason,actor_id,total_minor,tax_minor,business_date,created_at) VALUES (?,?,?,?,${seriesSql("RET")},?,?,?,?,?,?)`).bind(id, u.businessId, saleId, s.branch_id, s.branch_id, i.reason, u.id, total, tax, day, t),
        db.prepare("INSERT INTO return_items (id,return_id,sale_item_id,quantity,prior_qty,refund_minor,tax_minor,restock,cost_reversal_minor) SELECT value->>'id',?,value->>'sid',value->>'q',value->>'prior',value->>'refund',value->>'tax',value->>'restock',value->>'cost' FROM json_each(?)").bind(id, j),
        db.prepare("INSERT INTO stock_movements (id,business_id,branch_id,product_id,signed_qty_base,signed_value_minor,kind,source_type,source_id,source_line_id,reason,actor_id,created_at) SELECT value->>'mid',?,?,value->>'pid',value->>'qb',value->>'cost','RETURN','RETURN',?,value->>'id',?,?,? FROM json_each(?) WHERE value->>'restock'=1").bind(u.businessId, s.branch_id, id, i.reason, u.id, t, j),
        audit(c, "return.post", "sale", saleId, { returnId: id, total, reason: i.reason }, s.branch_id),
      ];
      const refund = (method: string, amount: number) => db.prepare("INSERT INTO refunds (id,return_id,method,amount_minor,reference,cash_session_id) VALUES (?,?,?,?,?,?)").bind(uid(), id, method, amount, method === "credit" ? "" : i.reference, method === "cash" ? session : null);
      if (toCredit > 0) stmts.push(refund("credit", toCredit), db.prepare("INSERT INTO credit_transactions (id,business_id,customer_id,branch_id,sale_id,kind,signed_minor,source_id,actor_id,business_date,created_at) VALUES (?,?,?,?,?,'RETURN',?,?,?,?,?)").bind(uid(), u.businessId, s.customer_id, s.branch_id, saleId, -toCredit, id, u.id, day, t));
      if (out > 0) stmts.push(refund(i.refundMethod, out));
      if (session) stmts.push(db.prepare("INSERT INTO cash_movements (id,cash_session_id,kind,signed_minor,source_id,actor_id,reason,created_at) VALUES (?,?,'REFUND',?,?,?,?,?)").bind(uid(), session, -out, id, u.id, i.reason, t));
      return stmts;
    });
    return c.json({ data: { returnId: r.id, sale: await saleDetail(c, saleId) } }, 201);
  })

  .get("/held-bills", async (c) => {
    const b = c.req.query("branchId") ?? "", u = need(c, "sales.create", b);
    const { results } = await c.env.DB.prepare("SELECT h.id, h.label, h.customer_id AS customerId, cu.name AS customer, h.cart_json, us.display_name AS cashier, h.created_at AS createdAt FROM held_bills h JOIN users us ON us.id=h.user_id LEFT JOIN customers cu ON cu.id=h.customer_id WHERE h.business_id=? AND h.branch_id=? AND h.expires_at>? ORDER BY h.created_at DESC LIMIT 50").bind(u.businessId, b, now()).all<Row>();
    return c.json({ data: results.map(({ cart_json, ...r }) => ({ ...r, ...JSON.parse(cart_json) })) });
  })
  .post("/held-bills", async (c) => {
    const i = await body(c, HeldInput), u = need(c, "sales.create", i.branchId), id = uid();
    await run(c, [
      c.env.DB.prepare("DELETE FROM held_bills WHERE business_id=? AND expires_at<?").bind(u.businessId, now()),
      c.env.DB.prepare("INSERT INTO held_bills (id,business_id,branch_id,user_id,customer_id,label,cart_json,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(id, u.businessId, i.branchId, u.id, i.customerId, i.label, JSON.stringify({ cart: i.cart, billDiscountMinor: i.billDiscountMinor }), now(), new Date(Date.now() + 3 * 86400_000).toISOString()),
    ]);
    return c.json({ data: { id } }, 201);
  })
  .delete("/held-bills/:id", async (c) => {
    const id = c.req.param("id"), b = await c.env.DB.prepare("SELECT branch_id AS b FROM held_bills WHERE id=? AND business_id=?").bind(id, c.var.user.businessId).first<string>("b");
    if (b) { need(c, "sales.create", b); await run(c, [c.env.DB.prepare("DELETE FROM held_bills WHERE id=?").bind(id)]); }
    return c.json({ data: { id } });
  });
