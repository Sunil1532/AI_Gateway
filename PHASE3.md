# Phase 3 dashboard

The React dashboard is in frontend/. It uses Vite, Tailwind CSS, React Router, Axios, Recharts, Lucide and locally bundled Inter. Streaming uses the browser Fetch API and a text decoder for incremental SSE.

## Local workspace

Open http://127.0.0.1:5173 and choose Administrator. For this workspace's isolated development instance use the ADMIN_SECRET from the repository root's ignored .env.local. Do not copy secrets into the frontend. The local database starts empty. The app reads real gateway data. Test providers are only started by the browser test.

The local setup uses relay-local-mongo (port 27983, replica set relay, named volume relay-local-data) and relay-local-redis (port 6397). These are independent of the Compose stack. The gateway and Vite run on loopback ports 3000 and 5173. Stop the development servers before starting another instance. To restart the local setup from PowerShell, use the following commands from the repository root, with the last two in separate terminals.

~~~powershell
docker start relay-local-mongo relay-local-redis
node --env-file=.env.local src/server.js
npm.cmd --prefix frontend run dev -- --host 127.0.0.1
~~~

Stop the terminal processes with Ctrl+C. For the initially launched background processes, check the Node command lines in Task Manager before ending the corresponding local processes. Stop containers with docker stop relay-local-mongo relay-local-redis. Keep the volume and the matching ENCRYPTION_KEY. Replacing the key prevents decryption of stored credentials.

## New checkout

Use Node 24. Run npm ci in the root and npm --prefix frontend ci. Follow [Phase 1](PHASE1.md) for Redis and the MongoDB replica set and [Phase 2](PHASE2.md) for API setup. Supply MONGO_URI, REDIS_URL, ADMIN_SECRET, JWT_SECRET and ENCRYPTION_KEY in the backend .env or process environment. Use separate random secrets of at least 32 bytes, with ENCRYPTION_KEY encoded as 64 hex characters. Keep existing encryption keys and deployment-specific URIs. Run npm start and npm --prefix frontend run dev in separate terminals.

Vite proxies /api to GATEWAY_URL (default http://127.0.0.1:3000). VITE_API_URL defaults to /api. For a separate API origin, set VITE_API_URL to the absolute gateway origin before building and list exact browser origins in backend DASHBOARD_ORIGINS, separated by commas. Only public values belong in VITE_ variables. Use TLS outside local development.

For Compose, configure the root .env and review the existing database upgrade notes in PHASE1.md before running docker compose up --build. The dashboard service builds static assets and uses Nginx on loopback port 5173. Its /api proxy removes that prefix, disables buffering for SSE and forwards to gateway_app. The separate .env.local configuration is for local Node development only.

## First use

1. In Providers, connect a deployment or supply a server credential. In Models, register a logical name and optional aliases. Enter provider-specific model IDs and current USD prices per million tokens. Lower priorities run first. Equal priorities rotate. Existing encrypted credentials can be retained, replaced or removed. The API returns only credential presence. Built-in Gemini prices and shared secrets are server-managed.
2. Create a virtual key for an email address. Save the one-time secret in a password manager. Key policies control model access by canonical name, expiration, budgets, RPM, TPM, concurrency and semantic caching. Rotation invalidates the previous secret. Revocation is permanent.
3. For member sign-in use that virtual key. Administrators must verify a selected virtual key to use its budget in the Playground. This uses the member exchange and requires dashboard permission. Real provider calls can incur charges. The Playground disables automatic model downgrades to test the chosen model.
4. Overview, Analytics and Request logs use settled records in UTC date windows. Reports can lag settlement by a worker pass. Use Refresh for current data. Search matches provider, upstream or logical model and gateway request ID. Log details omit prompts and responses. Failed calls without usage records appear only in process metrics.

## Permissions and limitations

- JWTs are kept in sessionStorage for the tab and expire after 15 minutes. Login credentials are not saved by the app. The user directory supports creation, profile edits and enabling or disabling member dashboard access. It does not grant administrator privileges or support destructive account deletion. Only the server admin secret grants administrative access. Use key suspension or revocation to stop API access.
- GET /admin/reports/summary and /admin/reports/logs aggregate all keys. GET /me/reports/summary and /me/reports/logs are scoped on the server to the signed key. Both support days of 1, 7, 30 or 90. Logs also accept page, q and filter. Member JWTs may call /v1/models and /v1/chat/completions under their issuing key's policies.
- Admin user management uses GET and POST /admin/users and PATCH /admin/users/:id. GET and PATCH /admin/settings expose safe configuration and change the cache TTL for future entries on the current process. Set CACHE_TTL server-side for persistence. DELETE /admin/models/:name removes a custom definition. PUT supports keepCredential with a matching deployment ID on the same logical model and provider.
- Provider health shows the local circuit state, not a live provider probe. Embeddings, model availability, current billing, multi-process health, TLS and production deployment require separate validation.

## Verification

Run npm --prefix frontend run build. Follow PHASE1.md to start dedicated disposable test services on 27981 and 6398. Enable PHASE1_TEST=1 for npm test in the root. Run npm --prefix frontend run test:e2e with Edge installed or set BROWSER_CHANNEL for an installed Playwright channel. Use only isolated test services. The test runs a temporary gateway, random test database, Redis database 4, local provider and Vite preview on 5187. It checks both login roles, admin denial, responsive navigation, credential retention, users, settings, key lifecycle, model CRUD, reports, search and streaming and JSON completions. It does not use your local development data.
