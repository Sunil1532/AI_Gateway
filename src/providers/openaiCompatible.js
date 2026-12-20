const config = require('../config');
const { decrypt } = require('../utils/crypto');
const { setTimeout: delay } = require('node:timers/promises');

class ChatAdapter {
  constructor(base, key) {
    this.base = base;
    this.key = key;
  }
  payload(body, model) {
    const { max_tokens, stream_options, ...rest } = body;
    const stream = body.stream !== false;
    return {
      ...rest,
      model,
      stream,
      max_completion_tokens: body.max_completion_tokens ?? max_tokens,
      ...(stream && { stream_options: { include_usage: true } }),
    };
  }
  send(body, d, signal) {
    return fetch(this.base + '/chat/completions', {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: {
        Authorization: 'Bearer ' + (d.secret ? decrypt(d.secret) : this.key),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(this.payload(body, d.model)),
    });
  }
  usage(data) {
    return data.usage;
  }
}
class Gemini extends ChatAdapter {
  payload(body, model) {
    const p = super.payload(body, model);
    p.max_tokens = p.max_completion_tokens;
    delete p.max_completion_tokens;
    return p;
  }
}
class Groq extends ChatAdapter {
  usage(data) {
    return data.usage || data.x_groq?.usage;
  }
}
function adapters(byok) {
  return {
    gemini: new Gemini(config.provider.baseUrl, byok || config.provider.apiKey),
    openai: new ChatAdapter(
      process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
      process.env.OPENAI_API_KEY,
    ),
    groq: new Groq(
      process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1',
      process.env.GROQ_API_KEY,
    ),
  };
}
const states = new Map();
const cursors = new Map();
function health(id) {
  if (!states.has(id)) states.set(id, { failures: 0, until: 0, probe: false });
  return states.get(id);
}
async function dispatch(targets, body, signal, byok) {
  const clients = adapters(byok);
  const eligible = targets.filter(
    (d) => health(d.id).until <= Date.now() && (d.secret || clients[d.provider].key),
  );
  const order = [];
  for (const priority of [...new Set(eligible.map((d) => d.priority))].sort((a, b) => a - b)) {
    const pool = eligible.filter((d) => d.priority === priority);
    const group = targets[0].id + ':' + priority;
    const offset = (cursors.get(group) || 0) % pool.length;
    cursors.set(group, offset + 1);
    order.push(...pool.slice(offset), ...pool.slice(0, offset));
  }

  for (let i = 0; i < 3 && order.length; i++) {
    const d = order[i % order.length],
      state = health(d.id);
    if (state.until > Date.now() || state.probe) continue;
    if (i) await delay(100 * 2 ** (i - 1), undefined, { signal });
    signal.throwIfAborted();
    if (state.until > Date.now() || state.probe) continue;
    state.probe = !!state.until;
    // Bound time to response headers without cutting off an accepted stream.
    const attempt = new AbortController();
    const timer = setTimeout(() => attempt.abort(), order.length > 1 ? 15000 : 60000);
    try {
      const adapter = clients[d.provider];
      const response = await adapter.send(body, d, AbortSignal.any([signal, attempt.signal]));
      if (response.status !== 429 && response.status !== 408 && response.status < 500) {
        state.failures = state.until = 0;
        return { response, d, adapter };
      }
      await response.body?.cancel();
    } catch (err) {
      signal.throwIfAborted();
    } finally {
      clearTimeout(timer);
      state.probe = false;
    }
    if (++state.failures >= 3) state.until = Date.now() + 30000;
  }
  throw Object.assign(Error('No available deployment'), { status: order.length ? 502 : 503 });
}
module.exports = { adapters, dispatch, health };
