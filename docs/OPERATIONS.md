# Operations

## Future deployment checklist (not done; needs the owner's approval)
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
