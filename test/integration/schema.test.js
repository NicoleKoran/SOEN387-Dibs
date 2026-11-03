// Integration tests against a real PostgreSQL. They run only when
// TEST_DATABASE_URL is set, and they wipe that database, so never point it at real data.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { createPool } = require('../../src/data/db');
const { seed, ITEMS } = require('../../scripts/seed');

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'TEST_DATABASE_URL not set' };
let pool;

before(async () => {
  if (!url) return;
  pool = createPool(url);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  execFileSync('npx', ['node-pg-migrate', 'up', '--migrations-dir', 'migrations'], {
    cwd: path.join(__dirname, '..', '..'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'ignore',
  });
});

after(async () => {
  if (pool) await pool.end();
});

test('seed creates the demo building once and is safe to re-run', opts, async () => {
  const first = await seed(pool, 'test-password');
  const second = await seed(pool, 'test-password');
  assert.strictEqual(first.created, true);
  assert.strictEqual(second.created, false);
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM item_types');
  assert.strictEqual(rows[0].n, ITEMS.length);
});

test('available can never go below zero', opts, async () => {
  const { rows } = await pool.query("SELECT id FROM item_types WHERE name = 'Folding ladder'");
  await assert.rejects(
    pool.query('UPDATE item_types SET available = available - 2 WHERE id = $1', [rows[0].id]),
    /available/,
  );
});

test('available can never exceed count', opts, async () => {
  const { rows } = await pool.query("SELECT id FROM item_types WHERE name = 'Basketball'");
  await assert.rejects(
    pool.query('UPDATE item_types SET available = count + 1 WHERE id = $1', [rows[0].id]),
    /available/,
  );
});

test('emails are unique regardless of case', opts, async () => {
  const { rows } = await pool.query('SELECT building_id FROM users LIMIT 1');
  await assert.rejects(
    pool.query(
      `INSERT INTO users (building_id, email, name, password_hash, role)
       VALUES ($1, 'ANA@dibs.test', 'Dup', 'x', 'resident')`,
      [rows[0].building_id],
    ),
    /users_email_key/,
  );
});

test('a loan cannot have an unknown status', opts, async () => {
  const u = await pool.query("SELECT id, building_id FROM users WHERE role = 'resident' LIMIT 1");
  const i = await pool.query('SELECT id FROM item_types LIMIT 1');
  await assert.rejects(
    pool.query(
      `INSERT INTO loans (item_type_id, borrower_id, building_id, status, pickup_code, pickup_deadline)
       VALUES ($1, $2, $3, 'lost', '123456', now())`,
      [i.rows[0].id, u.rows[0].id, u.rows[0].building_id],
    ),
    /status/,
  );
});
