// The race demo from scripts/race.js, run in CI (issue #14). Needs TEST_DATABASE_URL.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { createPool } = require('../../src/data/db');
const { race } = require('../../scripts/race');

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'TEST_DATABASE_URL not set' };
let pool;

before(() => {
  if (!url) return;
  execFileSync('npx', ['node-pg-migrate', 'up', '--migrations-dir', 'migrations'], {
    cwd: path.join(__dirname, '..', '..'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'ignore',
  });
  pool = createPool(url);
});

after(async () => {
  if (pool) await pool.end();
});

test('50 simultaneous claims on 5 units: exactly 5 loans, 45 refused, 0 left', opts, async () => {
  const r = await race(pool, { claims: 50, units: 5 });
  assert.deepStrictEqual(r, { created: 5, refused: 45, other: [], available: 0, loans: 5 });
});

test('the naive read-then-write version oversells, which is the bug we prevent', opts, async () => {
  const r = await race(pool, { claims: 50, units: 5, naive: true });
  assert.ok(r.loans > 5, `expected an oversell, got ${r.loans} loans for 5 units`);
});
