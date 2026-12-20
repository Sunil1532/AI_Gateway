const Key = require('../models/virtualKey.model');
const Log = require('../models/usageLog.model');
const { settle } = require('../middleware/budget.middleware');

async function persist(record) {
  await Key.db.transaction(async (session) => {
    await Log.updateOne(
      { eventId: record.eventId },
      { $setOnInsert: record },
      { session, upsert: true, runValidators: true },
    );
    await Key.updateOne(
      { _id: record.virtualKeyId },
      { $pull: { pendingUsage: { eventId: record.eventId } } },
      { session },
    );
  });
}

async function drain() {
  const cutoff = new Date(Date.now() - 180000);
  const keys = Key.find({
    $or: [{ 'pendingUsage.0': { $exists: true } }, { 'holds.at': { $lt: cutoff } }],
  })
    .select('userId +pendingUsage +holds')
    .lean()
    .cursor();
  for await (const key of keys) {
    for (const hold of key.holds || []) {
      if (hold.at >= cutoff) continue;
      await settle(key._id, hold, {
        eventId: hold.id,
        virtualKeyId: key._id,
        userId: key.userId,
        requestedModel: hold.model,
        resolvedModel: hold.model,
        costMicros: hold.amount,
        baselineCostMicros: hold.amount,
        totalTokens: 0,
        estimated: true,
        streamCompleted: false,
      });
    }
    for (const record of key.pendingUsage || []) {
      try {
        await persist(record);
      } catch {
        console.warn('Usage write failed, retrying', record.eventId);
      }
    }
  }
}

module.exports = { drain, persist };
