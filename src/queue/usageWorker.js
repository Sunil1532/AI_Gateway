const { drain } = require('./usageQueue');
const { setTimeout: delay } = require('node:timers/promises');

async function run(signal) {
  while (!signal?.aborted) {
    try {
      await drain();
    } catch {
      console.warn('Cannot read pending usage, retrying');
    }
    await delay(1000, undefined, { signal }).catch(() => {});
  }
}
module.exports = { run };
