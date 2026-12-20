const path = require('node:path');
const express = require('express');

// React Router owns only these paths. API errors and unknown routes stay HTTP errors.
const pages = ['/', '/login', '/overview', '/analytics', '/logs', '/playground',
  '/providers', '/models', '/keys', '/users', '/settings'];

function hostDashboard(app, dist = path.resolve(__dirname, '../frontend/dist')) {
  const index = path.join(dist, 'index.html');
  require('node:fs').accessSync(index);
  app.use('/assets', express.static(path.join(dist, 'assets'), {
    immutable: true, maxAge: '1y', index: false,
  }));
  app.get(pages, (req, res) => res.set('Cache-Control', 'no-cache').sendFile(index));
}

module.exports = { hostDashboard };
