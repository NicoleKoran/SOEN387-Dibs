// All configuration comes from environment variables (no secrets in code).
// Required variables make startup fail fast with a clear message.

function required(name) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function loadConfig() {
  return {
    env: process.env.NODE_ENV || 'development',
    port: Number(process.env.PORT || 3000),
    databaseUrl: required('DATABASE_URL'),
  };
}

module.exports = { loadConfig };
