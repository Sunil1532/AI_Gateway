const VirtualKey = require('../models/virtualKey.model');

function periodExpired(key) {
  if (key.period === 'lifetime') return false;

  const start = new Date(key.periodStart);
  const now = new Date();

  if (key.period === 'daily') {
    return now - start >= 24 * 60 * 60 * 1000;
  }

  // monthly
  const next = new Date(start);
  next.setMonth(next.getMonth() + 1);
  return now >= next;
}

const { calculateCost } = require('../utils/cost');
const { randomUUID } = require('node:crypto');

async function reserve(key, body, rates) {
  if (periodExpired(key)) {
    await VirtualKey.updateOne(
      { _id: key._id, periodStart: key.periodStart },
      { $set: { spentMicros: 0, reservedMicros: 0, tokensUsed: 0, periodStart: new Date() } },
    );
    key = await VirtualKey.findById(key._id);
  }

  const limit = body.max_completion_tokens ?? body.max_tokens ?? 4096;
  if (body.max_completion_tokens == null) body.max_tokens = limit;
  // Conservative text estimate including framing and tool definitions.
  const input = Buffer.byteLength(JSON.stringify(body)) + 32 * body.messages.length + 64;
  const { costMicros: amount } = calculateCost(
    body.model,
    {
      prompt_tokens: input,
      total_tokens: input + limit,
    },
    rates,
  );
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Invalid reservation');

  const hold = {
    id: randomUUID(),
    amount,
    period: key.periodStart,
    at: new Date(),
    model: body.model,
    key: key._id,
  };
  const result = await VirtualKey.updateOne(
    {
      'pendingUsage.1999': { $exists: false },
      'holds.499': { $exists: false },
      _id: key._id,
      status: 'active',
      keyHash: key.keyHash,
      $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }],
      periodStart: key.periodStart,
      $expr: {
        $lte: [
          { $add: ['$spentMicros', { $ifNull: ['$reservedMicros', 0] }, amount] },
          '$budgetLimitMicros',
        ],
      },
    },
    { $inc: { reservedMicros: amount }, $push: { holds: hold } },
  );
  if (
    !result.modifiedCount &&
    (await VirtualKey.exists({
      _id: key._id,
      $or: [{ 'pendingUsage.1999': { $exists: true } }, { 'holds.499': { $exists: true } }],
    }))
  )
    throw Object.assign(Error('Usage backlog'), { status: 503 });
  return result.modifiedCount ? hold : null;
}

async function applySettlement(keyId, hold, record) {
  const filter = { _id: keyId };
  const update = {};
  if (record) {
    update.$push = { pendingUsage: record };
    update.$set = { lastUsedAt: new Date() };
  }
  if (hold) {
    filter['holds.id'] = hold.id;
    update.$pull = { holds: { id: hold.id } };
    update.$inc = {
      reservedMicros: -hold.amount,
      spentMicros: record?.costMicros || 0,
      tokensUsed: record?.totalTokens || 0,
    };
    filter.periodStart = hold.period;
    if ((await VirtualKey.updateOne(filter, update)).modifiedCount) return;
    // Old-period usage belongs in history only.
    filter.periodStart = { $ne: hold.period };
    delete update.$inc;
  }
  if (!hold) filter['pendingUsage.1999'] = { $exists: false };
  const result = await VirtualKey.updateOne(filter, update);
  if (!hold && !result.matchedCount) throw Object.assign(Error('Usage backlog'), { status: 503 });
}

async function settle(keyId, hold, record) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await applySettlement(keyId, hold, record);
    } catch (err) {
      if (!hold || attempt >= 2) throw err;
      await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
}

module.exports = { reserve, settle };
