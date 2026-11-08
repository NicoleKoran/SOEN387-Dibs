// Eligibility and the loan limit against PostgreSQL. Needs TEST_DATABASE_URL.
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
let ana;
let sam;
let ballId;
let ladderId;
let bea;
let cratesId;

before(async () => {
  if (!url) return;
  execFileSync('npx', ['node-pg-migrate', 'up', '--migrations-dir', 'migrations'], {
    cwd: path.join(__dirname, '..', '..'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'ignore',
  });
  pool = createPool(url);
  const building = await pool.query(
    "INSERT INTO buildings (name) VALUES ('Loan limits ' || gen_random_uuid()) RETURNING id",
  );
  const buildingId = building.rows[0].id;

  async function addUser(role, label = role) {
    const email = `${label}-${buildingId}@dibs.test`;
    const { rows } = await pool.query(
      `INSERT INTO users (building_id, email, name, password_hash, role)
       VALUES ($1, $2, $2, 'x', $3) RETURNING id, role`,
      [buildingId, email, role],
    );
    return { id: rows[0].id, role: rows[0].role, building_id: buildingId };
  }
  ana = await addUser('resident');
  sam = await addUser('staff');
  bea = await addUser('resident', 'bea');

  async function addItem(name, roles, count) {
    const { rows } = await pool.query(
      `INSERT INTO item_types (building_id, name, count, available, loan_hours)
       VALUES ($1, $2, $3, $3, 4) RETURNING id`,
      [buildingId, name, count],
    );
    for (const role of roles) {
      await pool.query('INSERT INTO item_type_roles (item_type_id, role) VALUES ($1, $2)', [
        rows[0].id,
        role,
      ]);
    }
    return rows[0].id;
  }
  ballId = await addItem('Basketball', ['resident', 'staff'], 5);
  ladderId = await addItem('Folding ladder', ['staff'], 1);
  cratesId = await addItem('Moving crate', ['resident'], 10);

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
    loans: createLoanService({
      loans: createLoanRepo(pool),
      items: itemRepo,
      maxActiveLoans: 3,
      code: () => '123456',
    }),
  });
});

after(async () => {
  if (pool) await pool.end();
});

const bearer = (person) => ({ Authorization: `Bearer ${tokenFor(person)}` });

function claim(person, itemTypeId) {
  return request(app)
    .post('/loans')
    .set(bearer(person))
    .set('Idempotency-Key', randomUUID())
    .send({ itemTypeId });
}

async function available(id) {
  const { rows } = await pool.query('SELECT available FROM item_types WHERE id = $1', [id]);
  return rows[0].available;
}

test('the wrong role is refused and a fourth active loan stops at three', opts, async () => {
  const denied = await claim(ana, ladderId);
  assert.strictEqual(denied.status, 403);
  assert.strictEqual(denied.body.type, 'not-eligible');
  assert.strictEqual(await available(ladderId), 1);

  for (let n = 0; n < 3; n += 1) {
    const res = await claim(ana, ballId);
    assert.strictEqual(res.status, 201, `claim ${n + 1}`);
    assert.strictEqual(res.body.status, 'held');
  }
  assert.strictEqual(await available(ballId), 2);

  const fourth = await claim(ana, ballId);
  assert.strictEqual(fourth.status, 409);
  assert.strictEqual(fourth.body.type, 'loan-limit');
  assert.strictEqual(await available(ballId), 2);

  const staff = await claim(sam, ladderId);
  assert.strictEqual(staff.status, 201);
  assert.strictEqual(await available(ladderId), 0);
  const empty = await claim(sam, ladderId);
  assert.strictEqual(empty.status, 409);
  assert.strictEqual(empty.body.type, 'none-available');
});

test('parallel claims by one person still stop at the cap', opts, async () => {
  const results = await Promise.all(Array.from({ length: 10 }, () => claim(bea, cratesId)));
  const created = results.filter((res) => res.status === 201);
  const limited = results.filter((res) => res.status === 409 && res.body.type === 'loan-limit');
  assert.strictEqual(created.length, 3);
  assert.strictEqual(limited.length, 7);

  const { rows } = await pool.query(
    "SELECT count(*)::int AS n FROM loans WHERE borrower_id = $1 AND status IN ('held', 'checked_out')",
    [bea.id],
  );
  assert.strictEqual(rows[0].n, 3);
  assert.strictEqual(await available(cratesId), 7);
});
