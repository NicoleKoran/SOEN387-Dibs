const { test } = require('node:test');
const assert = require('node:assert');
const { loadConfig } = require('../../src/config');

test('loadConfig fails fast when DATABASE_URL is missing', () => {
  const saved = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  try {
    assert.throws(() => loadConfig(), /DATABASE_URL/);
  } finally {
    if (saved !== undefined) process.env.DATABASE_URL = saved;
  }
});

test('loadConfig rejects a short JWT_SECRET', () => {
  process.env.DATABASE_URL = 'postgres://x:y@localhost:5432/z';
  process.env.JWT_SECRET = 'too-short';
  assert.throws(() => loadConfig(), /at least 32/);
});

test('loadConfig reads PORT and DATABASE_URL', () => {
  process.env.DATABASE_URL = 'postgres://x:y@localhost:5432/z';
  process.env.JWT_SECRET = 'x'.repeat(32);
  process.env.PORT = '4000';
  delete process.env.MAX_ACTIVE_LOANS;
  const config = loadConfig();
  assert.strictEqual(config.port, 4000);
  assert.strictEqual(config.databaseUrl, 'postgres://x:y@localhost:5432/z');
  assert.strictEqual(config.maxActiveLoans, 3);
  delete process.env.PORT;
});

test('loadConfig rejects a non-integer loan limit', () => {
  process.env.DATABASE_URL = 'postgres://x:y@localhost:5432/z';
  process.env.JWT_SECRET = 'x'.repeat(32);
  process.env.MAX_ACTIVE_LOANS = '1.5';
  try {
    assert.throws(() => loadConfig(), /MAX_ACTIVE_LOANS/);
  } finally {
    delete process.env.MAX_ACTIVE_LOANS;
  }
});
