# Operations

## Live system (since 24 December 2026)
Worker `vjcommunication` and D1 database `vj-pos`, in the shop's Cloudflare account. Cloudflare builds every push to `feature/pos-erp-v1`. **New database migrations are not applied by that build**; apply them first with `wrangler d1 migrations apply vj-pos --remote`. The starting data came from `scripts/production-start.mjs`. Sign-in, stock, sales, a return, reports and a backup were run on Cloudflare against a separate test database, since deleted.

## Demo
`https://vj-pos-demo.vjcommunication.workers.dev` is a second Worker with its own D1 database, `vj-pos-demo`, and invented data. The automatic build deploys only the shop system; update the demo with `pnpm build && pnpm deploy:demo`. To start again with fresh data: delete the demo database, create an empty one, put its ID in `wrangler.jsonc` under `env.demo`, and run `pnpm demo:setup`. Its sign-ins are in the README and are public, so never enter real customer details there.

The live system can also open this same demo database: an owner switches on **Demo** (`DEMO_DB` binding). A request carries either the real or the demo session, and the server picks one database for the whole request. **Apply every new migration to both databases.**

## Checklist for a new installation
1. Choose the Cloudflare account. Check its present D1, Workers and R2 limits and prices.
2. Create a new **staging** D1 database and private R2 bucket. Copy `wrangler.example.jsonc` to `wrangler.jsonc` and fill in the names, IDs and address.
3. Review the SQL in `packages/db/migrations`, then apply it: `wrangler d1 migrations apply <db> --remote`.
4. Create the first owner. This writes SQL to a file and connects to nothing: `OWNER_PASSWORD='…' node scripts/bootstrap.mjs "Business" login "Name" > bootstrap.sql`. Review it, run it once with `wrangler d1 execute <db> --remote --file bootstrap.sql`, then delete the file. **Never run the demo seed on a real database.**
   Then upload `apps/web/public/logo.png` under **Settings > Logo** so that receipts show it.
5. `pnpm build`, `wrangler deploy`. Check `/api/v1/health`, sign-in, one sale, one print and one shift close.
6. Repeat for production after staging is accepted. Take a backup before every later migration.

Roll back the app with the earlier Worker version. Do not reverse a migration on live data; add a new one.

**Plan limits:** a request runs about 5 to 20 database queries. Confirm that the plan's limit for queries per request allows this, and that its CPU limit allows a password check (PBKDF2, 100,000 rounds).

## Backups
**Backups > Create backup** saves one consistent copy of all business tables, except passwords, to private storage with a SHA-256 checksum. It is made by hand; no schedule is set. The export reads whole tables, so replace it with a paged export before the data grows to tens of megabytes. D1 Time Travel is a second recovery route; check how long the chosen plan keeps it.

## Recovery
There is no restore button, on purpose. Stop sales, save the present state, restore into a **new** database, compare row counts with the backup's `counts`, check that stock equals movements and credit equals its ledger, enter later sales again, then reopen. Staff need new passwords after a restore from a JSON backup. **This has not been rehearsed yet.**
