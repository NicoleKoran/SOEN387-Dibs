// Builds the Express app. Kept separate from server.js so tests can use it
// without opening a port.
const express = require('express');
const { healthRouter } = require('./routes/health');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.use(healthRouter());

  return app;
}

module.exports = { createApp };
