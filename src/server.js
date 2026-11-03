// Entry point: load config, connect to the database, start listening.
const { loadConfig } = require('./config');
const { createPool } = require('./data/db');
const { createApp } = require('./app');

async function main() {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);
  const app = createApp();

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
