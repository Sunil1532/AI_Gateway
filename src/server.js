const config = require('./config');
const express = require('express');
const mongoose = require('mongoose');
const chatRoutes = require('./routes/chat.routes');
const adminRoutes = require('./routes/admin.routes');
const { redis, isAvailable } = require('./redis/client');
const { run } = require('./queue/usageWorker');
const { runLegacy } = require('./queue/legacy');
const session = require('./middleware/session');

const app = express();
app.use(require('./middleware/metrics').observe);
app.use(
  require('cors')({
    origin: (process.env.DASHBOARD_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
      .split(',')
      .map((s) => s.trim()),
    exposedHeaders: ['X-Request-ID', 'X-Cache'],
  }),
);
app.use(express.json());
const dashboard = require('./routes/dashboard');
const api = express.Router();
api.use('/me/reports', session.member, dashboard.reports);
api.use(session.router);
api.use('/v1', chatRoutes);
api.use('/admin', session.admin, require('./middleware/validate').admin, adminRoutes);
api.get('/health', (req, res) => {
  res.json({ status: 'ok', redis: isAvailable() ? 'up' : 'down' });
});
if (process.env.SERVE_DASHBOARD === 'true') {
  app.use('/api', api);
  require('./dashboardHost').hostDashboard(app);
}
app.use(api);
app.use(require('./middleware/errorHandler'));

async function start(uri = process.env.MONGO_URI, port = config.port) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  const topology = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!topology.setName && topology.msg !== 'isdbgrid') throw Error('MongoDB replica set required');
  await Promise.all(Object.values(mongoose.models).map((model) => model.createIndexes()));
  const workers = new AbortController();
  const tasks = [run(workers.signal), runLegacy(workers.signal)];
  const server = app.listen(port,process.env.GATEWAY_HOST);
  await require('node:events').once(server, 'listening');
  let stopping;
  async function shutdown() {
    const timer = setTimeout(() => server.closeAllConnections(), 15000);
    await new Promise((resolve) => server.close(resolve));
    clearTimeout(timer);
    await Promise.allSettled([...chatRoutes.active]);
    workers.abort();
    await Promise.allSettled(tasks);
    redis.disconnect();
    await mongoose.disconnect();
  }
  return { server, stop: () => (stopping ??= shutdown()) };
}

if (require.main === module) {
  start()
    .then(({ stop }) => {
      console.log('Gateway listening on port', config.port);
      for (const signal of ['SIGINT', 'SIGTERM'])
        process.once(signal, () => {
          const deadline = setTimeout(() => process.exit(1), 30000);
          deadline.unref();
          stop().catch(() => process.exit(1));
        });
    })
    .catch((err) => {
      console.error('Startup failed. Check MongoDB replica set and indexes.', err.name);
      process.exit(1);
    });
}
module.exports = { app, start };
