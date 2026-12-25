# Testing

Last run: 24 December 2026, on the local emulator (Miniflare D1/R2) and Chromium.

| Suite | Result | Covers |
|---|---|---|
| Typecheck, lint, build | Pass | All packages |
| `pnpm test` | 48 of 48 | See below |
| `pnpm test:e2e` | 18 of 18 | Barcode labels in both sizes, one on each page; new barcodes for a whole category; edit, WhatsApp and cancel a bill; demo mode on and off; PIN set, lock and unlock; password asked again for a backup; Scan, sell and print by keyboard; answer lost after saving (one bill only); hold and reopen; return; 22 owner pages at 360, 768, 1024 and 1440 px in English and Sinhala with no sideways overflow or script errors |

## Acceptance gates
| Gate | Evidence |
|---|---|
| Sign-in, branch limits, hidden cost and profit | `security` tests |
| 2 x 50, cash 200: change 100, stock -2. 5 pages x 10: no stock change | `sales` tests |
| Discounts, limits, price change reason | Unit and `sales` tests |
| Six tills sell the last item: one succeeds | `sales` tests |
| Retry gives the same bill; changed body conflicts | `sales` tests |
| Price change after the quote | `sales` tests |
| Database error in the middle: nothing saved, no number used | `sales` tests |
| Ten parallel sales: unique numbers, no gaps | `sales` tests |
| Credit limit, settlement, overpayment, two settlements at once | `credit` tests |
| Partial, repeated and damaged returns | `credit and returns` tests |
| Shift closing and difference; closed shift refuses money | `cash` tests |
| Import: leading zeros, bad rows, repeated save | `cash, stock and import` tests |
| Old receipts keep their design, tax and name | `reports and receipts` tests |
| Branch totals equal the whole, across report types | `reports and receipts` tests |
| Barcode labels: EAN-13 and shop barcodes on 30 x 15 and 40 x 20 mm | Printed to PDF, turned into black-and-white images at 203 and 300 dpi, read back correctly with ZXing |
| Backup checksum and contents | Tested. **Restore is not rehearsed** |

## Not tested yet
Real receipt and label printers, scanner, cash drawer and phones; install on Android and iPhone; Safari and Firefox; screen readers and a full WCAG review; speed with 10,000 products and 50,000 sales; many tills at once on Cloudflare.
