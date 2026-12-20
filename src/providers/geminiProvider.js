function providerSignal(client, ms = 60000) {
  return AbortSignal.any([client, AbortSignal.timeout(ms)]);
}

module.exports = { providerSignal };
