const { redis, isAvailable } = require('../redis/client');
const lua = require('fs').readFileSync(require.resolve('../redis/rateLimit.lua'), 'utf8');
redis.defineCommand('admit', { numberOfKeys: 3, lua });
async function rateLimit(req, res, next) {
  const k = req.virtualKey,
    b = req.body;
  const strict = k.tokensPerMinute || k.maxConcurrent;
  const offline = () => (strict ? res.status(503).json({ error: 'Limits unavailable' }) : next());
  if (!isAvailable()) return offline();
  const prefix = 'limit:{' + k.id + '}',
    id = crypto.randomUUID();
  const estimate =
    Buffer.byteLength(JSON.stringify(b)) +
    32 * b.messages.length +
    64 +
    (b.max_completion_tokens ?? b.max_tokens ?? 4096);
  req.estimatedTokens = estimate;
  const rpm = k.requestsPerMinute || 60;
  try {
    const [reason, count] = await redis.admit(
      prefix,
      prefix + ':tokens',
      prefix + ':active',
      Date.now(),
      id,
      rpm,
      k.tokensPerMinute || 0,
      k.maxConcurrent || 0,
      estimate,
    );
    res.set({
      'X-RateLimit-Limit': String(rpm),
      'X-RateLimit-Remaining': String(Math.max(0, rpm - count)),
    });
    if (reason !== 'ok')
      return res
        .set('Retry-After', '60')
        .status(429)
        .json({ error: 'Rate limit exceeded', reason, limit: rpm, windowSeconds: 60 });
    req.releaseLimit = () =>
      redis
        .eval(
          "redis.call('zrem',KEYS[1],ARGV[1]); if redis.call('hexists',KEYS[2],ARGV[1])==1 then redis.call('hset',KEYS[2],ARGV[1],ARGV[2]) end return 1",
          2,
          prefix + ':active',
          prefix + ':tokens',
          id,
          req.billedTokens ?? 0,
        )
        .catch(() => {});
  } catch {
    return offline();
  }
  next();
}
module.exports = { rateLimit };
