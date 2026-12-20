const { redis } = require('../redis/client');
const cache = require('./responseCache');
const config = require('../config');
function cosine(a, b) {
  if (!a.length || a.length !== b.length) return -1;
  let dot = 0,
    x = 0,
    y = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    x += a[i] ** 2;
    y += b[i] ** 2;
  }
  return dot / Math.sqrt(x * y);
}
async function lookup(scope, key, signal) {
  const last = scope.messages.at(-1);
  const token = process.env.EMBEDDING_API_KEY;
  if (
    !key.semanticCache ||
    !token ||
    last.role !== 'user' ||
    typeof last.content !== 'string' ||
    scope.response_format
  )
    return;
  const model = process.env.EMBEDDING_MODEL || 'text-embedding-3-small';
  const endpoint = process.env.EMBEDDING_BASE_URL || 'https://api.openai.com/v1';
  const bucket =
    'semantic:' +
    cache.buildKey(
      {
        model,
        endpoint,
        context: {
          ...scope,
          messages: [...scope.messages.slice(0, -1), { ...last, content: null }],
        },
      },
      key.id,
    );
  try {
    const res = await fetch(endpoint + '/embeddings', {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, input: last.content, encoding_format: 'float' }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return;
    }
    const vector = (await res.json()).data[0].embedding;
    if (
      !Array.isArray(vector) ||
      !vector.length ||
      vector.length > 4096 ||
      !vector.every(Number.isFinite)
    )
      return;
    let best = 0.97,
      match;
    for (const raw of await redis.lrange(bucket, 0, 31)) {
      const item = JSON.parse(raw);
      const score = cosine(vector, item.vector);
      if (score >= best) {
        best = score;
        match = item.key;
      }
    }
    return {
      hit: match && (await cache.get(match)),
      save: (cacheKey) =>
        redis
          .multi()
          .lpush(bucket, JSON.stringify({ key: cacheKey, vector }))
          .ltrim(bucket, 0, 31)
          .expire(bucket, config.redis.cacheTtlSeconds)
          .exec()
          .catch(() => {}),
    };
  } catch {
    return undefined;
  }
}
module.exports = { lookup, cosine };
