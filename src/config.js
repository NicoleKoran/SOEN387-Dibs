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

function positiveInt(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`${name} must be a positive whole number`);
  }
  return n;
}

// The pickup-code email (issue #22). Without RESEND_API_KEY the worker prints emails to the
// console instead of sending them. EMAIL_API_URL can point at a dead address to demo failure.
function email() {
  const worker = (process.env.EMAIL_WORKER || 'on').toLowerCase();
  if (!['on', 'off'].includes(worker)) {
    throw new Error('EMAIL_WORKER must be "on" or "off"');
  }
  return {
    worker: worker === 'on',
    apiKey: process.env.RESEND_API_KEY || null,
    apiUrl: process.env.EMAIL_API_URL || 'https://api.resend.com',
    from: process.env.EMAIL_FROM || 'Dibs <onboarding@resend.dev>',
    redirectTo: process.env.EMAIL_REDIRECT_TO || null,
    timeZone: process.env.EMAIL_TIME_ZONE || 'America/Toronto',
    timeoutMs: positiveInt('EMAIL_TIMEOUT_MS', 5000),
    maxAttempts: positiveInt('EMAIL_MAX_ATTEMPTS', 5),
    retryBaseMs: positiveInt('EMAIL_RETRY_BASE_MS', 2000),
    retryMaxMs: positiveInt('EMAIL_RETRY_MAX_MS', 60000),
    pollMs: positiveInt('EMAIL_POLL_MS', 1000),
  };
}

function loadConfig() {
  return {
    env: process.env.NODE_ENV || 'development',
    port: Number(process.env.PORT || 3000),
    databaseUrl: required('DATABASE_URL'),
    jwtSecret: jwtSecret(),
    tokenTtlSeconds: Number(process.env.TOKEN_TTL_SECONDS || 3600),
    maxActiveLoans: maxActiveLoans(),
    email: email(),
    expiryPollMs: positiveInt('EXPIRY_POLL_MS', 5000),
  };
}

module.exports = { loadConfig };
