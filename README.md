# حسام إنفوجرافيك | Hussam Infographic Pro
React + Vite + TypeScript + Tailwind CSS, Cloudflare Worker and D1.

## Worker Secrets
Set Worker Secrets only: `GEMINI_API_KEY`, `OWNER_IDENTIFIER`, `OWNER_PASSWORD_HASH`, `SESSION_SECRET`. Never commit secret values.
`OWNER_PASSWORD_HASH` is Base64URL(`salt[16 bytes] || PBKDF2-SHA256(password,salt,100000,32 bytes)`). Use a random `SESSION_SECRET` of at least 32 bytes.

## D1
The Worker binding points to `hussam-infographic-db` and database ID `1baef5ae-b7de-4799-8079-6b52d847da3d`. The schema is in `migrations/0001_init.sql`. It is safe to re-run because tables and indexes use `IF NOT EXISTS` and price seeds use `INSERT OR IGNORE`.

## Validation
```sh
npm install
npm run typecheck
npm test
npm run build
npm run check:bundle
npm run deploy:dry-run
```
The D1 integration suite runs against the isolated Miniflare D1 database and applies the checked-in migration with the Cloudflare Vitest plugin. It tests concurrent monthly free quota consumption, atomic one-time activation redemption, unauthenticated owner-admin rejection, and analysis output schema provenance.

`scripts/check-bundle-size.mjs` fails the build if any emitted JavaScript asset is 500,000 bytes or larger. Cloudflare Workers Build uses the same checks and a Wrangler dry-run deployment command only; it does not deploy production from this review branch.
