// Retried claims against PostgreSQL (issue #13). Needs TEST_DATABASE_URL.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const request = require('supertest');
const { createPool } = require('../../src/data/db');
const { createItemRepo } = require('../../src/data/items');
const { createLoanRepo } = require('../../src/data/loans');
const { createAuthService } = require('../../src/services/auth');
const { createItemService } = require('../../src/services/items');
const { createLoanService } = require('../../src/services/loans');
const { createApp } = require('../../src/app');
const { tokenFor, TEST_SECRET } = require('../helpers');

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'TEST_DATABASE_URL not set' };
let pool;
let app;
let buildingId;
let people;

before(async () => {
  if (!url) return;
  execFileSync('npx', ['node-pg-migrate', 'up', '--migrations-dir', 'migrations'], {
    cwd: path.join(__dirname, '..', '..'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'ignore',
  });
  pool = createPool(url);
  const { rows } = await pool.query(
    "INSERT INTO buildings (name) VALUES ('Idempotency ' || gen_random_uuid()) RETURNING id",
  );
  buildingId = rows[0].id;
  people = [];
  for (const label of ['ana', 'ben', 'cleo', 'dev', 'eve']) {
    const email = `${label}-${buildingId}@dibs.test`;
    const user = await pool.query(
      `INSERT INTO users (building_id, email, name, password_hash, role)
       VALUES ($1, $2, $2, 'x', 'resident') RETURNING id`,
      [buildingId, email],
    );
    people.push({ id: user.rows[0].id, role: 'resident', building_id: buildingId });
  }

  const itemRepo = createItemRepo(pool);
  app = createApp({
    auth: createAuthService({
      users: {
        async findByEmail() {
          return null;
        },
      },
      jwtSecret: TEST_SECRET,
    }),
    items: createItemService({ items: itemRepo }),
    loans: createLoanService({ loans: createLoanRepo(pool), items: itemRepo, maxActiveLoans: 3 }),
  });
});

after(async () => {
  if (pool) await pool.end();
});

async function addItem(count) {
  const { rows } = await pool.query(
    `INSERT INTO item_types (building_id, name, count, available, loan_hours)
     VALUES ($1, 'Item ' || gen_random_uuid(), $2, $2, 4) RETURNING id`,
    [buildingId, count],
  );
  await pool.query("INSERT INTO item_type_roles (item_type_id, role) VALUES ($1, 'resident')", [
    rows[0].id,
  ]);
  return rows[0].id;
}

async function available(itemId) {
  const { rows } = await pool.query('SELECT available FROM item_types WHERE id = $1', [itemId]);
  return rows[0].available;
}

async function loanCount(itemId) {
  const { rows } = await pool.query(
    'SELECT count(*)::int AS n FROM loans WHERE item_type_id = $1',
    [itemId],
  );
  return rows[0].n;
}

function claim(person, itemTypeId, key) {
  return request(app)
    .post('/loans')
    .set('Authorization', `Bearer ${tokenFor(person)}`)
    .set('Idempotency-Key', key)
    .send({ itemTypeId });
}

test('a new claim is held for 30 minutes with a 6-digit pickup code', opts, async () => {
  const item = await addItem(3);
  const res = await claim(people[0], item, randomUUID());
  assert.strictEqual(res.status, 201);
  assert.strictEqual(res.headers['idempotent-replayed'], undefined);
  assert.strictEqual(res.body.status, 'held');
  const minutes = (new Date(res.body.pickupDeadline) - new Date(res.body.createdAt)) / 60000;
  assert.ok(Math.abs(minutes - 30) < 0.1, `hold was ${minutes} minutes`);
  const { rows } = await pool.query('SELECT pickup_code FROM loans WHERE id = $1', [res.body.id]);
  assert.match(rows[0].pickup_code, /^[0-9]{6}$/);
  assert.strictEqual(res.body.pickupCode, rows[0].pickup_code, 'the borrower sees their own code');
  assert.strictEqual(await available(item), 2);
});

test('the same key and body replays the first loan without taking another unit', opts, async () => {
  const item = await addItem(3);
  const key = randomUUID();
  const first = await claim(people[1], item, key);
  const again = await claim(people[1], item, key);
  assert.strictEqual(first.status, 201);
  assert.strictEqual(again.status, 201);
  assert.strictEqual(again.headers['idempotent-replayed'], 'true');
  assert.strictEqual(again.headers.location, first.headers.location);
  assert.deepStrictEqual(again.body, first.body);
  assert.strictEqual(await loanCount(item), 1);
  assert.strictEqual(await available(item), 2);
});

test('the same key with a different body is refused with 422', opts, async () => {
  const one = await addItem(3);
  const other = await addItem(3);
  const key = randomUUID();
  assert.strictEqual((await claim(people[2], one, key)).status, 201);
  const res = await claim(people[2], other, key);
  assert.strictEqual(res.status, 422);
  assert.strictEqual(res.body.type, 'idempotency-key-reused');
  assert.strictEqual(await loanCount(other), 0);
  assert.strictEqual(await available(other), 3);
});

test('ten parallel retries of one claim make one loan', opts, async () => {
  const item = await addItem(5);
  const key = randomUUID();
  const results = await Promise.all(Array.from({ length: 10 }, () => claim(people[3], item, key)));
  assert.deepStrictEqual(
    results.map((r) => r.status),
    Array(10).fill(201),
  );
  assert.strictEqual(new Set(results.map((r) => r.body.id)).size, 1);
  assert.strictEqual(results.filter((r) => !r.headers['idempotent-replayed']).length, 1);
  assert.strictEqual(await loanCount(item), 1);
  assert.strictEqual(await available(item), 4);
});

test('keys belong to one person: two people with the same key get two loans', opts, async () => {
  const item = await addItem(3);
  const key = randomUUID();
  const a = await claim(people[0], item, key);
  const b = await claim(people[4], item, key);
  assert.strictEqual(a.status, 201);
  assert.strictEqual(b.status, 201);
  assert.notStrictEqual(a.body.id, b.body.id);
  assert.strictEqual(await available(item), 1);
});

test('a refused claim does not burn its key; the retry is tried again', opts, async () => {
  const item = await addItem(1);
  await pool.query('UPDATE item_types SET available = 0 WHERE id = $1', [item]);
  const key = randomUUID();
  const refused = await claim(people[4], item, key);
  assert.strictEqual(refused.status, 409);
  assert.strictEqual(refused.body.type, 'none-available');
  await pool.query('UPDATE item_types SET available = 1 WHERE id = $1', [item]);
  const retry = await claim(people[4], item, key);
  assert.strictEqual(retry.status, 201);
  assert.strictEqual(retry.headers['idempotent-replayed'], undefined);
});
