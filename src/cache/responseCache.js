const crypto = require('crypto');
const { redis, isAvailable } = require('../redis/client');
const config = require('../config/index');

function isCacheable(body) {
  const temp = body.temperature;
  return !body.tools && !body.functions && (temp === undefined || temp === 0);
}

function buildKey(body, tenant) {
  if (!tenant) throw new Error('Missing tenant');
  const material = JSON.stringify([config.provider.baseUrl, body], (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, value[k]]),
    );
  });

  const hash = crypto.createHash('sha256').update(material).digest('hex');
  return `cache:v2:${tenant}:${hash}`;
}

async function get(key) {
  if (!isAvailable()) return null;

  try {
    const raw = await redis.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    console.warn('Cache read failed:', err.message);
    return null;
  }
}

async function set(key, value) {
  if (!isAvailable()) return;

  try {
    await redis.setex(key, config.redis.cacheTtlSeconds, JSON.stringify(value));
  } catch (err) {
    console.warn('Cache write failed:', err.message);
  }
}

const { setTimeout: delay } = require('node:timers/promises');
async function acquire(key, signal) {
  const owner = crypto.randomUUID();
  const lock = 'lock:' + key;
  const deadline = Date.now() + 65000;
  while (isAvailable()) {
    signal.throwIfAborted();
    const hit = await get(key);
    if (hit) return { hit };
    try {
      if (await redis.set(lock, owner, 'PX', 75000, 'NX')) {
        // A writer may have finished between GET and SET.
        return {
          hit: await get(key),
          release: () =>
            redis
              .eval(
                "if redis.call('get',KEYS[1]) == ARGV[1] then return redis.call('del',KEYS[1]) end return 0",
                1,
                lock,
                owner,
              )
              .catch(() => {}),
        };
      }
    } catch {
      return {};
    }
    if (Date.now() > deadline) throw Object.assign(new Error('Cache busy'), { status: 503 });
    await delay(80 + Math.random() * 100, undefined, { signal });
  }
  return {};
}
module.exports = { isCacheable, buildKey, get, set, acquire };
