# Phase 2 backend

Use Node 24, npm ci, Redis and a transaction-capable MongoDB deployment as described in [Phase 1](PHASE1.md). The server creates an additional registry collection and indexes. Existing Gemini virtual keys and the admin bearer secret continue to work. A missing Gemini API key no longer blocks startup.

## Configuration and model management

Keep ENCRYPTION_KEY stable (32 random bytes encoded as 64 hex characters). Supply a separate random JWT_SECRET of at least 32 characters for dashboard sessions. Keep credentials out of source control. Only trusted operators should set provider base URLs. Use HTTPS outside isolated tests.

Gemini uses the existing configuration. Set OPENAI_API_KEY or GROQ_API_KEY for shared credentials. Optional OPENAI_BASE_URL and GROQ_BASE_URL default to https://api.openai.com/v1 and https://api.groq.com/openai/v1. Register deployments explicitly so rates and available models match your account. Keys with their own Gemini credential can use only Gemini deployments without a deployment-specific credential.

Send PUT /admin/models/support with an admin bearer token. This illustrative configuration uses placeholder identifiers and example prices. Replace both before sending traffic.

~~~json
{
  "aliases": ["quick"],
  "deployments": [
    {"provider":"openai","model":"primary-id","priority":0,"inputPerMillion":1000000,"outputPerMillion":4000000},
    {"provider":"groq","model":"backup-id","priority":1,"inputPerMillion":500000,"outputPerMillion":2000000}
  ]
}
~~~

Rates are positive integer microdollars per million tokens. PUT replaces all aliases and deployments. Pass apiKey inside a deployment to store an AES-256-GCM encrypted credential. Resupply it on every replacement or the deployment uses the shared environment credential. Set enabled to false to disable a deployment. GET /admin/models returns configuration, credential presence and local health without the secrets. Built-in Gemini models retain their configured rates.

GET /v1/models lists only accessible logical names and aliases. POST /v1/chat/completions accepts the same virtual key bearer token. Use stream false for JSON. Omitting stream retains the existing SSE default. The adapter sends the upstream model name. Responses may identify the upstream model. The gateway records both logical and provider model names. Text requests and a single choice remain the supported scope.

Lower priorities go first. Equal priorities rotate in process. Network errors, 408, 429 and 5xx permit up to three total attempts with 100 and 200 ms delays. The first three eligible slots can exhaust the retry budget before lower priorities. Three consecutive transient failures open the circuit for 30 seconds, then one request probes it. Response headers have a 15-second deadline when alternatives exist. The total provider deadline is 60 seconds. Accepted responses are never retried, including broken streams. A timed-out call might still incur upstream charges. Budget admission uses maximum input and output rates across eligible deployments. Settlement uses the selected rates. The first priority deployment supplies baseline pricing.

## Dashboard API

All credentials use Authorization Bearer. POST /auth/admin exchanges ADMIN_SECRET for an admin JWT. POST /auth/user exchanges an active virtual key for a member JWT. Tokens expire after 15 minutes. GET /me returns only the issuing key's limits, spending and recent usage. Revocation, expiration, suspension or rotation prevents member access. Admin JWTs or the legacy admin secret authorize /admin routes. There is no password login or refresh-token store.

- POST /admin/keys and PATCH /admin/keys/:id accept expiresAt (ISO timestamp or null), allowedModels (canonical names, empty means unrestricted), semanticCache, requestsPerMinute, tokensPerMinute and maxConcurrent. Zero disables TPM or concurrency. Restricting a logical model permits its configured fallbacks. Aliases inherit that policy.
- POST /admin/keys/:id/rotate returns the new key once. DELETE /admin/keys/:id permanently revokes it. In-flight calls can finish.
- GET /admin/metrics reports process-local HTTP counts, latency, active requests and cache hits. GET /admin/providers aggregates settled provider usage with optional from and to dates. Existing stats, timeseries, requests and key routes remain available. X-Request-ID correlates HTTP logs with gatewayRequestId on new usage records.
- Redis admits requests atomically on a rolling minute with a three-minute concurrency lease. TPM initially uses a conservative byte and output estimate, then reconciles to measured usage. Cache hits still require admission. Redis outages reject keys with TPM or concurrency policies. Legacy RPM-only keys retain Phase 1 fail-open behavior.

## Semantic caching

Enable semanticCache on a key and set EMBEDDING_API_KEY. Optional EMBEDDING_BASE_URL and EMBEDDING_MODEL default to the OpenAI v1 endpoint and text-embedding-3-small. On eligible exact misses the final user text is sent to that service. Embedding charges are separate from chat accounting. Obtain permission before enabling this data flow.

Redis stores up to 32 vectors and exact-cache pointers per context. The scope includes the virtual key, credential version, logical model, deployment IDs, generation options and all earlier messages. Supply distinct user values or separate keys for different end users. Cosine similarity of at least 0.97 allows reuse. Approximate matches can be wrong, particularly for numbers or negations. Keep this disabled for sensitive or precision-critical requests. Tools, structured response formats and non-text final messages bypass semantic matching. Embedding failures fall back to normal chat.

## Verification

Run npm test for unit tests. Follow the disposable-container instructions in PHASE1.md and set PHASE1_TEST=1 for integration coverage. Tests simulate all provider traffic. Before rollout verify actual model availability, unsupported parameters, token caps, streaming usage fields, rate-limit behavior, pricing including cached or reasoning tokens, and embedding quality on representative prompts. Health, balancing and HTTP counters reset per process. Multi-instance failover, production load and live billing have not been validated.

Contracts consulted include [Gemini compatibility](https://ai.google.dev/gemini-api/docs/openai), [Groq](https://console.groq.com/docs/api-reference), [OpenAI chat](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create), [embeddings](https://platform.openai.com/docs/api-reference/embeddings/create) and [models](https://platform.openai.com/docs/api-reference/models/list).
