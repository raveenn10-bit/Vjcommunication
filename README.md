# VJ Communication & Book Shop: POS and business management

Multi-branch billing, stock, credit, cash and reports. React app and TypeScript API in one Worker, with a D1 (SQLite) database.

**Status:** version 1, tested locally and on Cloudflare. Live at https://vjcommunication.vjcommunication.workers.dev in the shop's own Cloudflare account; every push to `feature/pos-erp-v1` deploys automatically. The local copy uses demo data: the logo, Wattala address and phone are real; prices, stock, people and sales are invented demo data.

## Run it on your computer
Needs Node 22+ and pnpm 10. No account is needed.

```bash
pnpm setup      # install, create the local database, add demo data
pnpm start      # build, then open http://localhost:8787
```
Sign in as `owner`, `manager`, `cashier` (main branch) or `cashier2` (town branch). Password: `demo-password-1`. These accounts exist only in the local demo data.

| Command | What it does |
|---|---|
| `pnpm typecheck` / `pnpm lint` | Code checks |
| `pnpm test` | Business rules, plus the API on a real local D1 |
| `pnpm db:reset && pnpm build && pnpm test:e2e` | Browser tests. Set `CHROME_PATH` to use an installed Chrome |
| `pnpm db:reset` | Deletes the local data and loads the demo again |

## Documents
[Requirements and delivery status](docs/REQUIREMENTS.md) · [Architecture](docs/ARCHITECTURE.md) · [API](docs/API.md) · [Operations and future deployment](docs/OPERATIONS.md) · [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) · [User guide](docs/USER_GUIDE.md)
