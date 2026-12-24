# API

Base path `/api/v1`. Success: `{ data, meta? }`. Error: `{ error: { code, message, requestId, fieldErrors? } }`. Input schemas are in `packages/contracts/src/index.ts`.

Changing requests need an allowed `Origin` and the header `X-VJ-Client: 1`. Requests marked **K** also need `Idempotency-Key`. Lists return `meta.nextCursor`; send it back as `cursor`.

| Endpoint | Permission |
|---|---|
| POST /auth/login, /auth/logout, /auth/change-password; GET /auth/me | public / signed in |
| GET /dashboard, /reports/:type, /reports/:type/export | reports.read (profit and cost fields need profit.read / cost.read) |
| GET /products, /products/:id, /products/barcode/:code, /categories | any branch access |
| POST /products, /categories; POST /products/:id/barcode; PATCH /products/:id, /categories/:id; PUT /products/:id/branch-prices/:branchId | catalog.manage |
| GET /inventory/movements | inventory.read |
| POST /inventory/adjustments **K**, /purchases **K**; GET /purchases; GET, POST, PATCH /suppliers | inventory.adjust |
| GET /imports/template; POST /imports/preview, /imports/:id/commit | catalog.manage (stock also needs inventory.adjust) |
| POST /sales/quote, /sales **K**; GET /sales/by-key/:key; GET, POST, DELETE /held-bills | sales.create |
| GET /sales, /sales/:id, /sales/:id/receipt | sales.read, or the cashier's own bills |
| POST /sales/:id/reprint | sales.reprint |
| POST /sales/:id/returns **K** | returns.approve |
| GET /customers, /customers/:id; POST, PATCH /customers | sales.create / customers.manage (limit: credit.manage) |
| GET /credit, /customers/:id/statement; POST /customers/:id/settlements **K** | credit.collect |
| GET, POST /expenses **K**; POST /expenses/:id/reverse **K** | expenses.manage |
| GET /cash-sessions, /cash-sessions/current, /cash-sessions/:id; POST /cash-sessions/open, /:id/movements, /:id/close **K** | own shift, or cash.close |
| GET /branches; POST, PATCH /branches; GET, PATCH /settings; /receipt-templates; POST /assets | settings.manage |
| /staff, /roles, /permissions | staff.manage |
| GET /audit-logs | audit.read |
| GET, POST /backups | backup.export |

Main conflict codes (409): `PRICE_CHANGED` (includes a new quote), `INSUFFICIENT_STOCK` (includes the items), `CREDIT_LIMIT`, `OVERPAYMENT`, `NO_SHIFT`, `SHIFT_CLOSED`, `RETURN_EXCEEDS_SALE`, `IDEMPOTENCY_CONFLICT`, `STALE`, `LAST_OWNER`.
