const mongoose = require('mongoose');
const config = require('../config');
const { encrypt } = require('../utils/crypto');
const { adapters, health } = require('../providers/openaiCompatible');
const Registry = mongoose.model(
  'Registry',
  new mongoose.Schema(
    {
      name: { type: String, unique: true },
      names: { type: [String], unique: true },
      deployments: [
        {
          provider: String,
          model: String,
          priority: Number,
          inputPerMillion: Number,
          outputPerMillion: Number,
          secret: String,
          enabled: Boolean,
        },
      ],
    },
    { timestamps: true },
  ),
);
const valid = (s) => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(s);
const allowed = (key, name) => !key.allowedModels?.length || key.allowedModels.includes(name);
async function catalog(key, byok) {
  const clients = adapters(byok);
  const list = Object.entries(config.pricing).map(([name, price]) => ({
    name,
    names: [name],
    deployments: [
      {
        ...price,
        model: name,
        id: name,
        provider: 'gemini',
        priority: 0,
        enabled: true,
      },
    ],
  }));
  for (const doc of await Registry.find().lean()) {
    for (const d of doc.deployments) d.id = String(d._id);
    list.push(doc);
  }
  return list
    .filter((m) => allowed(key, m.name))
    .map((m) => ({
      ...m,
      deployments: m.deployments
        .sort((a, b) => a.priority - b.priority)
        .filter(
          (d) =>
            d.enabled &&
            (byok ? d.provider === 'gemini' && !d.secret : d.secret || clients[d.provider].key),
        ),
    }))
    .filter((m) => m.deployments.length);
}
async function resolve(req, res, next) {
  req.catalog = await catalog(req.virtualKey, req.providerApiKey);
  req.entry = req.catalog.find((m) => m.names.includes(req.body?.model));
  next();
}
async function models(req, res) {
  const all = await catalog(req.virtualKey, req.providerApiKey);
  res.json({
    object: 'list',
    data: all.flatMap((m) =>
      m.names.map((id) => ({
        id,
        object: 'model',
        created: Math.floor((m.createdAt?.getTime() || 0) / 1000),
        owned_by: 'gateway',
      })),
    ),
  });
}
const router = require('express').Router();
router.get('/', async (req, res) => {
  const rows = await Registry.find().lean();
  for (const row of rows)
    for (const d of row.deployments) {
      d.hasCredential = !!d.secret;
      delete d.secret;
      d.health = health(String(d._id));
    }
  res.json({ builtins: Object.keys(config.pricing), models: rows });
});
router.put('/:name', async (req, res) => {
  const name = req.params.name,
    { aliases = [], deployments } = req.body || {};
  const bad = () => res.status(400).json({ error: 'Invalid model configuration' });
  if (
    !Array.isArray(aliases) ||
    !Array.isArray(deployments) ||
    !deployments.length ||
    deployments.length > 12
  )
    return bad();
  const names = [name, ...aliases];
  if (
    !names.every((n) => valid(n) && !Object.hasOwn(config.pricing, n)) ||
    new Set(names).size !== names.length
  )
    return bad();
  const previous = await Registry.findOne({ name }).lean();
  const clean = [];
  for (const d of deployments) {
    if (
      !d ||
      (d.enabled !== undefined && typeof d.enabled !== 'boolean') ||
      !['gemini', 'openai', 'groq'].includes(d.provider) ||
      !valid(d.model) ||
      ![d.inputPerMillion, d.outputPerMillion].every(
        (x) => Number.isSafeInteger(x) && x > 0 && x <= 1e9,
      ) ||
      !Number.isSafeInteger(d.priority ?? 0) ||
      (d.apiKey !== undefined && (typeof d.apiKey !== 'string' || !d.apiKey.trim()))
    )
      return bad();
    const { provider, model, inputPerMillion, outputPerMillion, priority = 0 } = d;
    const prior = previous?.deployments.find(
      (old) => String(old._id) === d.keepCredential && old.provider === provider,
    );
    if (d.keepCredential && !prior?.secret)
      return res.status(409).json({ error: 'Credential changed. Reload this model.' });
    clean.push({
      provider,
      model,
      inputPerMillion,
      outputPerMillion,
      priority,
      enabled: d.enabled !== false,
      secret: d.apiKey ? encrypt(d.apiKey) : prior?.secret,
    });
  }
  await Registry.updateOne({ name }, { $set: { names, deployments: clean } }, { upsert: true });
  res.json({ name, names });
});
router.delete('/:name', async (req, res) => {
  const result = await Registry.deleteOne({ name: req.params.name });
  if (!result.deletedCount) return res.sendStatus(404);
  res.sendStatus(204);
});
module.exports = { router, models, resolve, Registry };
