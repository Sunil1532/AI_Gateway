const express = require('express');

const { chatCompletions } = require('../controllers/chat.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { rateLimit } = require('../middleware/rateLimit.middleware');
const router = express.Router();

async function authorize(req, res, next) {
  if (!req.headers.authorization?.startsWith('Bearer eyJ')) return authenticate(req, res, next);
  return require('../middleware/session').member(req, res, () => {
    const encrypted = req.virtualKey.providerApiKeyEncrypted;
    if (encrypted) req.providerApiKey = require('../utils/crypto').decrypt(encrypted);
    next();
  });
}
router.get('/models', authorize, require('./registry').models);
router.active = new Set();
router.post(
  '/chat/completions',
  authorize,
  require('./registry').resolve,
  require('../middleware/validate').chat,
  rateLimit,
  async (req, res) => {
    const task = chatCompletions(req, res).finally(() => req.releaseLimit?.());
    router.active.add(task);
    try {
      await task;
    } finally {
      router.active.delete(task);
    }
  },
);

module.exports = router;
