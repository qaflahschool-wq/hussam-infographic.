# حسام إنفوجرافيك | Hussam Infographic Pro
React + Vite + TypeScript + Tailwind CSS, Cloudflare Worker and D1.
## Secrets
Set Worker Secrets only: GEMINI_API_KEY, OWNER_IDENTIFIER, OWNER_PASSWORD_HASH, SESSION_SECRET. Never commit them.
OWNER_PASSWORD_HASH is Base64URL(salt[16 bytes] || PBKDF2-SHA256(password,salt,100000,32 bytes)). SESSION_SECRET should be a random secret of at least 32 bytes.
## D1
Run migrations/0001_init.sql in D1 Console for database 1baef5ae-b7de-4799-8079-6b52d847da3d.
## Checks
npm install; npm run typecheck; npm test; npm run build. The build script includes Wrangler deploy --dry-run.