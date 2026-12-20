process.env.REDIS_URL = 'redis://127.0.0.1:6398';
process.env.GEMINI_API_KEY = 'fixture';
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Key = require('../src/models/virtualKey.model');
const budget = require('../src/middleware/budget.middleware');
const model = 'gemini-3.6-flash';
const body = () => ({ model, messages: [], max_tokens: 100 });
const integration = process.env.PHASE1_TEST ? test : test.skip;
async function fixture(t) {
  await mongoose.connect(
    'mongodb://127.0.0.1:27981/test_' + crypto.randomUUID() + '?directConnection=true',
  );
  t.after(() => mongoose.disconnect());
  return Key.create({
    userId: new mongoose.Types.ObjectId(),
    name: 'test',
    keyPrefix: 'fixture',
    keyHash: crypto.randomUUID(),
    budgetLimitMicros: 600,
  });
}

integration('only one concurrent reservation fits', async (t) => {
  const key = await fixture(t);
  const holds = await Promise.all(Array.from({ length: 20 }, () => budget.reserve(key, body())));
  assert.equal(holds.filter(Boolean).length, 1);
  assert.equal((await Key.findById(key.id)).reservedMicros, holds.find(Boolean).amount);
});
integration('settlement refunds unused funds once and rejection releases funds', async (t) => {
  const key = await fixture(t);
  const hold = await budget.reserve(key, body());
  const charge = { costMicros: 20, totalTokens: 8 };
  await Promise.all([1, 2].map(() => budget.settle(key.id, hold, charge)));
  await budget.settle(key.id, await budget.reserve(key, body()), null);
  const after = await Key.findById(key.id).select('+pendingUsage');
  assert.deepEqual(
    [after.spentMicros, after.tokensUsed, after.reservedMicros, after.pendingUsage.length],
    [20, 8, 0, 1],
  );
});
integration('waiter receives filled cache and stale owner cannot unlock successor', async (t) => {
  process.env.REDIS_URL = 'redis://127.0.0.1:6398';
  require('../src/config').redis.url = process.env.REDIS_URL;
  const { redis } = require('../src/redis/client');
  t.after(() => redis.disconnect());
  await require('node:events').once(redis, 'ready');
  const cache = require('../src/cache/responseCache');
  const key = crypto.randomUUID();
  const signal = AbortSignal.timeout(3000);
  const first = await cache.acquire(key, signal);
  const second = cache.acquire(key, signal);
  await new Promise((resolve) => setTimeout(resolve, 30));
  await cache.set(key, { content: 'ok' });
  await redis.set('lock:' + key, 'next', 'EX', 5);
  await first.release();
  assert.equal(await redis.get('lock:' + key), 'next');
  assert.equal((await second).hit.content, 'ok');
});

test('virtual keys have isolated cache namespaces', () => {
  const { buildKey } = require('../src/cache/responseCache');
  assert.notEqual(buildKey(body(), 'a'), buildKey(body(), 'b'));
  require('../src/redis/client').redis.disconnect();
});

test('nested parameter order is stable and values matter', () => {
  const key = (params) =>
    require('../src/cache/responseCache').buildKey({ ...body(), params }, 'a');
  assert.equal(key({ a: 1, b: 2 }), key({ b: 2, a: 1 }));
  assert.notEqual(key({ stop: ['x'] }), key({ stop: ['y'] }));
});
integration('failed writes remain pending for the next worker', async (t) => {
  const key = await fixture(t);
  const queue = require('../src/queue/usageQueue');
  const Log = require('../src/models/usageLog.model');
  const hold = await budget.reserve(key, body());
  await budget.settle(key.id, hold, {
    virtualKeyId: key._id,
    eventId: hold.id,
    requestedModel: model,
    costMicros: 3,
    totalTokens: 1,
  });
  const fail = t.mock.method(Log, 'updateOne', async () => {
    throw Error('offline');
  });
  await queue.drain();
  fail.mock.restore();
  await queue.drain();
  assert.equal(await Log.countDocuments(), 1);
  assert.equal((await Key.findById(key.id)).spentMicros, 3);
});

