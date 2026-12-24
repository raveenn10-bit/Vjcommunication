# Architecture

One Worker serves the built React app and `/api/v1` from the same address, so the session cookie is never shared between sites.

```
apps/web          React, Vite, Tailwind, TanStack Query
apps/api          Hono routes: auth, catalog, sales, money, reports, admin
packages/domain   Pure rules: money, discount split, tax, returns, ageing, CSV, permissions
packages/contracts  Zod input schemas shared by app and API
packages/db       SQL migrations: tables, triggers, one reporting view
```

## Posting a sale
1. The API prices the cart from the database. The browser's prices are ignored.
2. It sends one D1 `batch()`, which is one transaction. The first statement stores the idempotency key; the last changes the sale from `POSTING` to `POSTED`.
3. Triggers check stock, product and price versions, credit limit and open shift. The last trigger checks that lines, tax, payments, credit, cash and stock movements all agree.
4. Any failed check raises an error, and D1 rolls back everything, including the invoice number.

Repeating a request with the same key returns the first bill. The same key with a different body returns 409.

Lines are sent as one JSON value and expanded with `json_each`, so a sale uses about ten statements for any cart size (limit 150 lines).

## Data rules
- Money is integer cents; quantity is integer base units.
- Stock value is stored, not a rounded average cost. It always equals the sum of the movements.
- Posted sales, payments, movements, credit, returns and activity rows cannot be edited or deleted: triggers block it.
- Each sale keeps its own names, prices, tax, business details and receipt version.
- Every sales report reads the `sales_ledger` view.

## Differences from the specification
- **SQL instead of Drizzle.** Posting depends on batches, triggers and `json_each`, which are clearer as SQL.
- **Small CSS charts instead of Recharts; plain forms instead of React Hook Form; CSS motion only.** This keeps the download small.
- Debts are matched to payments oldest-first when read, so there is no stored allocation table.
- `GET /returns`, an OpenAPI file, Excel and PDF export are not built. CSV export and "Save as PDF" in the print window are available.
