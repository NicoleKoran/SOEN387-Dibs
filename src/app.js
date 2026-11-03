// Builds the Express app. Kept separate from server.js so tests can use it
// without opening a port.
const express = require('express');
const { healthRouter } = require('./routes/health');
const { errorHandler, notFoundHandler } = require('./routes/errors');
const { loadSpec, contractDocsRouter, contractValidator } = require('./contract');

function createApp() {
  const app = express();
  const spec = loadSpec();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  // Public, outside the contract validator.
  app.use(contractDocsRouter(spec));

  // Every request below this line must match openapi/dibs.yaml.
  app.use(contractValidator(spec));
  app.use(healthRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
