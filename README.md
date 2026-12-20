# AI Gateway

AI Gateway exposes an OpenAI-compatible chat endpoint backed by Gemini, OpenAI and Groq. The Relay dashboard manages provider deployments, virtual keys, budgets and usage. Members can use their assigned key in the Playground and view their own usage.

[Open the Render deployment](https://ai-gateway-icte.onrender.com) · [Render setup](RENDER.md) · [Dashboard guide](PHASE3.md)

## Capabilities

| Area | Current implementation |
| --- | --- |
| Model routing | MongoDB-backed model registry, aliases, per-deployment pricing, priority-based fallback, round-robin within equal priorities and circuit breakers |
| Provider credentials | Shared environment credentials, encrypted deployment credentials and optional Gemini credentials scoped to a virtual key |
| Budgets and limits | Atomic MongoDB reservations, settlement against provider usage, Redis RPM, TPM and concurrent-request limits |
| Response caching | Virtual-key-scoped exact cache, distributed locking and opt-in semantic matching |
| Chat | Server-sent events by default, JSON with `stream: false`, client cancellation and provider timeouts |
| Access | Hashed virtual keys, expiry, rotation, suspension, revocation and model allowlists. Dashboard sessions use short-lived JWTs |
| Reporting | Request metadata, tokens, cost, savings against a configured baseline, cache performance, latency and request IDs |
| UI | React and Vite dashboard with admin and member views, dark and light themes, and a Playground |

## Request lifecycle

1. Express authenticates the key or member session, resolves the model and checks the key's access and limits.
2. The gateway normalizes the input and checks Redis. A cache hit avoids chat-provider spend. Semantic matching is opt-in and can incur embedding costs.
3. On a miss, MongoDB reserves an estimated amount before the provider call. The selected adapter sends the chat request and relays SSE or returns JSON.
4. The gateway reconciles the reservation with reported usage. A background worker writes the pending usage event to the reporting collection with an idempotent transaction.

MongoDB stores users, keys, the model registry, spending and usage. Redis handles response caches, distributed locks and admission limits. Provider circuits and HTTP metrics are process-local.

## Run locally

Use Node 24, Docker with Compose, and a transaction-capable MongoDB deployment. For a fresh local setup, copy `.env.example` to `.env` and configure private values. Keep the original encryption key for any database that already contains encrypted credentials.

| Variable | Purpose |
| --- | --- |
| `MONGO_URI` | MongoDB connection URI with replica-set or sharded-cluster support |
| `REDIS_URL` | Redis connection URI |
| `ADMIN_SECRET` | Admin sign-in credential |
| `JWT_SECRET` | Session signing secret of at least 32 characters |
| `ENCRYPTION_KEY` | 32 random bytes encoded as 64 hex characters |
| `GEMINI_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY` | Optional shared provider credentials |
| `EMBEDDING_API_KEY` | Optional embedding service credential for semantic caching |
| `CACHE_TTL`, `DASHBOARD_ORIGINS` | Optional cache lifetime and cross-origin dashboard configuration |

```sh
docker compose up --build
```

Open [localhost:5173](http://localhost:5173). The gateway listens at [localhost:3000](http://localhost:3000/health). Compose supplies internal MongoDB and Redis URLs. Read the [replica-set and data-preservation notes](PHASE1.md) before upgrading a running stack.

For development outside Compose, run `npm ci` and `npm --prefix frontend ci`, then start `npm start` and `npm --prefix frontend run dev` in separate terminals. Vite proxies `/api` to port 3000 by default. The backend needs accessible MongoDB and Redis services.

## First end-to-end request

1. Sign in as **Administrator** using the service's `ADMIN_SECRET`.
2. Open **Providers → Connect** or **Models → Add model**. Choose a provider and a currently available upstream model ID, set the current input and output prices per million tokens, and enter a deployment API key or use the provider's shared server credential.
3. Under **Virtual keys**, create a test key with a small budget and allow the model's canonical name. Save the generated secret when shown.
4. In a separate browser session, sign in as **Member** with that key. Open **AI Playground**, choose the model and try both response modes.
5. Refresh **Request logs** and **Analytics** after settlement. The member sees usage for the issuing key. The administrator sees all keys.

### Call the API directly

Set `GW_URL` to your gateway origin and `GW_KEY` to your virtual key in your environment. Replace `my-model` with a configured model name or alias.

```sh
curl -H "Authorization: Bearer $GW_KEY" "$GW_URL/v1/models"

curl "$GW_URL/v1/chat/completions" \
  -H "Authorization: Bearer $GW_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"my-model","messages":[{"role":"user","content":"Explain caching in one sentence."}],"stream":false}'
```

| Route | Access and purpose |
| --- | --- |
| `GET /health` | Public gateway health and Redis status |
| `POST /auth/admin`, `POST /auth/user` | Exchange an admin secret or virtual key for a dashboard JWT |
| `GET /v1/models`, `POST /v1/chat/completions` | Virtual key or member JWT. Model discovery and chat |
| `GET /me`, `GET /me/reports/{summary,logs}` | Member profile and issuing-key usage |
| `/admin/keys`, `/admin/models`, `/admin/users`, `/admin/settings` | Admin management |
| `/admin/reports/{summary,logs}`, `/admin/metrics`, `/admin/providers` | Admin reporting and operational metrics |

On Render the dashboard uses the same service origin and calls the API under `/api`. Existing integrations use `/v1` directly.

## Deploy and verify

The root Dockerfile builds both the frontend and API. The Render Blueprint uses a single public Node web service, a private Render Key Value instance and an external MongoDB Atlas connection. The [Render guide](RENDER.md) covers both the Blueprint and an existing Docker web service.

Use `/health` to check Redis and `/login` to check the dashboard. An HTTP 200 on `/health` can still report `redis: "down"`. Check the matching backend environment if sign-in fails. Keep secrets out of Git and screenshots.

## Tests and known limits

- Run `npm test` for unit tests. Set `PHASE1_TEST=1` with disposable MongoDB and Redis for all 22 backend tests. See [Phase 1](PHASE1.md) for test ports and setup.
- Run `npm --prefix frontend run build` and `npm --prefix frontend run test:e2e`. Browser tests use isolated databases and simulated provider traffic. Use `SERVE_DASHBOARD=true` to exercise same-origin hosting.
- Provider IDs, quotas and pricing depend on your accounts. Reservations estimate tokens and may differ from actual charges. Missing provider usage can be booked as an estimate and appears separately in logs.
- Model support focuses on text chat and a single choice. Accepted streams are never retried. Semantic matching can return an approximate answer and should be evaluated on your prompts.
- Redis failures bypass caching. Keys with TPM or concurrency policies reject admission when Redis is unavailable. Legacy RPM-only keys fail open.
- Session tokens expire after 15 minutes. Settings changes to cache TTL apply to future entries on the process until restart.

## Repository map

| Path | Contents |
| --- | --- |
| `src/controllers`, `src/middleware` | Chat orchestration, access control, validation, budgets and limits |
| `src/providers`, `src/routes` | Provider adapters, registry and management APIs |
| `src/cache`, `src/redis`, `src/queue`, `src/models` | Cache, Redis scripts, accounting worker and persistence |
| `frontend/` | React dashboard and browser tests |
| `test/`, `loadtest/` | Backend tests and historical load-test workload |

The change history is covered in [Phase 1 reliability](PHASE1.md), [Phase 2 gateway features](PHASE2.md) and [Phase 3 dashboard](PHASE3.md). The pre-Phase 1 measurements remain in the [historical README](https://github.com/Sunil1532/AI_Gateway/blob/75f5749/README.md).
