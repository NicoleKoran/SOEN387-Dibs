// Data-source layer: the only place that talks to PostgreSQL.
const { Pool } = require('pg');

/**
 * One connection pool for the process.
 *
 * When PostgreSQL restarts or drops a connection, pg emits 'error' on the pool for
 * the idle client it lost. With no listener, Node treats that as an uncaught error
 * and the whole API exits. We log it instead: the pool throws the dead client away
 * and opens a new one on the next query, /readyz answers 503 until the database is
 * back, and requests in the meantime get a normal 500 problem response.
 *
 * connectionTimeoutMillis stops a query (and /readyz) from waiting forever when the
 * database cannot be reached at all.
 */
function createPool(databaseUrl, { log, connectionTimeoutMillis = 5000 } = {}) {
  const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis });
  pool.on('error', (err) => {
    if (log && typeof log.warn === 'function') {
      log.warn({ err: err.message, code: err.code }, 'database connection lost');
    }
  });
  return pool;
}

module.exports = { createPool };
