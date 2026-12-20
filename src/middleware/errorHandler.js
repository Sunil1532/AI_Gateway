function errorHandler(err, req, res, next) {
  if (res.destroyed) return;
  if (res.headersSent) return res.destroy();
  let status = err.status;
  if (err.name === 'ValidationError' || err.name === 'CastError') status = 400;
  if (err.code === 11000) status = 409;
  const messages = {
    400: 'Invalid request',
    409: 'Resource conflict',
    413: 'Request too large',
    502: 'Upstream request failed',
    503: 'Service unavailable',
    504: 'Provider timeout',
  };
  if (!Object.hasOwn(messages, status)) status = 500;
  if (status >= 500)
    console.error(JSON.stringify({ event: 'error', requestId: req.id, status, type: err.name }));
  res.status(status).json({ error: messages[status] || 'Internal server error' });
}
module.exports = errorHandler;