integration('concurrent log delivery is idempotent', async (t) => {
  const key = await fixture(t);
  const { persist } = require('../src/queue/usageQueue');
  const Log = require('../src/models/usageLog.model');
  await Log.createIndexes();
  const record = { virtualKeyId: key._id, eventId: crypto.randomUUID(), requestedModel: model };
  await Promise.all([persist(record), persist(record)]);
  assert.equal(await Log.countDocuments(), 1);
});

integration('transaction rolls back a log if pending removal fails', async (t) => {
  const key = await fixture(t);
  const Log = require('../src/models/usageLog.model');
  await Log.createIndexes();
  t.mock.method(Key, 'updateOne', async () => {
    throw Error('forced failure');
  });
  await assert.rejects(
    require('../src/queue/usageQueue').persist({
      virtualKeyId: key._id,
      eventId: crypto.randomUUID(),
      requestedModel: model,
    }),
    /forced failure/,
  );
  assert.equal(await Log.countDocuments(), 0);
});
integration('legacy reader uses an independent connection', async (t) => {
  const key = await fixture(t);
  const { redis } = require('../src/redis/client');
  await connectRedis(redis);
  t.after(() => redis.disconnect());
  const abort = new AbortController();
  await redis.xadd(
    'usage:stream',
    '*',
    'data',
    JSON.stringify({
      virtualKeyId: key.id,
      requestedModel: model,
      costMicros: 7,
      totalTokens: 3,
    }),
  );
  const duplicate = t.mock.method(redis, 'duplicate');
  const task = require('../src/queue/legacy').runLegacy(abort.signal);
  try {
    for (let i = 0; i < 40 && !(await Key.findById(key.id)).spentMicros; i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(duplicate.mock.callCount(), 1);
    assert.equal(await redis.ping(), 'PONG');
    assert.equal((await Key.findById(key.id)).spentMicros, 7);
  } finally {
    abort.abort();
    await task;
  }
});

test('invalid caps, messages and models are rejected and errors are redacted', () => {
  const { chat } = require('../src/middleware/validate');
  const good = { ...body(), messages: [{ role: 'user', content: 'hi' }] };
  chat({ body: good }, null, (err) => assert.ifError(err));
  for (const bad of [{ max_tokens: -1 }, { model: 'unknown' }, { messages: [null] }, { n: 2 }])
    chat({ body: { ...good, ...bad } }, null, (err) => assert.equal(err.status, 400));
  require('../src/middleware/errorHandler')(
    new Error('private'),
    {},
    {
      status(n) {
        assert.equal(n, 500);
        return this;
      },
      json(obj) {
        assert.equal(obj.error, 'Internal server error');
      },
    },
  );
});

test('provider signal ends on timeout or client close', async () => {
  const { providerSignal } = require('../src/providers/geminiProvider');
  const client = new AbortController();
  const timeout = providerSignal(client.signal, 5);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(timeout.reason.name, 'TimeoutError');
  const pending = providerSignal(client.signal);
  client.abort();
  assert.ok(pending.aborted);
});

integration('server closes connections and repeated shutdown is safe', async () => {
  const { redis } = require('../src/redis/client');
  await connectRedis(redis);
  const { server, stop } = await require('../src/server').start(
    'mongodb://127.0.0.1:27981/test_' + crypto.randomUUID() + '?directConnection=true',
    0,
  );
  try {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/health');
    assert.equal(res.status, 200);
  } finally {
    await Promise.all([stop(), stop()]);
  }
  assert.equal(server.listening, false);
  assert.equal(mongoose.connection.readyState, 0);
});

test('split UTF-8, CRLF, multiline SSE, final fragment and backpressure', async () => {
  const res = new (require('node:events').EventEmitter)();
  const bytes = Buffer.from('data: ??\r\ndata: two\r\n\r\ndata: [DONE]');
  let blocked = false;
  res.write = () => {
    assert.ok(!blocked);
    blocked = true;
    setImmediate(() => {
      blocked = false;
      res.emit('drain');
    });
    return false;
  };
  const events = [];
  await require('../src/utils/sse').relay(
    [...bytes].map((n) => Buffer.from([n])),
    res,
    AbortSignal.timeout(1000),
    (data) => events.push(data),
  );
  assert.deepEqual(events, ['??\ntwo', '[DONE]']);
});

test('hidden reasoning, missing totals, invalid usage and single rounding', () => {
  const cost = (usage) => require('../src/utils/cost').calculateCost(model, usage);
  assert.equal(
    cost({ prompt_tokens: 8, completion_tokens: 7, total_tokens: 676 }).costMicros,
    2511,
  );
  assert.equal(cost({ prompt_tokens: 3, completion_tokens: 1 }).costMicros, 6);
  assert.equal(cost({ prompt_tokens: 3, total_tokens: 2 }).totalTokens, 0);
  assert.equal(cost({ prompt_tokens: -1, completion_tokens: 8 }).totalTokens, 0);
});

integration('late settlement cannot consume a new period', async (t) => {
  const key = await fixture(t);
  const hold = await budget.reserve(key, body());
  await Key.updateOne({ _id: key.id }, { $set: { period: 'daily', periodStart: new Date(0) } });
  const fresh = await Key.findById(key.id);
  const current = await budget.reserve(fresh, body());
  await budget.settle(key.id, hold, { costMicros: 99, totalTokens: 10 });
  const after = await Key.findById(key.id);
  assert.equal(after.spentMicros, 0);
  assert.equal(after.reservedMicros, current.amount);
});

integration(
  'HTTP chat coalesces concurrent misses, isolates keys and reconciles actual usage',
  async (t) => {
    let calls = 0;
    const upstream = require('node:http')
      .createServer(async (req, res) => {
        let raw = '';
        for await (const part of req) raw += part;
        const input = JSON.parse(raw);
        calls++;
        if (input.messages[0].content === 'reject') return res.writeHead(400).end('private');
        await new Promise((resolve) => setTimeout(resolve, 60));
        const data = {
          id: 'same-provider-id',
          choices: [{ delta: { content: 'Hello' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 12 },
        };
        res.end('data: ' + JSON.stringify(data) + '\r\n\r\ndata: [DONE]\r\n\r\n');
      })
      .listen(0, '127.0.0.1');
    await require('node:events').once(upstream, 'listening');
    t.after(() => upstream.close());
    const config = require('../src/config');
    config.provider.baseUrl = 'http://127.0.0.1:' + upstream.address().port;
    const { redis } = require('../src/redis/client');
    await connectRedis(redis);
    const { server, stop } = await require('../src/server').start(
      'mongodb://127.0.0.1:27981/test_' + crypto.randomUUID() + '?directConnection=true',
      0,
    );
    t.after(stop);
    config.admin.secret = 'test-admin';
    const onboard = await fetch('http://127.0.0.1:' + server.address().port + '/admin/keys', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'fixture@example.test', keyName: 'demo', budgetUsd: 3 }),
    });
    assert.equal(onboard.status, 201);
    assert.ok((await onboard.json()).key);
    const keys = await Promise.all(
      ['one', 'two'].map((secret) =>
        Key.create({
          name: secret,
          keyPrefix: 'test',
          userId: new mongoose.Types.ObjectId(),
          keyHash: require('../src/utils/keys').hashKey(secret),
          budgetLimitMicros: 1000,
        }),
      ),
    );
    const send = async (secret, content = 'hi') => {
      const response = await fetch(
        'http://127.0.0.1:' + server.address().port + '/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...body(),
            model_override: false,
            messages: [{ role: 'user', content }],
          }),
        },
      );
      return {
        status: response.status,
        cache: response.headers.get('x-cache'),
        text: await response.text(),
      };
    };
    const replies = await Promise.all(Array.from({ length: 8 }, () => send('one')));
    assert.equal(calls, 1);
    assert.ok(replies.every((r) => r.text.includes('[DONE]')));
    assert.equal(replies.filter((r) => r.cache === 'HIT').length, 7);
    assert.equal((await send('two')).cache, 'MISS');
    const rejected = await send('one', 'reject');
    assert.equal(rejected.status, 400);
    assert.ok(!rejected.text.includes('private'));
    await require('../src/queue/usageQueue').drain();
    const key = await Key.findById(keys[0].id);
    assert.deepEqual([key.spentMicros, key.tokensUsed, key.reservedMicros], [21, 12, 0]);
    assert.equal(await require('../src/models/usageLog.model').countDocuments(), 9);
  },
);

