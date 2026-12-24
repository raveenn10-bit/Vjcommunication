-- One row per sold or returned line, so every report reads the same numbers. net_minor excludes tax; returns are negative on the day of the return.
-- A return that is not put back in stock reverses no cost, so the loss stays in profit.
CREATE VIEW sales_ledger AS
SELECT s.business_id, s.branch_id, s.business_date, s.cashier_id, 'SALE' AS doc, s.id AS doc_id, i.product_id, i.sku, i.name_en, i.kind, i.qty_base AS qty,
  i.net_minor - i.tax_minor AS net_minor, i.tax_minor, i.discount_minor, i.cogs_minor
FROM sales s JOIN sale_items i ON i.sale_id = s.id WHERE s.status = 'POSTED'
UNION ALL
SELECT r.business_id, r.branch_id, r.business_date, s.cashier_id, 'RETURN', r.id, i.product_id, i.sku, i.name_en, i.kind, -ri.quantity * i.unit_multiplier,
  -(ri.refund_minor - ri.tax_minor), -ri.tax_minor, 0, CASE WHEN i.cogs_minor IS NULL THEN NULL ELSE -ri.cost_reversal_minor END
FROM returns r JOIN return_items ri ON ri.return_id = r.id JOIN sale_items i ON i.id = ri.sale_item_id JOIN sales s ON s.id = r.sale_id;
