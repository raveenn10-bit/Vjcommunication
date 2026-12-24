-- Money: integer LKR cents. Quantity: integer base units. Timestamps: UTC ISO text. business_date: Asia/Colombo day.
CREATE TABLE businesses (
  id TEXT PRIMARY KEY, display_name TEXT NOT NULL, legal_name TEXT NOT NULL DEFAULT '', logo_asset_id TEXT,
  currency TEXT NOT NULL DEFAULT 'LKR', timezone TEXT NOT NULL DEFAULT 'Asia/Colombo', locale TEXT NOT NULL DEFAULT 'en',
  tax_policy_json TEXT NOT NULL CHECK (json_valid(tax_policy_json)), version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE branches (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id), code TEXT NOT NULL, name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), created_at TEXT NOT NULL,
  UNIQUE (business_id, code), UNIQUE (business_id, id));
CREATE TABLE users (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id), normalized_login TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), auth_version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL,
  UNIQUE (business_id, id));
CREATE TABLE permissions (code TEXT PRIMARY KEY, description TEXT NOT NULL);
CREATE TABLE roles (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id), name TEXT NOT NULL, reserved INTEGER NOT NULL DEFAULT 0,
  max_discount_bp INTEGER NOT NULL DEFAULT 0 CHECK (max_discount_bp BETWEEN 0 AND 10000), UNIQUE (business_id, name), UNIQUE (business_id, id));
CREATE TABLE role_permissions (role_id TEXT NOT NULL REFERENCES roles(id), permission_code TEXT NOT NULL REFERENCES permissions(code), PRIMARY KEY (role_id, permission_code));
CREATE TABLE user_business_roles (
  business_id TEXT NOT NULL, user_id TEXT NOT NULL, role_id TEXT NOT NULL, PRIMARY KEY (business_id, user_id),
  FOREIGN KEY (business_id, user_id) REFERENCES users(business_id, id), FOREIGN KEY (business_id, role_id) REFERENCES roles(business_id, id));
CREATE TABLE user_branch_roles (
  business_id TEXT NOT NULL, user_id TEXT NOT NULL, branch_id TEXT NOT NULL, role_id TEXT NOT NULL, PRIMARY KEY (user_id, branch_id),
  FOREIGN KEY (business_id, user_id) REFERENCES users(business_id, id), FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id),
  FOREIGN KEY (business_id, role_id) REFERENCES roles(business_id, id));
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), auth_version INTEGER NOT NULL, expires_at TEXT NOT NULL,
  revoked_at TEXT, last_seen TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE login_attempts (id INTEGER PRIMARY KEY, bucket TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX login_attempts_bucket ON login_attempts(bucket, at);

CREATE TABLE categories (id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id), name TEXT NOT NULL COLLATE NOCASE, active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (business_id, name), UNIQUE (business_id, id));
CREATE TABLE products (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id), sku TEXT NOT NULL, name_en TEXT NOT NULL, name_si TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('STOCK','SERVICE')), category_id TEXT, base_unit TEXT NOT NULL DEFAULT 'pcs',
  selling_minor INTEGER NOT NULL CHECK (selling_minor >= 0), default_cost_minor INTEGER CHECK (default_cost_minor >= 0),
  taxable INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1, min_qty INTEGER NOT NULL DEFAULT 0 CHECK (min_qty >= 0),
  version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (business_id, sku), UNIQUE (business_id, id), FOREIGN KEY (business_id, category_id) REFERENCES categories(business_id, id));
CREATE INDEX products_name ON products(business_id, name_en);
CREATE TABLE product_barcodes (
  business_id TEXT NOT NULL, product_id TEXT NOT NULL, normalized_code TEXT NOT NULL, PRIMARY KEY (business_id, normalized_code),
  FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id));
CREATE INDEX barcodes_product ON product_barcodes(product_id);
CREATE TABLE product_units (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, product_id TEXT NOT NULL, label TEXT NOT NULL, multiplier INTEGER NOT NULL CHECK (multiplier > 1),
  selling_minor INTEGER NOT NULL CHECK (selling_minor >= 0), active INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id));
CREATE INDEX units_product ON product_units(product_id);
CREATE TABLE branch_prices (
  business_id TEXT NOT NULL, branch_id TEXT NOT NULL, product_id TEXT NOT NULL, price_minor INTEGER CHECK (price_minor >= 0), version INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (branch_id, product_id), FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id),
  FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id));
