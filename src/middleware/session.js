const jwt = require('jsonwebtoken');
const Key = require('../models/virtualKey.model');
const { adminAuth } = require('./adminAuth.middleware');
const { authenticate } = require('./auth.middleware');
const secret = () => (process.env.JWT_SECRET?.length >= 32 ? process.env.JWT_SECRET : null);
const options = { issuer: 'ai-gateway', audience: 'dashboard' };
async function blocked(k) {
  return (
    k && (await require('../models/user.model').exists({ _id: k.userId, dashboardAccess: false }))
  );
}
function issue(role) {
  return async (req, res) => {
    if (await blocked(req.virtualKey))
      return res.status(403).json({ error: 'Dashboard access disabled' });
    if (!secret()) return res.status(503).json({ error: 'JWT signing unavailable' });
    const k = req.virtualKey;
    const claims = k
      ? { role, sub: String(k.userId), key: k.id, version: k.credentialVersion }
      : { role, sub: 'admin' };
    const token = jwt.sign(claims, secret(), { ...options, algorithm: 'HS256', expiresIn: '15m' });
    res.set('Cache-Control', 'no-store').json({ token, role, expiresIn: 900 });
  };
}
function requireRole(role) {
  return async (req, res, next) => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    let session;
    try {
      session = jwt.verify(token, secret(), { ...options, algorithms: ['HS256'] });
    } catch {
      return res.status(401).json({ error: 'Invalid session' });
    }
    if (session.role !== role) return res.status(403).json({ error: 'Forbidden' });
    if (role === 'member') {
      const k = await Key.findOne({ _id: session.key, userId: session.sub, status: 'active' });
      if (
        !k ||
        k.credentialVersion !== session.version ||
        (k.expiresAt && k.expiresAt <= new Date())
      )
        return res.status(401).json({ error: 'Session expired' });
      if (await blocked(k)) return res.status(403).json({ error: 'Dashboard access disabled' });
      req.virtualKey = k;
    }
    next();
  };
}
function admin(req, res, next) {
  const header = req.headers.authorization || '';
  if (!/^Bearer eyJ[^.]+\.[^.]+\.[^.]+$/.test(header)) return adminAuth(req, res, next);
  return requireRole('admin')(req, res, next);
}
const router = require('express').Router();
router.post('/auth/admin', adminAuth, issue('admin'));
router.post('/auth/user', authenticate, issue('member'));
router.get('/me', requireRole('member'), async (req, res) => {
  const k = req.virtualKey;
  const recent = await require('../models/usageLog.model')
    .find({ virtualKeyId: k._id })
    .sort({ createdAt: -1 })
    .limit(50)
    .select(
      'createdAt requestedModel resolvedModel totalTokens costMicros latencyMs cacheHit gatewayRequestId',
    );
  res.json({
    keyId: k.id,
    name: k.name,
    expiresAt: k.expiresAt,
    allowedModels: k.allowedModels,
    budgetMicros: k.budgetLimitMicros,
    spentMicros: k.spentMicros,
    reservedMicros: k.reservedMicros,
    recent,
  });
});
module.exports = { router, admin, member: requireRole('member') };
