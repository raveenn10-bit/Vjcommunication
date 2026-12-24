-- A failed check raises ABORT, which rolls back the whole D1 batch: a bill is posted completely or not at all.

CREATE TRIGGER stock_move_apply AFTER INSERT ON stock_movements BEGIN
  SELECT RAISE(ABORT, 'NOT_A_STOCK_ITEM') WHERE NOT EXISTS (SELECT 1 FROM products WHERE id = NEW.product_id AND kind = 'STOCK');
  SELECT RAISE(ABORT, 'VALUE_RULE') WHERE (NEW.signed_qty_base > 0 AND (NEW.signed_value_minor IS NULL OR NEW.signed_value_minor < 0)) OR (NEW.signed_qty_base < 0 AND NEW.signed_value_minor IS NOT NULL);
  SELECT RAISE(ABORT, 'INSUFFICIENT_STOCK') WHERE COALESCE((SELECT qty_base FROM branch_stock WHERE branch_id = NEW.branch_id AND product_id = NEW.product_id), 0) + NEW.signed_qty_base < 0;
  INSERT INTO branch_stock (business_id, branch_id, product_id) SELECT NEW.business_id, NEW.branch_id, NEW.product_id
    WHERE NOT EXISTS (SELECT 1 FROM branch_stock WHERE branch_id = NEW.branch_id AND product_id = NEW.product_id);
  UPDATE stock_movements SET signed_value_minor = -(SELECT CASE WHEN qty_base = -NEW.signed_qty_base THEN inventory_value_minor
      ELSE (inventory_value_minor * -NEW.signed_qty_base + qty_base / 2) / qty_base END FROM branch_stock WHERE branch_id = NEW.branch_id AND product_id = NEW.product_id)
    WHERE id = NEW.id AND NEW.signed_qty_base < 0;
  UPDATE branch_stock SET qty_base = qty_base + NEW.signed_qty_base, inventory_value_minor = inventory_value_minor + (SELECT signed_value_minor FROM stock_movements WHERE id = NEW.id), version = version + 1
    WHERE branch_id = NEW.branch_id AND product_id = NEW.product_id;
  UPDATE sale_items SET cogs_minor = -(SELECT signed_value_minor FROM stock_movements WHERE id = NEW.id) WHERE NEW.source_type = 'SALE' AND id = NEW.source_line_id;
  END;
CREATE TRIGGER stock_move_no_update BEFORE UPDATE ON stock_movements WHEN OLD.signed_value_minor IS NOT NULL BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD'); END;
CREATE TRIGGER stock_move_no_delete BEFORE DELETE ON stock_movements BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD'); END;

CREATE TRIGGER sale_insert_guard BEFORE INSERT ON sales BEGIN
  SELECT RAISE(ABORT, 'BRANCH_INACTIVE') WHERE NOT EXISTS (SELECT 1 FROM branches WHERE id = NEW.branch_id AND active = 1);
  SELECT RAISE(ABORT, 'PRICE_CHANGED') WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE id = NEW.business_id AND version = NEW.business_version);
  SELECT RAISE(ABORT, 'BAD_STATUS') WHERE NEW.status <> 'POSTING';
  END;
CREATE TRIGGER sale_item_guard BEFORE INSERT ON sale_items BEGIN
  SELECT RAISE(ABORT, 'IMMUTABLE_RECORD') WHERE NOT EXISTS (SELECT 1 FROM sales WHERE id = NEW.sale_id AND business_id = NEW.business_id AND status = 'POSTING');
  SELECT RAISE(ABORT, 'PRICE_CHANGED') WHERE NOT EXISTS (SELECT 1 FROM products WHERE id = NEW.product_id AND version = NEW.product_version AND active = 1);
  SELECT RAISE(ABORT, 'PRICE_CHANGED') WHERE COALESCE((SELECT version FROM branch_prices WHERE product_id = NEW.product_id AND branch_id = (SELECT branch_id FROM sales WHERE id = NEW.sale_id)), 0) <> NEW.branch_price_version;
  END;
CREATE TRIGGER sale_item_no_update BEFORE UPDATE ON sale_items WHEN NOT EXISTS (SELECT 1 FROM sales WHERE id = OLD.sale_id AND status = 'POSTING') BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD'); END;
CREATE TRIGGER sale_item_no_delete BEFORE DELETE ON sale_items BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD'); END;
CREATE TRIGGER payment_guard BEFORE INSERT ON payments BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD') WHERE NOT EXISTS (SELECT 1 FROM sales WHERE id = NEW.sale_id AND status = 'POSTING'); END;
CREATE TRIGGER payment_no_update BEFORE UPDATE ON payments BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD'); END;
CREATE TRIGGER payment_no_delete BEFORE DELETE ON payments BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD'); END;
CREATE TRIGGER sale_no_delete BEFORE DELETE ON sales BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD'); END;