-- Average cost is inventory_value_minor / qty_base, so no rounded average is ever stored.
CREATE TABLE branch_stock (
  business_id TEXT NOT NULL, branch_id TEXT NOT NULL, product_id TEXT NOT NULL, qty_base INTEGER NOT NULL DEFAULT 0 CHECK (qty_base >= 0),
  inventory_value_minor INTEGER NOT NULL DEFAULT 0 CHECK (inventory_value_minor >= 0), version INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (branch_id, product_id), FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id),
  FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id));
CREATE INDEX branch_stock_scope ON branch_stock(business_id, branch_id, product_id);
CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, branch_id TEXT NOT NULL, product_id TEXT NOT NULL, signed_qty_base INTEGER NOT NULL CHECK (signed_qty_base <> 0),
  signed_value_minor INTEGER, kind TEXT NOT NULL CHECK (kind IN ('OPENING','PURCHASE','SALE','RETURN','ADJUST_IN','ADJUST_OUT','DAMAGE')),
  source_type TEXT NOT NULL, source_id TEXT NOT NULL, source_line_id TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', actor_id TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
  UNIQUE (source_type, source_line_id), FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id),
  FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id));
CREATE INDEX stock_movements_scope ON stock_movements(business_id, branch_id, product_id, created_at);

CREATE TABLE suppliers (id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id), name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, UNIQUE (business_id, id));
CREATE TABLE purchases (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, branch_id TEXT NOT NULL, supplier_id TEXT NOT NULL, supplier_ref TEXT NOT NULL DEFAULT '', status TEXT NOT NULL CHECK (status = 'POSTED'),
  receipt_date TEXT NOT NULL, total_minor INTEGER NOT NULL CHECK (total_minor >= 0), actor_id TEXT NOT NULL REFERENCES users(id), posted_at TEXT NOT NULL,
  FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id), FOREIGN KEY (business_id, supplier_id) REFERENCES suppliers(business_id, id));
CREATE INDEX purchases_branch ON purchases(branch_id, receipt_date);
CREATE TABLE purchase_items (id TEXT PRIMARY KEY, purchase_id TEXT NOT NULL REFERENCES purchases(id), business_id TEXT NOT NULL, product_id TEXT NOT NULL, qty_base INTEGER NOT NULL CHECK (qty_base > 0), line_total_minor INTEGER NOT NULL CHECK (line_total_minor >= 0),
  FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id));
CREATE INDEX purchase_items_doc ON purchase_items(purchase_id);

CREATE TABLE customers (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id), name TEXT NOT NULL, phone_normalized TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '',
  credit_limit_minor INTEGER NOT NULL DEFAULT 0 CHECK (credit_limit_minor >= 0), active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, UNIQUE (business_id, id));
CREATE UNIQUE INDEX customers_phone ON customers(business_id, phone_normalized) WHERE phone_normalized <> '';
CREATE TABLE customer_credit_balances (customer_id TEXT PRIMARY KEY REFERENCES customers(id), business_id TEXT NOT NULL, balance_minor INTEGER NOT NULL DEFAULT 0 CHECK (balance_minor >= 0), version INTEGER NOT NULL DEFAULT 1);

CREATE TABLE assets (id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id), r2_key TEXT NOT NULL UNIQUE, purpose TEXT NOT NULL, mime TEXT NOT NULL, byte_size INTEGER NOT NULL, sha256 TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE invoice_templates (id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id), branch_id TEXT, name TEXT NOT NULL, active_version_id TEXT);
CREATE TABLE invoice_template_versions (id TEXT PRIMARY KEY, template_id TEXT NOT NULL REFERENCES invoice_templates(id), version INTEGER NOT NULL, config_json TEXT NOT NULL CHECK (json_valid(config_json)), created_by TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE (template_id, version));
CREATE TRIGGER template_version_immutable BEFORE UPDATE ON invoice_template_versions BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_RECORD'); END;

CREATE TABLE cash_sessions (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, branch_id TEXT NOT NULL, cashier_id TEXT NOT NULL REFERENCES users(id), opened_at TEXT NOT NULL,
  opening_float_minor INTEGER NOT NULL CHECK (opening_float_minor >= 0), closed_at TEXT, status TEXT NOT NULL CHECK (status IN ('OPEN','CLOSED')),
  FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id));
CREATE UNIQUE INDEX one_open_session ON cash_sessions(branch_id, cashier_id) WHERE status = 'OPEN';
CREATE TABLE cash_movements (
  id TEXT PRIMARY KEY, cash_session_id TEXT NOT NULL REFERENCES cash_sessions(id), kind TEXT NOT NULL CHECK (kind IN ('SALE','SETTLEMENT','CASH_IN','CASH_OUT','REFUND','EXPENSE','EXPENSE_REVERSAL')),
  signed_minor INTEGER NOT NULL CHECK (signed_minor <> 0), source_id TEXT NOT NULL, actor_id TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, UNIQUE (kind, source_id));
