import { Hono } from "hono";
import { REPORTS, type ReportData, type ReportType } from "@vj/contracts";
import { addDays, aging, businessDate, csvCell, toCsv } from "@vj/domain";
import { ApiError, audit, can, IN, needAny, now, range, run, scope, type AppEnv, type Ctx, type Row } from "./lib";

type Col = ReportData["columns"][number];
const T = (key: string, label: string): Col => ({ key, label, kind: "text" }), M = (key: string, label: string): Col => ({ key, label, kind: "money" }), N = (key: string, label: string): Col => ({ key, label, kind: "int" });
const SUMS = "SUM(net_minor) AS net, SUM(tax_minor) AS tax, SUM(discount_minor) AS discount, SUM(CASE WHEN doc='RETURN' THEN -net_minor ELSE 0 END) AS returned";
const COGS = "SUM(COALESCE(cogs_minor,0)) AS cogs, SUM(CASE WHEN cogs_minor IS NOT NULL THEN net_minor ELSE 0 END) - SUM(COALESCE(cogs_minor,0)) AS gross, SUM(CASE WHEN cogs_minor IS NULL THEN net_minor ELSE 0 END) AS uncosted";
const PROFIT_COLS = [M("cogs", "Cost of goods"), M("gross", "Gross profit"), M("uncosted", "Sales without a cost")];
const WHERE = `FROM sales_ledger l WHERE l.business_id=? AND l.branch_id ${IN} AND l.business_date BETWEEN ? AND ?`;
const NOTE_PROFIT = "Gross profit counts only sales with a known cost. Sales without a cost are shown separately.";
const NOTE_NET = "Net sales exclude tax and are after discounts and returns. Returns count on the day they were made.";

