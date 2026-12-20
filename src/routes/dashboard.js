const express = require('express');
const User = require('../models/user.model');
const Log = require('../models/usageLog.model');
const config = require('../config');
const admin = express.Router(),
  reports = express.Router();

admin.get('/users', async (req, res) => res.json(await User.find().sort({ createdAt: -1 }).lean()));
function profile(body) {
  const { name, email, dashboardAccess = true } = body;
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    typeof email !== 'string' ||
    !/^\S+@\S+\.\S+$/.test(email) ||
    typeof dashboardAccess !== 'boolean'
  )
    throw Object.assign(Error(), { status: 400 });
  return { name, email, dashboardAccess };
}
admin.post('/users', async (req, res) =>
  res.status(201).json(await User.create(profile(req.body))),
);
admin.patch('/users/:id', async (req, res) => {
  const user = await User.findByIdAndUpdate(
    req.params.id,
    { $set: profile(req.body) },
    { returnDocument: 'after', runValidators: true },
  );
  if (!user) return res.sendStatus(404);
  res.json(user);
});
admin.get('/settings', (req, res) =>
  res.json({
    cacheTtlSeconds: config.redis.cacheTtlSeconds,
    embedding: !!process.env.EMBEDDING_API_KEY,
    encryption: !!config.security.encryptionKey,
    providers: Object.entries(require('../providers/openaiCompatible').adapters()).map(
      ([name, a]) => ({ name, configured: !!a.key }),
    ),
    pricing: config.pricing,
  }),
);
admin.patch('/settings', (req, res) => {
  const ttl = req.body.cacheTtlSeconds;
  if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > 604800)
    return res.status(400).json({ error: 'Invalid cache lifetime' });
  config.redis.cacheTtlSeconds = ttl;
  res.json({ cacheTtlSeconds: ttl });
});

reports.use((req, res, next) => {
  const days = Number(req.query.days || 7);
  if (![1, 7, 30, 90].includes(days)) return res.sendStatus(400);
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - days + 1);
  req.match = { createdAt: { $gte: date } };
  if (req.virtualKey) req.match.virtualKeyId = req.virtualKey._id;
  next();
});
reports.get('/summary', async (req, res) => {
  const group = (_id) => [
    {
      $group: {
        _id,
        requests: { $sum: 1 },
        tokens: { $sum: '$totalTokens' },
        cost: { $sum: '$costMicros' },
        baseline: { $sum: '$baselineCostMicros' },
        latency: { $avg: '$latencyMs' },
        hits: { $sum: { $cond: ['$cacheHit', 1, 0] } },
        semantic: { $sum: { $cond: ['$semanticHit', 1, 0] } },
      },
    },
    { $sort: { requests: -1 } },
  ];
  const [result] = await Log.aggregate([
    { $match: req.match },
    {
      $facet: {
        total: group(null),
        days: group({ $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }),
        models: group('$resolvedModel'),
        providers: group({
          $cond: ['$cacheHit', 'Cache', { $ifNull: ['$provider', 'Unattributed'] }],
        }),
      },
    },
  ]);
  res.json(result);
});
reports.get('/logs', async (req, res) => {
  const { q = '', filter = '', page = 1 } = req.query,
    match = req.match;
  if (
    !Number.isSafeInteger(+page) ||
    +page < 1 ||
    +page > 1000000 ||
    typeof q !== 'string' ||
    q.length > 150
  )
    return res.sendStatus(400);
  if (q)
    match.$or = [
      'gatewayRequestId',
      'provider',
      'requestedModel',
      'resolvedModel',
      'upstreamModel',
    ].map((k) => ({ [k]: new RegExp(RegExp.escape(q), 'i') }));
  if (filter === 'hit') match.cacheHit = true;
  if (filter === 'miss') match.cacheHit = false;
  if (filter === 'estimated') match.estimated = true;
  if (filter === 'incomplete') match.streamCompleted = false;
  const [rows, total] = await Promise.all([
    Log.find(match)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * 15)
      .limit(15)
      .lean(),
    Log.countDocuments(match),
  ]);
  res.json({ rows, total });
});
module.exports = { admin, reports };