-- The last step of posting a sale: every total must agree before the status can become POSTED.
CREATE TRIGGER sale_finalize BEFORE UPDATE ON sales BEGIN
  SELECT RAISE(ABORT, 'IMMUTABLE_RECORD') WHERE OLD.status <> 'POSTING' OR NEW.status <> 'POSTED' OR NEW.total_minor <> OLD.total_minor;
  SELECT RAISE(ABORT, 'SALE_UNBALANCED') WHERE (SELECT COUNT(*) FROM sale_items WHERE sale_id = OLD.id) <> OLD.line_count
    OR (SELECT COALESCE(SUM(net_minor), 0) FROM sale_items WHERE sale_id = OLD.id) <> OLD.total_minor
    OR (SELECT COALESCE(SUM(tax_minor), 0) FROM sale_items WHERE sale_id = OLD.id) <> OLD.tax_minor
    OR (SELECT COALESCE(SUM(applied_minor), 0) FROM payments WHERE sale_id = OLD.id) <> OLD.total_minor
    OR (SELECT COALESCE(SUM(signed_minor), 0) FROM credit_transactions WHERE kind = 'SALE' AND source_id = OLD.id) <> (SELECT COALESCE(SUM(applied_minor), 0) FROM payments WHERE sale_id = OLD.id AND method = 'credit')
    OR (SELECT COALESCE(SUM(signed_minor), 0) FROM cash_movements WHERE kind = 'SALE' AND source_id = OLD.id) <> (SELECT COALESCE(SUM(applied_minor), 0) FROM payments WHERE sale_id = OLD.id AND method = 'cash')
    OR (SELECT COUNT(*) FROM stock_movements WHERE source_type = 'SALE' AND source_id = OLD.id) <> (SELECT COUNT(*) FROM sale_items WHERE sale_id = OLD.id AND kind = 'STOCK');
  END;

CREATE TRIGGER credit_apply AFTER INSERT ON credit_transactions BEGIN
  SELECT RAISE(ABORT, 'OVERPAYMENT') WHERE COALESCE((SELECT balance_minor FROM customer_credit_balances WHERE customer_id = NEW.customer_id), 0) + NEW.signed_minor < 0;
  SELECT RAISE(ABORT, 'CREDIT_LIMIT') WHERE NEW.kind = 'SALE' AND COALESCE((SELECT balance_minor FROM customer_credit_balances WHERE customer_id = NEW.customer_id), 0) + NEW.signed_minor > (SELECT CASE WHEN active = 1 THEN credit_limit_minor ELSE 0 END FROM customers WHERE id = NEW.customer_id);
  INSERT INTO customer_credit_balances (customer_id, business_id) SELECT NEW.customer_id, NEW.business_id WHERE NOT EXISTS (SELECT 1 FROM customer_credit_balances WHERE customer_id = NEW.customer_id);
  UPDATE customer_credit_balances SET balance_minor = balance_minor + NEW.signed_minor, version = version + 1 WHERE customer_id = NEW.customer_id;
  END;
CREATE TRIGGER credit_no_update BEFORE UPDATE ON credit_transactions BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD'); END;
CREATE TRIGGER credit_no_delete BEFORE DELETE ON credit_transactions BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD'); END;

CREATE TRIGGER cash_move_guard BEFORE INSERT ON cash_movements BEGIN SELECT RAISE(ABORT, 'SHIFT_CLOSED') WHERE NOT EXISTS (SELECT 1 FROM cash_sessions WHERE id = NEW.cash_session_id AND status = 'OPEN'); END;
CREATE TRIGGER cash_move_no_update BEFORE UPDATE ON cash_movements BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD'); END;
CREATE TRIGGER cash_move_no_delete BEFORE DELETE ON cash_movements BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD'); END;
CREATE TRIGGER cash_session_guard BEFORE UPDATE ON cash_sessions BEGIN SELECT RAISE(ABORT, 'SHIFT_CLOSED') WHERE OLD.status = 'CLOSED' OR NOT EXISTS (SELECT 1 FROM daily_closings WHERE cash_session_id = OLD.id); END;

CREATE TRIGGER return_item_guard BEFORE INSERT ON return_items BEGIN
  SELECT RAISE(ABORT, 'RETURN_CONFLICT') WHERE COALESCE((SELECT SUM(quantity) FROM return_items WHERE sale_item_id = NEW.sale_item_id), 0) <> NEW.prior_qty;
  SELECT RAISE(ABORT, 'RETURN_EXCEEDS_SALE') WHERE NEW.prior_qty + NEW.quantity > COALESCE((SELECT quantity FROM sale_items WHERE id = NEW.sale_item_id AND sale_id = (SELECT sale_id FROM returns WHERE id = NEW.return_id)), 0);
  END;
CREATE TRIGGER return_no_update BEFORE UPDATE ON returns BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD'); END;
CREATE TRIGGER return_no_delete BEFORE DELETE ON returns BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD'); END;
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD'); END;