async function build(c: Ctx, type: ReportType): Promise<ReportData> {
  const s = scope(c, "reports.read"), db = c.env.DB, biz = c.var.user.businessId, today = businessDate(), { from, to } = range(c, today);
  // Cost and profit appear only when the user may see them in every branch of the report.
  const profit = s.ids.every((b) => can(c.var.user, "profit.read", b)), cost = s.ids.every((b) => can(c.var.user, "cost.read", b));
  const P = profit ? `, ${COGS}` : "", PC = profit ? PROFIT_COLS : [], all = async (sql: string, ...b: unknown[]) => (await db.prepare(sql).bind(...b).all<Row>()).results;
  const out = (columns: Col[], rows: Row[], notes: string[] = []): ReportData => ({ type, columns, rows, notes, generatedAt: now(), totals: Object.fromEntries(columns.filter((k) => k.kind !== "text").map((k) => [k.key, rows.reduce((n, r) => n + (r[k.key] ?? 0), 0)])) });
  const SC = [M("net", "Net sales"), M("discount", "Discounts"), M("returned", "Returns"), M("tax", "Tax"), ...PC], n = [NOTE_NET, ...(profit ? [NOTE_PROFIT] : [])];
  switch (type) {
    case "sales-daily": return out([T("day", "Date"), N("bills", "Bills"), ...SC], await all(`SELECT business_date AS day, COUNT(DISTINCT CASE WHEN doc='SALE' THEN doc_id END) AS bills, ${SUMS}${P} ${WHERE} GROUP BY day ORDER BY day`, biz, s.json, from, to), n);
    case "sales-monthly": return out([T("month", "Month"), N("bills", "Bills"), ...SC], await all(`SELECT substr(business_date,1,7) AS month, COUNT(DISTINCT CASE WHEN doc='SALE' THEN doc_id END) AS bills, ${SUMS}${P} ${WHERE} GROUP BY month ORDER BY month`, biz, s.json, from, to), n);
    case "products": return out([T("sku", "SKU"), T("name", "Product"), N("qty", "Quantity"), ...SC], await all(`SELECT sku, name_en AS name, SUM(qty) AS qty, ${SUMS}${P} ${WHERE} GROUP BY product_id ORDER BY net DESC LIMIT 1000`, biz, s.json, from, to), n);
    case "categories": return out([T("category", "Category"), N("qty", "Quantity"), ...SC], await all(`SELECT COALESCE(cat.name,'—') AS category, SUM(qty) AS qty, ${SUMS}${P} ${WHERE.replace("sales_ledger l", "sales_ledger l JOIN products p ON p.id=l.product_id LEFT JOIN categories cat ON cat.id=p.category_id")} GROUP BY p.category_id ORDER BY net DESC`, biz, s.json, from, to), n);
    case "branches": return out([T("branch", "Branch"), N("bills", "Bills"), ...SC], await all(`SELECT b.name AS branch, COUNT(DISTINCT CASE WHEN doc='SALE' THEN doc_id END) AS bills, ${SUMS}${P} ${WHERE.replace("sales_ledger l", "sales_ledger l JOIN branches b ON b.id=l.branch_id")} GROUP BY l.branch_id ORDER BY net DESC`, biz, s.json, from, to), n);
    case "staff": return out([T("cashier", "Cashier"), N("bills", "Bills"), ...SC], await all(`SELECT u.display_name AS cashier, COUNT(DISTINCT CASE WHEN doc='SALE' THEN doc_id END) AS bills, ${SUMS}${P} ${WHERE.replace("sales_ledger l", "sales_ledger l JOIN users u ON u.id=l.cashier_id")} GROUP BY l.cashier_id ORDER BY net DESC`, biz, s.json, from, to), n);
    case "payments": return out([T("method", "Method"), N("bills", "Payments"), M("sales", "Sales"), M("settled", "Credit collected"), M("refunded", "Refunds"), M("net", "Net")], await all(`WITH x AS (
      SELECT p.method, 1 AS n, p.applied_minor AS a, 0 AS st, 0 AS rf FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.business_id=?1 AND s.status='POSTED' AND s.branch_id IN (SELECT value FROM json_each(?2)) AND s.business_date BETWEEN ?3 AND ?4
      UNION ALL SELECT method, 1, 0, amount_minor, 0 FROM credit_settlements WHERE business_id=?1 AND branch_id IN (SELECT value FROM json_each(?2)) AND business_date BETWEEN ?3 AND ?4
      UNION ALL SELECT f.method, 1, 0, 0, f.amount_minor FROM refunds f JOIN returns r ON r.id=f.return_id WHERE r.business_id=?1 AND r.branch_id IN (SELECT value FROM json_each(?2)) AND r.business_date BETWEEN ?3 AND ?4)
      SELECT method, SUM(n) AS bills, SUM(a) AS sales, SUM(st) AS settled, SUM(rf) AS refunded, SUM(a)+SUM(st)-SUM(rf) AS net FROM x GROUP BY method ORDER BY method`, biz, s.json, from, to), ["Amounts include tax. The credit row is money owed, not money received."]);
    case "credit": {
      needAny(c, "credit.collect");
      const rows = await all("SELECT t.customer_id AS id, c.name, c.phone_normalized AS phone, t.signed_minor AS signedMinor, t.business_date AS date, t.due_date AS dueDate FROM credit_transactions t JOIN customers c ON c.id=t.customer_id WHERE t.business_id=? ORDER BY c.name, t.created_at", biz), by = new Map<string, Row[]>();
      for (const r of rows) { const l = by.get(r.id); if (l) l.push(r); else by.set(r.id, [r]); }
      return out([T("name", "Customer"), T("phone", "Phone"), M("current", "0-30 days"), M("d30", "31-60 days"), M("d60", "61-90 days"), M("d90", "Over 90 days"), M("total", "Total owed")], [...by.values()].map((l) => ({ name: l[0]!.name, phone: l[0]!.phone, ...aging(l as any, today) })).filter((r) => r.total > 0), ["Balances today, for all branches. Payments clear the oldest debt first."]);
    }
    case "stock": return out([T("branch", "Branch"), T("sku", "SKU"), T("name", "Product"), N("qty", "In stock"), ...(cost ? [M("value", "Stock value")] : []), M("retail", "Selling value")], await all(`SELECT b.code AS branch, p.sku, p.name_en AS name, s.qty_base AS qty${cost ? ", s.inventory_value_minor AS value" : ""}, s.qty_base*COALESCE(bp.price_minor,p.selling_minor) AS retail FROM branch_stock s JOIN products p ON p.id=s.product_id JOIN branches b ON b.id=s.branch_id LEFT JOIN branch_prices bp ON bp.product_id=p.id AND bp.branch_id=s.branch_id WHERE s.business_id=? AND s.branch_id ${IN} AND s.qty_base>0 ORDER BY b.code, p.name_en LIMIT 20000`, biz, s.json), ["Stock right now, at moving average cost."]);
    case "low-stock": return out([T("branch", "Branch"), T("sku", "SKU"), T("name", "Product"), N("qty", "In stock"), N("min", "Reorder level")], await all(`SELECT b.code AS branch, p.sku, p.name_en AS name, COALESCE(s.qty_base,0) AS qty, p.min_qty AS min FROM products p JOIN branches b ON b.business_id=p.business_id AND b.active=1 LEFT JOIN branch_stock s ON s.product_id=p.id AND s.branch_id=b.id WHERE p.business_id=? AND b.id ${IN} AND p.active=1 AND p.kind='STOCK' AND COALESCE(s.qty_base,0)<=p.min_qty ORDER BY b.code, qty, p.name_en LIMIT 5000`, biz, s.json), ["Stock right now."]);
    case "expenses": return out([T("branch", "Branch"), T("category", "Category"), N("entries", "Entries"), M("amount", "Amount")], await all(`SELECT b.name AS branch, e.category, COUNT(*) AS entries, SUM(e.amount_minor) AS amount FROM expenses e JOIN branches b ON b.id=e.branch_id WHERE e.business_id=? AND e.branch_id ${IN} AND e.expense_date BETWEEN ? AND ? GROUP BY e.branch_id, e.category ORDER BY b.name, amount DESC`, biz, s.json, from, to), ["Reversed expenses are subtracted on the day of the reversal."]);
    case "closings": return out([T("closed", "Closed (UTC)"), T("branch", "Branch"), T("cashier", "Cashier"), M("expected", "Expected"), M("declared", "Counted"), M("variance", "Difference"), T("notes", "Notes")], await all(`SELECT substr(d.closed_at,1,16) AS closed, b.name AS branch, u.display_name AS cashier, d.expected_minor AS expected, d.declared_minor AS declared, d.variance_minor AS variance, d.notes FROM daily_closings d JOIN cash_sessions s ON s.id=d.cash_session_id JOIN branches b ON b.id=s.branch_id JOIN users u ON u.id=s.cashier_id WHERE s.business_id=? AND s.branch_id ${IN} AND date(d.closed_at,'+330 minutes') BETWEEN ? AND ? ORDER BY d.closed_at DESC`, biz, s.json, from, to));
    case "profit": {
      if (!profit) throw new ApiError(403, "FORBIDDEN", "You do not have permission for this");
      const rows = await all(`SELECT b.name AS branch, COALESCE(l.net,0) AS net, COALESCE(l.cogs,0) AS cogs, COALESCE(l.gross,0) AS gross, COALESCE(l.uncosted,0) AS uncosted, COALESCE((SELECT SUM(amount_minor) FROM expenses e WHERE e.branch_id=b.id AND e.expense_date BETWEEN ?3 AND ?4),0) AS expenses
        FROM branches b LEFT JOIN (SELECT branch_id, SUM(net_minor) AS net, ${COGS} FROM sales_ledger WHERE business_id=?1 AND business_date BETWEEN ?3 AND ?4 GROUP BY branch_id) l ON l.branch_id=b.id WHERE b.business_id=?1 AND b.id IN (SELECT value FROM json_each(?2)) ORDER BY b.code`, biz, s.json, from, to);
      return out([T("branch", "Branch"), M("net", "Net sales"), M("cogs", "Cost of goods"), M("gross", "Gross profit"), M("uncosted", "Sales without a cost"), M("expenses", "Expenses"), M("operating", "Operating profit")], rows.map((r) => ({ ...r, operating: r.gross - r.expenses })), [NOTE_PROFIT, "Operating profit is gross profit minus recorded expenses. It is not a tax or accounting statement."]);
    }
  }
}
const typeOf = (c: Ctx) => { const t = c.req.param("type") as ReportType; if (!REPORTS.includes(t)) throw new ApiError(404, "NOT_FOUND", "Unknown report"); return t; };

