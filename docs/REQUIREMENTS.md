# Requirements and delivery status

"Verified locally" means automated tests or the browser run in [TESTING.md](TESTING.md) covered it on the local emulator.

| ID | Requirement | Source | Status | Where |
|---|---|---|---|---|
| C01 | Online POS for a bookshop with several shops | Customer | Verified locally | `pages/pos.tsx`, `api/src/sales.ts` |
| C02 | Branch management | Customer; branch count unknown | Verified locally | `pages/admin.tsx`, `api/src/admin.ts` |
| C03 | Stock transfer between branches | Customer declined | Left out | |
| C04 | Billing, products, scanner, thermal print, daily sales and profit, credit, dashboard | Offered | Verified locally; real printer and scanner pending | `pages/`, `components/receipt.tsx` |
| C05 | Live sales and stock | Offered | Implemented: the overview refreshes each minute and after each sale | `pages/insight.tsx` |
| C06 | Keyboard shortcuts and web app install | Discussed | Shortcuts verified; install on real phones pending. This is a PWA, not an APK | `pages/pos.tsx`, `public/sw.js` |
| C07 | One-time project price | Commercial | Not a software item. Hosting has its own plan limits | |
| P01 | Roles, branch staff, shift closing, activity history | Proposed | Verified locally | `api/src/auth.ts`, `money.ts` |
| P02 | Suppliers, purchases, adjustments, returns, expenses, reports | Proposed | Verified locally. Returns are opened from the bill | `api/src/catalog.ts`, `sales.ts`, `money.ts`, `reports.ts` |
| P03 | Services: printout, photocopy, photo print, scan (each its own category), plus laminate, bind, type | Proposed | Verified locally | `kind = SERVICE` |
| P04 | Split payment, held bills, discounts, statements | Proposed | Implemented; **price tiers are not built** | `pages/pos.tsx`, `customers.tsx` |
| P05 | Receipt design with versions, Sinhala/English, 58/80 mm/A4, CSV import and export, PWA | Proposed | Verified locally; paper output pending | `pages/admin.tsx`, `inventory.tsx` |
| R01 | Barcode labels, 30 x 15 mm and 40 x 20 mm rolls | Requested 24 December 2026 | Barcodes read back from 203 dpi images; real label printer pending | `pages/labels.tsx`, `lib/barcode.ts` |
| P06 | Offline sales, WhatsApp/SMS, bill payment/reload, card machine link, loyalty, APK | Later | Not built and not simulated | |

P01 to P05 are proposals. The customer still has to confirm that they are in scope.

## Decisions assumed until the customer confirms
- Tax is off. Discount limits: manager 10%, cashier none. Credit limit: none until set.
- Cost is a moving average for each branch. A sale can never take stock below zero.
- A return keeps the original price. Unpaid credit on that bill is reduced first, then money is paid back.
- Customers and credit are shared by all branches. Products are shared; price can differ by branch.
- A cash sale needs an open shift. A closed shift is never reopened; corrections go in a new shift.
- Cashiers do not see expected cash until they have counted the drawer.

## Needed from the customer before go-live
Legal name. Received 24 December 2026: logo, address (No. 292 Hendala Road, Wattala), permanent phone (+94 72 742 1655) and services Printout, Photocopy, Photo Print, Scan. Still needed: service prices and costs; tax status; branches, staff and roles; product list with cost, price, barcode and stock; opening customer balances; a photo of the present bill; printer model, paper width, scanner and computer or phone types; return, discount and credit rules; whether billing must work without internet.

**Opening customer balances** have no screen yet. They must be loaded once the list is supplied.
