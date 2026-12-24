// Writes SQL that creates the first owner of an EMPTY database. It does not connect to anything.
// OWNER_PASSWORD='...' node scripts/bootstrap.mjs "Business name" owner-login "Owner name" > bootstrap.sql
import { bootstrap } from "./bootstrap-lib.mjs";
const [businessName, ownerLogin, ownerName] = process.argv.slice(2), ownerPassword = process.env.OWNER_PASSWORD ?? "";
if (!businessName || !ownerLogin || !ownerName || !ownerPassword) { console.error("Usage: OWNER_PASSWORD=... node scripts/bootstrap.mjs <business> <login> <name>"); process.exit(1); }
console.log(bootstrap({ businessName, ownerLogin, ownerName, ownerPassword }).sql.join("\n"));
