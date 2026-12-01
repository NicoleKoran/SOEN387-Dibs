// Runs the background workers without the API. Start as many as you like: the email
// outbox hands each job to one worker at a time (FOR UPDATE SKIP LOCKED), and hold
// expiry updates a loan only while it is still held.
// Run the API with EMAIL_WORKER=off when you use this. The API process still expires
// holds itself; a second expiry loop is safe.
const { loadConfig } = require('./config');
const { createLogger } = require('./logger');
const { createPool } = require('./data/db');
const { createItemRepo } = require('./data/items');
const { createLoanRepo } = require('./data/loans');
const { createLoanService } = require('./services/loans');
const { buildEmailWorker } = require('./workers/build-email-worker');
const { createExpiryWorker } = require('./workers/expiry-worker');

const config = loadConfig();
const log = createLogger();
const pool = createPool(config.databaseUrl, { log });
const emailWorker = buildEmailWorker(pool, config.email, log.child({ component: 'email' }));
const expiryWorker = createExpiryWorker({
  loans: createLoanService({
    loans: createLoanRepo(pool),
    items: createItemRepo(pool),
    maxActiveLoans: config.maxActiveLoans,
  }),
  pollMs: config.expiryPollMs,
  log: log.child({ component: 'expiry' }),
});
emailWorker.start();
expiryWorker.start();

const shutdown = async () => {
  await emailWorker.stop();
  await expiryWorker.stop();
  await pool.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
