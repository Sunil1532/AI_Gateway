# Phase 1 reliability guide

## Upgrade

Use Node 24. Transactions require a MongoDB replica set or sharded cluster. The Compose file starts a single voting member named mongodb:27017 in rs0. This enables transactions but offers no failover. The health check initializes only an uninitialized replica set. Existing deployments with their own replica set should keep that configuration.

Back up the existing database and verify MongoDB version compatibility before restarting Compose. Keep the original project name and mongo-data volume. Do not reseed an existing database. Keep the existing environment variables. Compose supplies the internal MongoDB URI. A Node process outside Docker connecting to this one member can use mongodb://127.0.0.1:27017/ai_gateway?directConnection=true&replicaSet=rs0.

Stop old writers and drain legacy usage before switching versions. The separate Redis reader imports unread usage:stream entries and retries its own pending entries. Inspect XPENDING usage:stream usage-writers before upgrading. Older pending entries may already have affected spending. Compare them with existing logs and counters before any manual replay. The old format has no reliable delivery ID. Never run mixed worker versions.

## Request lifecycle

1. Authenticate, validate, rate-limit, normalize messages and choose a model. Send text requests for one choice using a model in src/config/index.js. Maintain prices there, in microdollars per million tokens.
2. A Redis hit costs zero and can succeed even at the budget limit. A miss acquires a 75-second lease per virtual key and canonical request. Waiters poll for up to 65 seconds. Redis downtime bypasses rate limiting and caching. The MongoDB budget guard stays active.
3. MongoDB admits a miss only when spending plus open reservations plus the new estimate fits. The estimate allows for UTF-8 bytes and message framing. The provider receives an output cap of 4096 by default, or the supplied max_tokens or max_completion_tokens up to 65536. Input tokenization and provider-side reasoning can differ from the estimate. Actual costs above a hold are recorded in full and can exceed the budget. No local estimate guarantees an invoice ceiling.
4. The provider has 60 seconds. A rejection or failure before successful headers releases the hold. After acceptance, reported total minus prompt includes hidden generation. Without total, completion is the fallback. Missing or inconsistent usage after acceptance charges the reservation with estimated=true and zero measured tokens. A crash leaves a hold that becomes an estimated charge after three minutes, even if the provider never received the call. Review estimates against provider invoices. Period rollover keeps late charges in history only.
5. The key stores the counter update and pending log in one write. Removing a unique hold prevents double spending. A worker retries every second, upserting by eventId and removing pending work in one transaction. HTTP retries are separate requests. At 2000 pending records or 500 open holds, new billable work pauses to bound document growth. Monitor worker warnings and database availability. Admin request history can lag current key balances.
6. Shutdown stops admission, allows 15 seconds for connections, waits for settlement and closes workers and databases. The process has a 30-second shutdown deadline.

## Tests in PowerShell

Run npm ci and npm test for local unit checks. Integration tests use only the following dedicated localhost ports. Use fresh disposable containers with no application volumes. The HTTP provider is a local test server.

~~~powershell
docker run --rm -d --name gateway-phase1-mongo -p 127.0.0.1:27981:27981 mongo:latest --port 27981 --replSet test
docker run --rm -d --name gateway-phase1-redis -p 127.0.0.1:6398:6379 redis:alpine
docker exec gateway-phase1-mongo mongosh --port 27981 --quiet --eval 'rs.initiate()'
# Wait until this prints true
docker exec gateway-phase1-mongo mongosh --port 27981 --quiet --eval 'db.hello().isWritablePrimary'
$env:PHASE1_TEST = '1'
npm test
Remove-Item Env:PHASE1_TEST
docker stop gateway-phase1-redis gateway-phase1-mongo
~~~

The suite uses random test databases. It never uses the application MONGO_URI. The legacy stream test requires an isolated Redis instance.
