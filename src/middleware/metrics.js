const { randomUUID } = require('node:crypto');
const totals = { requests: 0, active: 0, errors: 0, durationMs: 0, status: {}, cacheHits: 0 };
function observe(req, res, next) {
  req.id = randomUUID();
  res.set('X-Request-ID', req.id);
  const start = performance.now();
  totals.active++;
  res.once('close', () => {
    const status = res.writableFinished ? res.statusCode : 499;
    const durationMs = Math.round(performance.now() - start);
    totals.requests++;
    totals.active--;
    totals.durationMs += durationMs;
    if (status >= 400) totals.errors++;
    totals.status[status] = (totals.status[status] || 0) + 1;
    const cache = res.getHeader('X-Cache');
    if (cache === 'HIT') totals.cacheHits++;
    console.log(
      JSON.stringify({
        event: 'http',
        time: new Date(),
        requestId: req.id,
        method: req.method,
        route: req.route?.path || 'unmatched',
        status,
        durationMs,
        cache,
        provider: req.provider,
      }),
    );
  });
  next();
}
function metrics(req, res) {
  res.json({
    ...totals,
    uptimeSeconds: process.uptime(),
    avgLatencyMs: totals.durationMs / (totals.requests || 1),
  });
}
module.exports = { observe, metrics };