integration('abandoned holds become estimated charges only once', async (t) => {
  const key = await fixture(t);
  const hold = await budget.reserve(key, body());
  await Key.updateOne({ _id: key.id }, { $set: { 'holds.0.at': new Date(0) } });
  const queue = require('../src/queue/usageQueue');
  await queue.drain();
  await queue.drain();
  const log = await require('../src/models/usageLog.model').findOne();
  assert.ok(log.estimated);
  const after = await Key.findById(key.id);
  assert.deepEqual([after.spentMicros, after.reservedMicros], [hold.amount, 0]);
});

test('adapters, priority fallback and circuit opening', async (t) => {
  const { adapters, dispatch, health } = require('../src/providers/openaiCompatible');
  process.env.OPENAI_API_KEY = process.env.GROQ_API_KEY = 'fixture';
  const a = adapters();
  assert.equal(a.openai.payload(body(), 'a').max_completion_tokens, 100);
  assert.equal(a.groq.usage({ x_groq: { usage: { total_tokens: 7 } } }).total_tokens, 7);
  const targets = ['openai', 'groq'].map((provider, priority) => ({
    provider,
    priority,
    id: provider,
    model: 'test',
  }));
  let count = 0;
  t.mock.method(global, 'fetch', async (url) => {
    if (url.includes('groq')) return new Response('{}');
    count++;
    return new Response('', { status: 503 });
  });
  for (let i = 0; i < 4; i++)
    assert.equal((await dispatch(targets, body(), AbortSignal.timeout(2000))).d.provider, 'groq');
  assert.equal(count, 3);
  assert.ok(health('openai').until > Date.now());
});