CREATE INDEX cash_movements_session ON cash_movements(cash_session_id);
CREATE TABLE daily_closings (
  cash_session_id TEXT PRIMARY KEY REFERENCES cash_sessions(id), expected_minor INTEGER NOT NULL, declared_minor INTEGER NOT NULL CHECK (declared_minor >= 0),
  variance_minor INTEGER NOT NULL, notes TEXT NOT NULL DEFAULT '', closed_by TEXT NOT NULL, closed_at TEXT NOT NULL, CHECK (variance_minor = declared_minor - expected_minor));

CREATE TABLE invoice_sequences (branch_id TEXT NOT NULL REFERENCES branches(id), series TEXT NOT NULL, next_number INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (branch_id, series));
CREATE TABLE sales (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, branch_id TEXT NOT NULL, invoice_no TEXT NOT NULL, cashier_id TEXT NOT NULL REFERENCES users(id), customer_id TEXT,
  cash_session_id TEXT REFERENCES cash_sessions(id), business_date TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('POSTING','POSTED')), line_count INTEGER NOT NULL,
  subtotal_minor INTEGER NOT NULL, discount_minor INTEGER NOT NULL CHECK (discount_minor >= 0), tax_minor INTEGER NOT NULL CHECK (tax_minor >= 0), total_minor INTEGER NOT NULL CHECK (total_minor >= 0),
  business_version INTEGER NOT NULL, template_version_id TEXT NOT NULL REFERENCES invoice_template_versions(id), identity_json TEXT NOT NULL CHECK (json_valid(identity_json)),
  currency TEXT NOT NULL, committed_at TEXT NOT NULL, UNIQUE (business_id, branch_id, invoice_no), UNIQUE (business_id, id),
  FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id), FOREIGN KEY (business_id, customer_id) REFERENCES customers(business_id, id));
CREATE INDEX sales_scope ON sales(business_id, branch_id, business_date, committed_at);
CREATE INDEX sales_date ON sales(business_id, business_date, committed_at);
CREATE INDEX sales_customer ON sales(customer_id) WHERE customer_id IS NOT NULL;
CREATE TABLE sale_items (
  id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales(id), business_id TEXT NOT NULL, line_no INTEGER NOT NULL, product_id TEXT NOT NULL, kind TEXT NOT NULL,
  sku TEXT NOT NULL, name_en TEXT NOT NULL, name_si TEXT NOT NULL, unit_label TEXT NOT NULL, unit_multiplier INTEGER NOT NULL, quantity INTEGER NOT NULL CHECK (quantity > 0),
  qty_base INTEGER NOT NULL, list_minor INTEGER NOT NULL, selling_minor INTEGER NOT NULL CHECK (selling_minor >= 0), override_reason TEXT NOT NULL DEFAULT '',
  gross_minor INTEGER NOT NULL, discount_minor INTEGER NOT NULL CHECK (discount_minor >= 0), tax_minor INTEGER NOT NULL CHECK (tax_minor >= 0), net_minor INTEGER NOT NULL CHECK (net_minor >= 0),
  cogs_minor INTEGER CHECK (cogs_minor >= 0), tax_snapshot_json TEXT NOT NULL, product_version INTEGER NOT NULL, branch_price_version INTEGER NOT NULL,
  UNIQUE (sale_id, line_no), CHECK (qty_base = quantity * unit_multiplier), CHECK (gross_minor = quantity * selling_minor),
  FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id));
CREATE INDEX sale_items_sale ON sale_items(sale_id);
CREATE TABLE payments (
  id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales(id), method TEXT NOT NULL CHECK (method IN ('cash','card','bank','credit')), applied_minor INTEGER NOT NULL CHECK (applied_minor >= 0),
  tendered_minor INTEGER, change_minor INTEGER, reference TEXT NOT NULL DEFAULT '', status TEXT NOT NULL CHECK (status = 'CONFIRMED'), cash_session_id TEXT, UNIQUE (sale_id, method),
  CHECK (method <> 'cash' OR (tendered_minor >= applied_minor AND change_minor = tendered_minor - applied_minor AND cash_session_id IS NOT NULL)));
CREATE TABLE credit_transactions (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, customer_id TEXT NOT NULL, branch_id TEXT NOT NULL, sale_id TEXT, kind TEXT NOT NULL CHECK (kind IN ('SALE','SETTLEMENT','RETURN','OPENING')),
  signed_minor INTEGER NOT NULL CHECK (signed_minor <> 0), due_date TEXT, source_id TEXT NOT NULL, actor_id TEXT NOT NULL, business_date TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE (kind, source_id),
  FOREIGN KEY (business_id, customer_id) REFERENCES customers(business_id, id), FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id));
