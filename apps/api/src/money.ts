import { Hono } from "hono";
import { CashMoveInput, CloseSessionInput, CustomerInput, ExpenseInput, OpenSessionInput, ReasonInput, SettlementInput } from "@vj/contracts";
import { aging, businessDate, normalizePhone, openDebits } from "@vj/domain";
import { ApiError, audit, body, bumpSeries, can, canAny, IN, like, need, needAny, needBusiness, needSession, now, page, paged, postOnce, removeOrHide, run, scope, seriesSql, uid, type AppEnv, type Ctx, type Row } from "./lib";

const customer = async (c: Ctx, id: string) => {
  const r = await c.env.DB.prepare("SELECT c.id, c.name, c.phone_normalized AS phone, c.address, c.credit_limit_minor AS creditLimitMinor, c.active, COALESCE(b.balance_minor,0) AS balanceMinor FROM customers c LEFT JOIN customer_credit_balances b ON b.customer_id=c.id WHERE c.id=? AND c.business_id=?").bind(id, c.var.user.businessId).first<Row>();
  if (!r) throw new ApiError(404, "NOT_FOUND", "Customer not found");
  return r;
};
const canSeeCustomers = (c: Ctx) => { if (!canAny(c.var.user, "sales.create") && !canAny(c.var.user, "customers.manage")) throw new ApiError(403, "FORBIDDEN", "You do not have permission for this"); };

async function sessionView(c: Ctx, id: string) {
  const u = c.var.user;
  const s = await c.env.DB.prepare(`SELECT s.id, s.branch_id AS branchId, b.name AS branchName, s.cashier_id AS cashierId, u.display_name AS cashier, s.opened_at AS openedAt, s.opening_float_minor AS openingFloatMinor, s.closed_at AS closedAt, s.status, d.expected_minor AS expectedMinor, d.declared_minor AS declaredMinor, d.variance_minor AS varianceMinor, d.notes
    FROM cash_sessions s JOIN branches b ON b.id=s.branch_id JOIN users u ON u.id=s.cashier_id LEFT JOIN daily_closings d ON d.cash_session_id=s.id WHERE s.id=? AND s.business_id=?`).bind(id, u.businessId).first<Row>();
  if (!s || !(s.cashierId === u.id || can(u, "cash.close", s.branchId))) throw new ApiError(404, "NOT_FOUND", "Shift not found");
  const m = (await c.env.DB.prepare("SELECT kind, SUM(signed_minor) AS totalMinor, COUNT(*) AS count FROM cash_movements WHERE cash_session_id=? GROUP BY kind ORDER BY kind").bind(id).all<Row>()).results;
  // A cashier counts the drawer before seeing what the system expects.
  const see = s.status === "CLOSED" || can(u, "cash.close", s.branchId);
  return { ...s, expectedMinor: s.expectedMinor ?? (see ? s.openingFloatMinor + m.reduce((n, x) => n + x.totalMinor, 0) : null), movements: see ? m : m.filter((x) => x.kind === "CASH_IN" || x.kind === "CASH_OUT") };
}