integration('atomic limits enforce concurrency, tokens and RPM', async (t) => {
  const { redis } = require('../src/redis/client');
  await connectRedis(redis);
  t.after(async () => {
    const done = require('node:events').once(redis, 'end');
    redis.disconnect();
    await done;
  });
  require('../src/middleware/rateLimit.middleware');
  const p = crypto.randomUUID();
  const call = (id, n) => redis.admit(p, p + 't', p + 'a', Date.now(), id, 2, 100, 1, n);
  assert.equal((await call('a', 70))[0], 'ok');
  assert.equal((await call('b', 10))[0], 'concurrency');
  await redis.zrem(p + 'a', 'a');
  assert.equal((await call('b', 40))[0], 'tpm');
  assert.equal((await call('b', 30))[0], 'ok');
  assert.equal((await call('c', 1))[0], 'rpm');
});

integration('semantic hits require matching tenant and conversation context', async (t) => {
  const { redis } = require('../src/redis/client');
  await connectRedis(redis);
  t.after(async () => {
    const done = require('node:events').once(redis, 'end');
    redis.disconnect();
    await done;
  });
  const { lookup } = require('../src/cache/semantic');
  process.env.EMBEDDING_API_KEY = 'test';
  t.mock.method(global, 'fetch', async () => Response.json({ data: [{ embedding: [0, 1] }] }));
  const tenant = { id: crypto.randomUUID(), semanticCache: true };
  const find = (k, system, text) =>
    lookup(
      {
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: text },
        ],
      },
      k,
      AbortSignal.timeout(1000),
    );
  const ref = crypto.randomUUID();
  await require('../src/cache/responseCache').set(ref, { content: 'ok' });
  await (await find(tenant, 'a', 'hello')).save(ref);
  assert.equal((await find(tenant, 'a', 'hi')).hit.content, 'ok');
  assert.ok(!(await find(tenant, 'b', 'hi')).hit);
  assert.ok(!(await find({ ...tenant, id: 'other' }, 'a', 'hi')).hit);
});

async function connectRedis(redis) {
  if (redis.status === 'end') return redis.connect();
  if (redis.status !== 'ready') await require('node:events').once(redis, 'ready');
}