CREATE INDEX credit_customer ON credit_transactions(business_id, customer_id, created_at);
CREATE TABLE credit_settlements (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, customer_id TEXT NOT NULL, branch_id TEXT NOT NULL, receipt_no TEXT NOT NULL, amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  method TEXT NOT NULL, reference TEXT NOT NULL DEFAULT '', cash_session_id TEXT, actor_id TEXT NOT NULL, business_date TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, receipt_no), CHECK (method <> 'cash' OR cash_session_id IS NOT NULL), FOREIGN KEY (business_id, customer_id) REFERENCES customers(business_id, id));

CREATE TABLE held_bills (id TEXT PRIMARY KEY, business_id TEXT NOT NULL, branch_id TEXT NOT NULL, user_id TEXT NOT NULL, customer_id TEXT, label TEXT NOT NULL DEFAULT '', cart_json TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
  FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id));
CREATE TABLE returns (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, sale_id TEXT NOT NULL, branch_id TEXT NOT NULL, return_no TEXT NOT NULL, reason TEXT NOT NULL, actor_id TEXT NOT NULL,
  total_minor INTEGER NOT NULL CHECK (total_minor >= 0), tax_minor INTEGER NOT NULL, business_date TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, return_no), FOREIGN KEY (business_id, sale_id) REFERENCES sales(business_id, id));
CREATE INDEX returns_sale ON returns(sale_id);
CREATE INDEX returns_date ON returns(business_id, branch_id, business_date);
CREATE TABLE return_items (
  id TEXT PRIMARY KEY, return_id TEXT NOT NULL REFERENCES returns(id), sale_item_id TEXT NOT NULL REFERENCES sale_items(id), quantity INTEGER NOT NULL CHECK (quantity > 0), prior_qty INTEGER NOT NULL,
  refund_minor INTEGER NOT NULL CHECK (refund_minor >= 0), tax_minor INTEGER NOT NULL, restock INTEGER NOT NULL, cost_reversal_minor INTEGER NOT NULL CHECK (cost_reversal_minor >= 0), UNIQUE (return_id, sale_item_id));
CREATE INDEX return_items_line ON return_items(sale_item_id);
CREATE TABLE refunds (id TEXT PRIMARY KEY, return_id TEXT NOT NULL REFERENCES returns(id), method TEXT NOT NULL CHECK (method IN ('cash','card','bank','credit')), amount_minor INTEGER NOT NULL CHECK (amount_minor > 0), reference TEXT NOT NULL DEFAULT '', cash_session_id TEXT,
  UNIQUE (return_id, method), CHECK (method <> 'cash' OR cash_session_id IS NOT NULL));
CREATE TABLE expenses (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, branch_id TEXT NOT NULL, category TEXT NOT NULL, amount_minor INTEGER NOT NULL CHECK (amount_minor <> 0), expense_date TEXT NOT NULL,
  from_drawer INTEGER NOT NULL, cash_session_id TEXT, note TEXT NOT NULL DEFAULT '', reverses_id TEXT UNIQUE REFERENCES expenses(id), actor_id TEXT NOT NULL, created_at TEXT NOT NULL,
  FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id));
CREATE INDEX expenses_scope ON expenses(business_id, branch_id, expense_date);

CREATE TABLE import_jobs (id TEXT PRIMARY KEY, business_id TEXT NOT NULL, actor_id TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('PREVIEW','COMMITTING','DONE')), validated_hash TEXT NOT NULL, total_rows INTEGER NOT NULL, error_rows INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE import_rows (job_id TEXT NOT NULL REFERENCES import_jobs(id), row_no INTEGER NOT NULL, normalized_json TEXT NOT NULL, errors_json TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('VALID','ERROR','COMMITTED')), PRIMARY KEY (job_id, row_no));
CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, actor_id TEXT, branch_id TEXT, action TEXT NOT NULL, target_type TEXT NOT NULL, target_id TEXT NOT NULL, request_id TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail_json)), created_at TEXT NOT NULL);
CREATE INDEX audit_scope ON audit_logs(business_id, created_at);
CREATE TABLE idempotency_keys (
  business_id TEXT NOT NULL, user_id TEXT NOT NULL, operation TEXT NOT NULL, key TEXT NOT NULL, request_hash TEXT NOT NULL, result_id TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, user_id, operation, key));
CREATE TABLE backup_records (id TEXT PRIMARY KEY, business_id TEXT NOT NULL, r2_key TEXT NOT NULL, checksum TEXT NOT NULL, row_counts_json TEXT NOT NULL, byte_size INTEGER NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL);
