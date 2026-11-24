// Runs only the email worker, without the API. Start as many as you like: the outbox
// hands each job to one worker at a time (FOR UPDATE SKIP LOCKED).
// Run the API with EMAIL_WORKER=off when you use this.
const { loadConfig } = require('./config');
const { createPool } = require('./data/db');
const { buildEmailWorker } = require('./workers/build-email-worker');

const config = loadConfig();
const pool = createPool(config.databaseUrl);
const worker = buildEmailWorker(pool, config.email);
worker.start();

const shutdown = async () => {
  await worker.stop();
  await pool.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
