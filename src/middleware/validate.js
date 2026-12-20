const { pricing } = require('../config');
const text = (s) => typeof s === 'string' && !!s.trim();
const validLimit = (n) => Number.isInteger(n) && n > 0 && n <= 65536;
const reject = (next) => next(Object.assign(new Error('Invalid request'), { status: 400 }));

function chat(req, res, next) {
  const b = req.body;
  if (
    !b ||
    !text(b.model) ||
    b.model.length > 128 ||
    (req.catalog ? !req.entry : !Object.hasOwn(pricing, b.model)) ||
    !Array.isArray(b.messages) ||
    !b.messages.length ||
    !b.messages.every(
      (m) =>
        m &&
        ['developer', 'system', 'user', 'assistant', 'tool', 'function'].includes(m.role) &&
        (text(m.content) ||
          (m.role === 'assistant' && Array.isArray(m.tool_calls)) ||
          (Array.isArray(m.content) &&
            m.content.length &&
            m.content.every((p) => p?.type === 'text' && text(p.text)))),
    ) ||
    (b.max_tokens !== undefined && !validLimit(b.max_tokens)) ||
    (b.max_completion_tokens !== undefined && !validLimit(b.max_completion_tokens)) ||
    (b.max_tokens && b.max_completion_tokens) ||
    (b.n !== undefined && b.n !== 1) ||
    (b.temperature !== undefined &&
      !(Number.isFinite(b.temperature) && b.temperature >= 0 && b.temperature <= 2)) ||
    (b.top_p !== undefined && !(Number.isFinite(b.top_p) && b.top_p >= 0 && b.top_p <= 1)) ||
    (b.model_override !== undefined && typeof b.model_override !== 'boolean') ||
    (b.stream !== undefined && typeof b.stream !== 'boolean') ||
    b.extra_body !== undefined ||
    b.modalities !== undefined ||
    b.audio !== undefined
  )
    return reject(next);
  next();
}

function admin(req, res, next) {
  const q = req.query;
  if (
    (q.keyId !== undefined && !/^[a-f0-9]{24}$/i.test(q.keyId)) ||
    [q.from, q.to].some((d) => d !== undefined && !Number.isFinite(Date.parse(d))) ||
    [q.page, q.limit].some((n) => n !== undefined && !(Number.isSafeInteger(+n) && +n > 0))
  )
    return reject(next);
  if (req.path.endsWith('/rotate')) return next();
  if (!['POST', 'PATCH'].includes(req.method)) return next();
  const b = req.body;
  if (
    b &&
    ['budgetUsd', 'requestsPerMinute'].some(
      (k) => b[k] !== undefined && typeof b[k] !== 'number' && !text(b[k]),
    )
  )
    return reject(next);
  if (
    !b ||
    typeof b !== 'object' ||
    Array.isArray(b) ||
    ['name', 'keyName', 'email', 'providerApiKey'].some((k) => b[k] !== undefined && !text(b[k])) ||
    (b.period !== undefined && !['daily', 'monthly', 'lifetime'].includes(b.period)) ||
    (b.requestsPerMinute !== undefined &&
      !(Number.isSafeInteger(+b.requestsPerMinute) && +b.requestsPerMinute > 0)) ||
    (b.budgetUsd !== undefined &&
      !(Number.isSafeInteger(Math.round(+b.budgetUsd * 1e6)) && +b.budgetUsd >= 0))
  )
    return reject(next);
  next();
}
module.exports = { chat, admin };
