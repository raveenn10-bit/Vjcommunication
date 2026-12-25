# Security

| Area | What is in place |
|---|---|
| Passwords | PBKDF2-SHA-256, 100,000 rounds (the most that Workers accept), random salt, 10 characters or more |
| Sessions | Random token in an HttpOnly, SameSite=Strict cookie, Secure outside local use; only its hash is stored; ends after 12 hours, on password change, role change or disabling |
| PIN | 4 digits, only on a device where that person has used the password; the device keeps a random secret cookie. 5 wrong tries remove the PIN from that device. A password change, role change or disabling ends all PINs. Setting one needs the password |
| Sensitive actions | Backups, staff and role changes ask for the password again when it was last used over 10 minutes ago |
| Idle | A session ends after 4 hours without use |
| PIN storage | PIN hashes include `PIN_PEPPER`, a Worker secret, so a copy of the database cannot reveal PINs. If that secret is lost, people simply set new PINs |
| Customer list | Cashiers find customers by typing 3 or more characters; they cannot page through all phone numbers |
| Logs | Search text in addresses is removed from Cloudflare logs. Old versions have no public address |
| Code | The GitHub repository is private and holds no passwords or keys |
| Guessing | 5 failures for a name and address, 40 for an address, or 50 for a name from anywhere block sign-in for 15 minutes |
| Permissions | Checked on the server for each branch; denied by default. Cost and profit are removed from responses, not only hidden |
| Role changes | Only an owner can give all-branch access. Nobody can give a permission they lack. The last owner cannot be removed |
| Cross-site | Exact Origin list plus a custom header; no CORS; strict content policy |
| Input | Zod schemas, bound SQL parameters, 2 MB body limit, formulas disarmed in CSV exports |
| Files | Logos only: PNG or JPEG checked by signature, 1 MB, private storage |
| Cards | Only a slip number is stored. Entries that look like a card number are refused |
| Offline copy | The browser stores only the app's own files, never business data. A bill being saved stays in that tab until confirmed |

**Known limits**
- 100,000 PBKDF2 rounds is below current OWASP advice. Use long passwords; consider a sign-in service with a second factor for owners.
- The database holds one business. Backups export every row, so do not add a second business to it.
- There is no outside penetration test yet.
