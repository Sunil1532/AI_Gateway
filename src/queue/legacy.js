const { redis } = require('../redis/client');
const Key = require('../models/virtualKey.model');
const Log = require('../models/usageLog.model');
const stream = 'usage:stream';
const group = 'usage-writers';

async function migrate(client, entry) {
  const [id, fields] = entry;
  const record = JSON.parse(fields[1]);
  const eventId = 'legacy-' + id;
  await Key.db.transaction(async (session) => {
    const result = await Log.updateOne(
      { eventId },
      { $setOnInsert: { ...record, eventId } },
      { session, upsert: true },
    );
    if (result.upsertedCount) {
      await Key.updateOne(
        { _id: record.virtualKeyId },
        { $inc: { spentMicros: record.costMicros, tokensUsed: record.totalTokens } },
        { session },
      );
    }
  });
  await client.xack(stream, group, id);
}

// Only recover deliveries made by this version. Old consumers had no deduplication IDs.
async function runLegacy(signal) {
  const client = redis.duplicate({ enableOfflineQueue: true });
  client.on('error', () => {});
  const close = () => client.disconnect();
  signal.addEventListener('abort', close, { once: true });
  try {
    while (!signal.aborted) {
      try {
        if (!(await client.exists(stream))) return;
        try {
          await client.xgroup('CREATE', stream, group, '0');
        } catch (err) {
          if (!err.message.includes('BUSYGROUP')) throw err;
        }
        for (const cursor of ['0', '>']) {
          const rows = await client.xreadgroup(
            'GROUP',
            group,
            'phase1',
            'COUNT',
            50,
            'BLOCK',
            500,
            'STREAMS',
            stream,
            cursor,
          );
          for (const entry of rows?.[0]?.[1] || []) await migrate(client, entry);
        }
      } catch {
        if (!signal.aborted) await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  } finally {
    signal.removeEventListener('abort', close);
    close();
  }
}

module.exports = { runLegacy };