integration(
  'dashboard roles, encrypted deployment, aliases, JSON, ACLs and key lifecycle',
  async (t) => {
    const { redis } = require('../src/redis/client');
    await connectRedis(redis);
    const config = require('../src/config');
    config.security.encryptionKey = 'ad'.repeat(32);
    config.admin.secret = 'bootstrap';
    process.env.JWT_SECRET = 'fixture-'.repeat(6);
    let received;
    const provider = require('node:http')
      .createServer(async (req, res) => {
        let raw = '';
        for await (const chunk of req) raw += chunk;
        received = { auth: req.headers.authorization, body: JSON.parse(raw) };
        res.end(
          JSON.stringify({
            id: 'test',
            model: 'upstream',
            choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
          }),
        );
      })
      .listen(0, '127.0.0.1');
    await require('node:events').once(provider, 'listening');
    t.after(() => provider.close());
    process.env.OPENAI_BASE_URL = 'http://127.0.0.1:' + provider.address().port + '/v1';
    const { server, stop } = await require('../src/server').start(
      'mongodb://127.0.0.1:27981/test_' + crypto.randomUUID() + '?directConnection=true',
      0,
    );
    t.after(stop);
    const api = async (path, token, method = 'GET', data) => {
      const r = await fetch('http://127.0.0.1:' + server.address().port + path, {
        method,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      assert.ok(r.headers.get('x-request-id'));
      return { status: r.status, data: await r.json() };
    };
    const admin = (await api('/auth/admin', 'bootstrap', 'POST')).data.token;
    const modelConfig = {
      aliases: ['fast'],
      deployments: [
        {
          provider: 'openai',
          model: 'upstream',
          apiKey: 'only-for-test',
          inputPerMillion: 1000000,
          outputPerMillion: 2000000,
        },
      ],
    };
    assert.equal((await api('/admin/models/main', admin, 'PUT', modelConfig)).status, 200);
    const stored = await require('../src/routes/registry').Registry.findOne();
    assert.ok(
      stored.deployments[0].secret && !stored.deployments[0].secret.includes('only-for-test'),
    );
    assert.ok(
      !JSON.stringify((await api('/admin/models', admin)).data).includes(
        stored.deployments[0].secret,
      ),
    );
    const { key, keyId } = (
      await api('/admin/keys', admin, 'POST', {
        email: 'person@example.test',
        keyName: 'test',
        budgetUsd: 1,
        allowedModels: ['main'],
      })
    ).data;
    const user = (await api('/auth/user', key, 'POST')).data.token;
    assert.equal((await api('/admin/metrics', user)).status, 403);
    assert.equal((await api('/admin/metrics', admin)).status, 200);
    assert.equal((await api('/me', user)).status, 200);
    assert.deepEqual(
      (await api('/v1/models', key)).data.data.map((m) => m.id),
      ['main', 'fast'],
    );
    const chat = (name) =>
      api('/v1/chat/completions', key, 'POST', {
        model: name,
        messages: [{ role: 'user', content: 'test' }],
        stream: false,
      });
    assert.equal((await chat(model)).status, 400);
    assert.equal((await chat('fast')).data.choices[0].message.content, 'ok');
    assert.equal(received.auth, 'Bearer only-for-test');
    assert.equal(received.body.model, 'upstream');
    assert.equal(received.body.stream, false);
    assert.equal((await chat('fast')).status, 200);
    assert.equal((await Key.findById(keyId)).spentMicros, 9);
    const url = '/admin/keys/' + keyId;
    const rotated = (await api(url + '/rotate', admin, 'POST')).data.key;
    assert.equal((await api('/me', user)).status, 401);
    assert.equal((await api('/v1/models', key)).status, 401);
    assert.equal((await api('/v1/models', rotated)).status, 200);
    await api(url, admin, 'PATCH', { expiresAt: new Date(0).toISOString() });
    assert.equal((await api('/v1/models', rotated)).status, 401);
    await api(url, admin, 'PATCH', { expiresAt: null });
    await api(url, admin, 'DELETE');
    assert.equal((await api('/v1/models', rotated)).status, 401);
  },
);

test('balanced pools rotate independently and transient errors stop after three attempts', async (t) => {
  const { dispatch } = require('../src/providers/openaiCompatible');
  const targets = ['one', 'two'].map((id) => ({ provider: 'gemini', model: id, id, priority: 0 }));
  const signal = AbortSignal.timeout(3000);
  let status = 200;
  const mock = t.mock.method(global, 'fetch', async () => new Response('', { status }));
  assert.equal((await dispatch(targets, body(), signal)).d.id, 'one');
  await dispatch([{ ...targets[0], id: 'other' }], body(), signal);
  assert.equal((await dispatch(targets, body(), signal)).d.id, 'two');
  status = 400;
  assert.equal((await dispatch(targets, body(), signal)).response.status, 400);
  status = 429;
  await assert.rejects(dispatch(targets, body(), signal), { status: 502 });
  assert.equal(mock.mock.callCount(), 7);
});
