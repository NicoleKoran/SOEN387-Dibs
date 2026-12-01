const { test } = require('node:test');
const assert = require('node:assert');
const { createPool } = require('../../src/data/db');

// pg emits 'error' on the pool when PostgreSQL drops an idle connection (a restart,
// a network blip). Without a listener that event kills the process.
test('a lost database connection is logged, not thrown', async () => {
  const warnings = [];
  const log = { warn: (fields, msg) => warnings.push({ fields, msg }) };
  const pool = createPool('postgres://nobody@127.0.0.1:9/none', { log });
  try {
    assert.strictEqual(pool.listenerCount('error'), 1);
    const err = Object.assign(new Error('terminating connection due to administrator command'), {
      code: '57P01',
    });
    assert.doesNotThrow(() => pool.emit('error', err));
    assert.strictEqual(warnings.length, 1);
    assert.strictEqual(warnings[0].msg, 'database connection lost');
    assert.strictEqual(warnings[0].fields.code, '57P01');
  } finally {
    await pool.end();
  }
});

test('a pool with no logger still survives a lost connection', async () => {
  const pool = createPool('postgres://nobody@127.0.0.1:9/none');
  try {
    assert.doesNotThrow(() => pool.emit('error', new Error('gone')));
  } finally {
    await pool.end();
  }
});
