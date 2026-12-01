// Entry point: load config, wire data → services → app, start listening.
const { loadConfig } = require('./config');
const { createPool } = require('./data/db');
const { createUserRepo } = require('./data/users');
const { createAuthService } = require('./services/auth');
const { createItemRepo } = require('./data/items');
const { createLoanRepo } = require('./data/loans');
const { createItemService } = require('./services/items');
const { createLoanService } = require('./services/loans');
const { createEmailOutboxRepo } = require('./data/email-outbox');
const { createDeskService } = require('./services/desk');
const { createApp } = require('./app');
const { buildEmailWorker } = require('./workers/build-email-worker');
const { createExpiryWorker } = require('./workers/expiry-worker');

async function main() {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);

  const auth = createAuthService({
    users: createUserRepo(pool),
    jwtSecret: config.jwtSecret,
    tokenTtlSeconds: config.tokenTtlSeconds,
  });
  const itemRepo = createItemRepo(pool);
  const items = createItemService({ items: itemRepo });
  const loanRepo = createLoanRepo(pool);
  const loans = createLoanService({
    loans: loanRepo,
    items: itemRepo,
    maxActiveLoans: config.maxActiveLoans,
  });
  const desk = createDeskService({ loans: loanRepo, outbox: createEmailOutboxRepo(pool) });
  const app = createApp({ auth, items, loans, desk });

  const server = app.listen(config.port, () => {
    console.log(`Dibs listening on port ${config.port} (${config.env})`);
  });

  // The email worker runs in the background of this process unless EMAIL_WORKER=off
  // (then run `npm run worker` separately). Claims never wait for it.
  const emailWorker = config.email.worker ? buildEmailWorker(pool, config.email) : null;
  if (emailWorker) emailWorker.start();

  // Holds that nobody picks up go back to the pool. Safe to run beside the email
  // worker, and beside a second copy started with `npm run worker`.
  const expiryWorker = createExpiryWorker({ loans, pollMs: config.expiryPollMs });
  expiryWorker.start();

  const shutdown = async () => {
    server.close();
    if (emailWorker) await emailWorker.stop();
    await expiryWorker.stop();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