export const money = new Hono<AppEnv>()
  .get("/customers", async (c) => {
    canSeeCustomers(c);
    // A cashier can find a customer but cannot page through everyone's phone numbers.
    const full = canAny(c.var.user, "credit.collect") || canAny(c.var.user, "sales.read"), typed = (c.req.query("q") ?? "").trim();
    if (!full && typed.length < 3) return c.json({ data: [], meta: { nextCursor: null, typeMore: true } });
    const { limit, cursor } = full ? page(c) : { limit: 10, cursor: "" }, q = typed, digits = normalizePhone(q), owing = c.req.query("owing") === "1";
    const { results } = await c.env.DB.prepare(`SELECT c.id, c.name, c.phone_normalized AS phone, c.address, c.credit_limit_minor AS creditLimitMinor, c.active, COALESCE(b.balance_minor,0) AS balanceMinor FROM customers c LEFT JOIN customer_credit_balances b ON b.customer_id=c.id
      WHERE c.business_id=? AND (?='' OR c.name LIKE ? ESCAPE '\\' OR (?<>'' AND c.phone_normalized LIKE ? ESCAPE '\\')) AND (NOT ? OR b.balance_minor>0) AND c.name||'|'||c.id > ? ORDER BY c.name||'|'||c.id LIMIT ?`).bind(c.var.user.businessId, q, like(q), digits, like(digits), +owing, cursor, limit + 1).all<Row>();
    const out = paged(results, limit, (r) => `${r.name}|${r.id}`);
    if (!full) out.meta.nextCursor = null;
    return c.json(out);
  })
  .post("/customers", async (c) => {
    const u = needAny(c, "customers.manage"), i = await body(c, CustomerInput), id = uid();
    if (i.creditLimitMinor) needAny(c, "credit.manage");
    await run(c, [c.env.DB.prepare("INSERT INTO customers (id,business_id,name,phone_normalized,address,credit_limit_minor,active,created_at) VALUES (?,?,?,?,?,?,?,?)").bind(id, u.businessId, i.name, normalizePhone(i.phone), i.address, i.creditLimitMinor ?? 0, +i.active, now()), audit(c, "customer.create", "customer", id, { creditLimitMinor: i.creditLimitMinor ?? 0 })]);
    return c.json({ data: await customer(c, id) }, 201);
  })
  .patch("/customers/:id", async (c) => {
    const u = needAny(c, "customers.manage"), i = await body(c, CustomerInput), id = c.req.param("id"), old = await customer(c, id), limit = i.creditLimitMinor ?? old.creditLimitMinor;
    if (limit !== old.creditLimitMinor) needAny(c, "credit.manage");
    await run(c, [c.env.DB.prepare("UPDATE customers SET name=?,phone_normalized=?,address=?,credit_limit_minor=?,active=? WHERE id=? AND business_id=?").bind(i.name, normalizePhone(i.phone), i.address, limit, +i.active, id, u.businessId), audit(c, "customer.update", "customer", id, { fromLimit: old.creditLimitMinor, toLimit: limit })]);
    return c.json({ data: await customer(c, id) });
  })
  .delete("/customers/:id", async (c) => {
    const u = needBusiness(c, "customers.manage"), db = c.env.DB, cu = await customer(c, c.req.param("id"));
    if (cu.balanceMinor > 0) throw new ApiError(409, "OWES_MONEY", "This customer still owes money, so the record must stay");
    return c.json({ data: { result: await removeOrHide(c, "customer", cu.id, [db.prepare("DELETE FROM customer_credit_balances WHERE customer_id=? AND NOT EXISTS (SELECT 1 FROM credit_transactions WHERE customer_id=?)").bind(cu.id, cu.id), db.prepare("DELETE FROM customers WHERE id=? AND business_id=?").bind(cu.id, u.businessId)], [db.prepare("UPDATE customers SET active=0 WHERE id=? AND business_id=?").bind(cu.id, u.businessId)]) } });
  })
  .get("/customers/:id", async (c) => { canSeeCustomers(c); return c.json({ data: await customer(c, c.req.param("id")) }); })
  .get("/customers/:id/statement", async (c) => {
    needAny(c, "credit.collect");
    const cu = await customer(c, c.req.param("id"));
    const { results } = await c.env.DB.prepare(`SELECT t.id, t.kind, t.signed_minor AS signedMinor, t.due_date AS dueDate, t.business_date AS date, t.created_at AS createdAt, t.sale_id AS saleId, b.code AS branchCode, COALESCE(st.receipt_no, r.return_no, s.invoice_no) AS docNo, st.method
      FROM credit_transactions t JOIN branches b ON b.id=t.branch_id LEFT JOIN sales s ON s.id=t.sale_id LEFT JOIN credit_settlements st ON t.kind='SETTLEMENT' AND st.id=t.source_id LEFT JOIN returns r ON t.kind='RETURN' AND r.id=t.source_id
      WHERE t.business_id=? AND t.customer_id=? ORDER BY t.created_at, t.id`).bind(c.var.user.businessId, cu.id).all<Row>();
    let run = 0;
    const rows = results.map((r) => ({ ...r, balanceMinor: (run += r.signedMinor) })) as Row[];
    return c.json({ data: { customer: cu, aging: aging(rows as any, businessDate()), open: openDebits(rows as any), rows } });
  })
  .post("/customers/:id/settlements", async (c) => {
    const i = await body(c, SettlementInput), u = need(c, "credit.collect", i.branchId), db = c.env.DB, cu = await customer(c, c.req.param("id"));
    const r = await postOnce(c, "credit.settle", [cu.id, i], async (id) => {
      if (i.method !== "cash" && !i.reference) throw new ApiError(422, "VALIDATION", "Enter the slip or reference number", { fieldErrors: { reference: "Needed" } });
      const session = i.method === "cash" ? await needSession(c, i.branchId) : null, t = now(), day = businessDate();
      const stmts = [
        bumpSeries(db, i.branchId, "SET"),
        db.prepare(`INSERT INTO credit_settlements (id,business_id,customer_id,branch_id,receipt_no,amount_minor,method,reference,cash_session_id,actor_id,business_date,created_at) VALUES (?,?,?,?,${seriesSql("SET")},?,?,?,?,?,?,?)`).bind(id, u.businessId, cu.id, i.branchId, i.branchId, i.amountMinor, i.method, i.reference, session, u.id, day, t),
        db.prepare("INSERT INTO credit_transactions (id,business_id,customer_id,branch_id,kind,signed_minor,source_id,actor_id,business_date,created_at) VALUES (?,?,?,?,'SETTLEMENT',?,?,?,?,?)").bind(uid(), u.businessId, cu.id, i.branchId, -i.amountMinor, id, u.id, day, t),
        audit(c, "credit.settle", "customer", cu.id, { amountMinor: i.amountMinor, method: i.method }, i.branchId),
      ];
      if (session) stmts.push(db.prepare("INSERT INTO cash_movements (id,cash_session_id,kind,signed_minor,source_id,actor_id,created_at) VALUES (?,?,'SETTLEMENT',?,?,?,?)").bind(uid(), session, i.amountMinor, id, u.id, t));
      return stmts;
    });
    const st = await db.prepare("SELECT s.id, s.receipt_no AS receiptNo, s.amount_minor AS amountMinor, s.method, s.reference, s.created_at AS createdAt, b.name AS branchName, b.phone AS branchPhone, b.address AS branchAddress FROM credit_settlements s JOIN branches b ON b.id=s.branch_id WHERE s.id=?").bind(r.id).first<Row>();
    return c.json({ data: { ...st, customer: await customer(c, cu.id) } }, 201);
  })
  .get("/credit", async (c) => {
    needAny(c, "credit.collect");
    const { results } = await c.env.DB.prepare("SELECT t.customer_id AS id, c.name, c.phone_normalized AS phone, c.credit_limit_minor AS creditLimitMinor, t.signed_minor AS signedMinor, t.business_date AS date, t.due_date AS dueDate FROM credit_transactions t JOIN customers c ON c.id=t.customer_id JOIN customer_credit_balances b ON b.customer_id=c.id AND b.balance_minor>0 WHERE t.business_id=? ORDER BY c.name, t.created_at").bind(c.var.user.businessId).all<Row>();
    const by = new Map<string, Row[]>();
    for (const r of results) by.set(r.id, [...(by.get(r.id) ?? []), r]);
    return c.json({ data: [...by.values()].map((rows) => ({ id: rows[0]!.id, name: rows[0]!.name, phone: rows[0]!.phone, creditLimitMinor: rows[0]!.creditLimitMinor, ...aging(rows as any, businessDate()) })) });
  })

  .get("/expenses", async (c) => {
    const s = scope(c, "expenses.manage"), { limit, cursor } = page(c), cat = c.req.query("category") ?? "";
    const { results } = await c.env.DB.prepare(`SELECT e.id, e.branch_id AS branchId, b.name AS branchName, e.category, e.amount_minor AS amountMinor, e.expense_date AS expenseDate, e.from_drawer AS fromDrawer, e.note, e.reverses_id AS reversesId, EXISTS (SELECT 1 FROM expenses x WHERE x.reverses_id=e.id) AS reversed, u.display_name AS actor, e.created_at AS createdAt
      FROM expenses e JOIN branches b ON b.id=e.branch_id JOIN users u ON u.id=e.actor_id WHERE e.business_id=? AND e.branch_id ${IN} AND (?='' OR e.category=?) AND (?='' OR e.created_at||e.id<?) ORDER BY e.created_at||e.id DESC LIMIT ?`).bind(c.var.user.businessId, s.json, cat, cat, cursor, cursor, limit + 1).all<Row>();
    return c.json(paged(results, limit, (r) => r.createdAt + r.id));
  })
  .post("/expenses", async (c) => {
    const i = await body(c, ExpenseInput), u = need(c, "expenses.manage", i.branchId), db = c.env.DB;
    const r = await postOnce(c, "expense.post", i, async (id) => {
      const session = i.fromDrawer ? await needSession(c, i.branchId) : null, t = now();
      return [
        db.prepare("INSERT INTO expenses (id,business_id,branch_id,category,amount_minor,expense_date,from_drawer,cash_session_id,note,actor_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(id, u.businessId, i.branchId, i.category, i.amountMinor, i.expenseDate, +i.fromDrawer, session, i.note, u.id, t),
        ...(session ? [db.prepare("INSERT INTO cash_movements (id,cash_session_id,kind,signed_minor,source_id,actor_id,reason,created_at) VALUES (?,?,'EXPENSE',?,?,?,?,?)").bind(uid(), session, -i.amountMinor, id, u.id, i.category, t)] : []),
        audit(c, "expense.create", "expense", id, { category: i.category, amountMinor: i.amountMinor }, i.branchId),
      ];
    });
    return c.json({ data: r }, 201);
  })
  .post("/expenses/:id/reverse", async (c) => {
    const { reason } = await body(c, ReasonInput), db = c.env.DB, e = await db.prepare("SELECT * FROM expenses WHERE id=? AND business_id=?").bind(c.req.param("id"), c.var.user.businessId).first<Row>();
    if (!e || e.reverses_id) throw new ApiError(404, "NOT_FOUND", "Expense not found");
    const u = need(c, "expenses.manage", e.branch_id);
    const r = await postOnce(c, "expense.reverse", [e.id, reason], async (id) => {
      const session = e.from_drawer ? await needSession(c, e.branch_id) : null, t = now();
      return [
        db.prepare("INSERT INTO expenses (id,business_id,branch_id,category,amount_minor,expense_date,from_drawer,cash_session_id,note,reverses_id,actor_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").bind(id, u.businessId, e.branch_id, e.category, -e.amount_minor, businessDate(), e.from_drawer, session, reason, e.id, u.id, t),
        ...(session ? [db.prepare("INSERT INTO cash_movements (id,cash_session_id,kind,signed_minor,source_id,actor_id,reason,created_at) VALUES (?,?,'EXPENSE_REVERSAL',?,?,?,?,?)").bind(uid(), session, e.amount_minor, id, u.id, reason, t)] : []),
        audit(c, "expense.reverse", "expense", e.id, { reason }, e.branch_id),
      ];
    });
    return c.json({ data: r }, 201);
  })

  .get("/cash-sessions", async (c) => {
    const u = c.var.user, { limit, cursor } = page(c), all = JSON.stringify([...u.branches.values()].filter((b) => b.perms.has("cash.close")).map((b) => b.id));
    const { results } = await c.env.DB.prepare(`SELECT s.id, s.branch_id AS branchId, b.name AS branchName, us.display_name AS cashier, s.opened_at AS openedAt, s.closed_at AS closedAt, s.status, d.expected_minor AS expectedMinor, d.declared_minor AS declaredMinor, d.variance_minor AS varianceMinor FROM cash_sessions s JOIN branches b ON b.id=s.branch_id JOIN users us ON us.id=s.cashier_id LEFT JOIN daily_closings d ON d.cash_session_id=s.id
      WHERE s.business_id=? AND (s.cashier_id=? OR s.branch_id ${IN}) AND (?='' OR s.opened_at||s.id<?) ORDER BY s.opened_at||s.id DESC LIMIT ?`).bind(u.businessId, u.id, all, cursor, cursor, limit + 1).all<Row>();
    return c.json(paged(results, limit, (r) => r.openedAt + r.id));
  })
  .get("/cash-sessions/current", async (c) => {
    const b = c.req.query("branchId") ?? "";
    need(c, "sales.create", b);
    const id = await c.env.DB.prepare("SELECT id FROM cash_sessions WHERE branch_id=? AND cashier_id=? AND status='OPEN'").bind(b, c.var.user.id).first<string>("id");
    return c.json({ data: id ? await sessionView(c, id) : null });
  })
  .get("/cash-sessions/:id", async (c) => c.json({ data: await sessionView(c, c.req.param("id")) }))
  .post("/cash-sessions/open", async (c) => {
    const i = await body(c, OpenSessionInput), u = need(c, "sales.create", i.branchId);
    const r = await postOnce(c, "cash.open", i, async (id) => [
      c.env.DB.prepare("INSERT INTO cash_sessions (id,business_id,branch_id,cashier_id,opened_at,opening_float_minor,status) VALUES (?,?,?,?,?,?,'OPEN')").bind(id, u.businessId, i.branchId, u.id, now(), i.openingFloatMinor),
      audit(c, "cash.open", "cash_session", id, i, i.branchId),
    ]);
    return c.json({ data: await sessionView(c, r.id) }, 201);
  })
  .post("/cash-sessions/:id/movements", async (c) => {
    const i = await body(c, CashMoveInput), s = await sessionView(c, c.req.param("id")) as Row, u = c.var.user;
    await postOnce(c, "cash.move", [s.id, i], async (id) => [
      c.env.DB.prepare("INSERT INTO cash_movements (id,cash_session_id,kind,signed_minor,source_id,actor_id,reason,created_at) VALUES (?,?,?,?,?,?,?,?)").bind(uid(), s.id, i.kind, i.kind === "CASH_IN" ? i.amountMinor : -i.amountMinor, id, u.id, i.reason, now()),
      audit(c, "cash.move", "cash_session", s.id, i, s.branchId),
    ]);
    return c.json({ data: await sessionView(c, s.id) }, 201);
  })
  .post("/cash-sessions/:id/close", async (c) => {
    const i = await body(c, CloseSessionInput), s = await sessionView(c, c.req.param("id")) as Row, db = c.env.DB, t = now();
    await postOnce(c, "cash.close", [s.id, i], async () => {
      if (s.status === "CLOSED") throw new ApiError(409, "SHIFT_CLOSED", "This shift is already closed");
      return [
        // Expected cash is summed inside the transaction, so a sale finishing at the same moment is never missed.
        db.prepare("INSERT INTO daily_closings (cash_session_id,expected_minor,declared_minor,variance_minor,notes,closed_by,closed_at) SELECT ?1, e, ?2, ?2-e, ?3, ?4, ?5 FROM (SELECT s.opening_float_minor + COALESCE((SELECT SUM(signed_minor) FROM cash_movements WHERE cash_session_id=s.id),0) AS e FROM cash_sessions s WHERE s.id=?1)").bind(s.id, i.declaredMinor, i.notes, c.var.user.id, t),
        db.prepare("UPDATE cash_sessions SET status='CLOSED', closed_at=? WHERE id=?").bind(t, s.id),
        audit(c, "cash.close", "cash_session", s.id, i, s.branchId),
      ];
    });
    return c.json({ data: await sessionView(c, s.id) });
  });
