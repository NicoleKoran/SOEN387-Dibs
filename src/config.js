// All configuration comes from environment variables (no secrets in code).
// Required variables make startup fail fast with a clear message.

function required(name) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function jwtSecret() {
  const secret = required('JWT_SECRET');
  if (secret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters long');
  }
  return secret;
}

function maxActiveLoans() {
  const raw = process.env.MAX_ACTIVE_LOANS;
  if (raw === undefined || raw === '') return 3;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error('MAX_ACTIVE_LOANS must be a positive whole number');
  }
  return n;
}

function loadConfig() {
  return {
    env: process.env.NODE_ENV || 'development',
    port: Number(process.env.PORT || 3000),
    databaseUrl: required('DATABASE_URL'),
    jwtSecret: jwtSecret(),
    tokenTtlSeconds: Number(process.env.TOKEN_TTL_SECONDS || 3600),
    maxActiveLoans: maxActiveLoans(),
  };
}

module.exports = { loadConfig };
