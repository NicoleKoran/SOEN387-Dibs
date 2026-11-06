// Entry point: load config, wire data → services → app, start listening.
const { loadConfig } = require('./config');
const { createPool } = require('./data/db');
const { createUserRepo } = require('./data/users');
const { createAuthService } = require('./services/auth');
const { createItemRepo } = require('./data/items');
const { createLoanRepo } = require('./data/loans');
const { createItemService } = require('./services/items');
const { createLoanService } = require('./services/loans');
const { createApp } = require('./app');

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
  const loans = createLoanService({
    loans: createLoanRepo(pool),
    items: itemRepo,
    maxActiveLoans: config.maxActiveLoans,
  });
  const app = createApp({ auth, items, loans });

  const server = app.listen(config.port, () => {
    console.log(`Dibs listening on port ${config.port} (${config.env})`);
  });

  const shutdown = async () => {
    server.close();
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
