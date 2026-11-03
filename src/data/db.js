// Data-source layer: the only place that talks to PostgreSQL.
const { Pool } = require('pg');

function createPool(databaseUrl) {
  return new Pool({ connectionString: databaseUrl });
}

module.exports = { createPool };