export const reports = new Hono<AppEnv>()
  .get("/reports/:type", async (c) => c.json({ data: await build(c, typeOf(c)) }))
  .get("/reports/:type/export", async (c) => {
    const t = typeOf(c), r = await build(c, t), { from, to } = range(c, businessDate()), b = c.req.query("branchId");
    const fmt = (k: Col, v: unknown) => (k.kind === "money" && typeof v === "number" ? (v / 100).toFixed(2) : v), branch = b ? c.var.user.branches.get(b)!.name : "All permitted branches";
    await run(c, [audit(c, "report.export", "report", t, { from, to, branch })]);
    return c.body(toCsv([["Report", t], ["From", from], ["To", to], ["Branch", branch], ["Generated (UTC)", r.generatedAt], ...r.notes.map((x) => ["Note", x]), [], r.columns.map((k) => k.label), ...r.rows.map((x) => r.columns.map((k) => fmt(k, x[k.key]))), r.columns.map((k, i) => (i === 0 ? "TOTAL" : k.kind === "text" ? "" : fmt(k, r.totals[k.key])))]), 200,
      { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${csvCell(t)}-${from}-${to}.csv"` });
  })
  .get("/dashboard", async (c) => {
    const s = scope(c, "reports.read"), db = c.env.DB, biz = c.var.user.businessId, today = businessDate(), { from, to } = range(c, today);
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1, pTo = addDays(from, -1), pFrom = addDays(pTo, 1 - days), profit = s.ids.every((b) => can(c.var.user, "profit.read", b));
    const K = `SELECT COALESCE(SUM(net_minor),0) AS net, COUNT(DISTINCT CASE WHEN doc='SALE' THEN doc_id END) AS bills${profit ? `, ${COGS}` : ""} ${WHERE}`, tFrom = days < 7 ? addDays(to, -6) : from;
    const [cur, prev, trend, br, best, low, lowN, credit, pay, close, exp, recent] = await db.batch<Row>([
      db.prepare(K).bind(biz, s.json, from, to), db.prepare(K).bind(biz, s.json, pFrom, pTo),
      db.prepare(`SELECT business_date AS day, SUM(net_minor) AS net ${WHERE} GROUP BY day`).bind(biz, s.json, tFrom, to),
      db.prepare(`SELECT b.id, b.name, COALESCE((SELECT SUM(net_minor) FROM sales_ledger l WHERE l.business_id=?1 AND l.branch_id=b.id AND l.business_date BETWEEN ?3 AND ?4),0) AS net FROM branches b WHERE b.business_id=?1 AND b.id IN (SELECT value FROM json_each(?2)) ORDER BY net DESC`).bind(biz, s.json, from, to),
      db.prepare(`SELECT product_id AS id, name_en AS name, SUM(qty) AS qty, SUM(net_minor) AS net ${WHERE} GROUP BY product_id HAVING net>0 ORDER BY net DESC LIMIT 5`).bind(biz, s.json, from, to),
      db.prepare(`SELECT p.id, p.name_en AS name, b.code AS branch, COALESCE(st.qty_base,0) AS qty, p.min_qty AS min FROM products p JOIN branches b ON b.business_id=p.business_id AND b.active=1 LEFT JOIN branch_stock st ON st.product_id=p.id AND st.branch_id=b.id WHERE p.business_id=? AND b.id ${IN} AND p.active=1 AND p.kind='STOCK' AND COALESCE(st.qty_base,0)<=p.min_qty ORDER BY qty, p.name_en LIMIT 6`).bind(biz, s.json),
      db.prepare(`SELECT COUNT(*) AS n FROM products p JOIN branches b ON b.business_id=p.business_id AND b.active=1 LEFT JOIN branch_stock st ON st.product_id=p.id AND st.branch_id=b.id WHERE p.business_id=? AND b.id ${IN} AND p.active=1 AND p.kind='STOCK' AND COALESCE(st.qty_base,0)<=p.min_qty`).bind(biz, s.json),
      db.prepare("SELECT COALESCE(SUM(balance_minor),0) AS owed, COUNT(*) AS customers FROM customer_credit_balances WHERE business_id=? AND balance_minor>0").bind(biz),
      db.prepare(`SELECT COALESCE(SUM(CASE WHEN p.method='credit' THEN p.applied_minor END),0) AS credit, COALESCE(SUM(CASE WHEN p.method='cash' THEN p.applied_minor END),0) AS cash, COALESCE(SUM(CASE WHEN p.method IN ('card','bank') THEN p.applied_minor END),0) AS other FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.business_id=? AND s.status='POSTED' AND s.branch_id ${IN} AND s.business_date BETWEEN ? AND ?`).bind(biz, s.json, from, to),
      db.prepare(`SELECT s.id, u.display_name AS cashier, b.name AS branch, d.variance_minor AS variance, d.closed_at AS closedAt FROM daily_closings d JOIN cash_sessions s ON s.id=d.cash_session_id JOIN users u ON u.id=s.cashier_id JOIN branches b ON b.id=s.branch_id WHERE s.business_id=? AND s.branch_id ${IN} AND d.variance_minor<>0 ORDER BY d.closed_at DESC LIMIT 5`).bind(biz, s.json),
      db.prepare(`SELECT COALESCE(SUM(amount_minor),0) AS total, COUNT(*) AS n FROM expenses WHERE business_id=? AND branch_id ${IN} AND expense_date BETWEEN ? AND ?`).bind(biz, s.json, from, to),
      db.prepare(`SELECT s.id, s.invoice_no AS invoiceNo, s.total_minor AS totalMinor, s.committed_at AS committedAt, u.display_name AS cashier FROM sales s JOIN users u ON u.id=s.cashier_id WHERE s.business_id=? AND s.status='POSTED' AND s.branch_id ${IN} ORDER BY s.committed_at DESC LIMIT 6`).bind(biz, s.json),
    ]);
    const byDay = new Map(trend!.results.map((r) => [r.day, r.net])), series: Row[] = [];
    for (let d = tFrom; d <= to; d = addDays(d, 1)) series.push({ day: d, net: byDay.get(d) ?? 0 });
    return c.json({ data: { from, to, previous: { from: pFrom, to: pTo }, asOf: now(), canSeeProfit: profit, current: cur!.results[0], prior: prev!.results[0], trend: series, branches: br!.results, best: best!.results, lowStock: low!.results, lowStockCount: lowN!.results[0]!.n, credit: credit!.results[0], payments: pay!.results[0], closings: close!.results, expenses: exp!.results[0]!.n ? exp!.results[0]!.total : null, recent: recent!.results } });
  });
