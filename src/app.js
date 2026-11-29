// Builds the Express app from its services. Kept separate from server.js so
// tests can pass in fakes and use the app without opening a port.
const express = require('express');
const { healthRouter } = require('./routes/health');
const { authRouter } = require('./routes/auth');
const { requireAuth } = require('./routes/authenticate');
const { itemsRouter } = require('./routes/items');
const { loansRouter } = require('./routes/loans');
const { deskRouter } = require('./routes/desk');
const { errorHandler, notFoundHandler } = require('./routes/errors');
const { requestId } = require('./routes/request-id');
const { requestLog } = require('./routes/request-log');
const { demoRouter } = require('./routes/demo');
const { webRouter } = require('./routes/web');
const { loadSpec, contractDocsRouter, contractValidator } = require('./contract');

/**
 * @param {object} services
 * @param {ReturnType<import('./services/auth').createAuthService>} services.auth
 * @param {ReturnType<import('./services/items').createItemService>} services.items
 * @param {ReturnType<import('./services/loans').createLoanService>} [services.loans]
 * @param {ReturnType<import('./services/desk').createDeskService>} [services.desk]
 */
function createApp(services) {
  const app = express();
  const spec = loadSpec();

  app.disable('x-powered-by');
  app.use(requestId());
  if (services.log) app.use(requestLog(services.log));
  app.use(express.json({ limit: '100kb' }));

  // Public, outside the contract validator.
  app.use(contractDocsRouter(spec));
  app.use(demoRouter());
  app.use(webRouter());

  // Every request below this line must match openapi/dibs.yaml.
  app.use(contractValidator(spec));

  // Public routes.
  app.use(healthRouter({ ping: services.ping }));
  app.use(authRouter(services));

  // Everything after this needs a valid token.
  app.use(requireAuth(services));
  app.use(itemsRouter(services));
  if (services.loans) app.use(loansRouter(services));
  if (services.desk) app.use(deskRouter(services));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
