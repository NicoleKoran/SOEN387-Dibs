// Optional condition on return, and a body-less return still works (issue #26).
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
const CODE = '424242';
let pool;
let app;
let ana;
let sam;
let itemId;

before(async () => {
  if (!url) return;
  execFileSync('npx', ['node-pg-migrate', 'up', '--migrations-dir', 'migrations'], {
    cwd: path.join(__dirname, '..', '..'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'ignore',
  });
  pool = createPool(url);

  const building = await pool.query(
    "INSERT INTO buildings (name) VALUES ('Condition ' || gen_random_uuid()) RETURNING id",
  );
  const home = building.rows[0].id;
  async function addUser(role) {
    const { rows } = await pool.query(
      `INSERT INTO users (building_id, email, name, password_hash, role)
       VALUES ($1, $2, $2, 'x', $3) RETURNING id`,
      [home, `${role}-${randomUUID()}@dibs.test`, role],
    );
    return { id: rows[0].id, role, building_id: home };
  }
  ana = await addUser('resident');
  sam = await addUser('staff');
  const item = await pool.query(
    `INSERT INTO item_types (building_id, name, count, available, loan_hours)
     VALUES ($1, 'Basketball', 10, 10, 4) RETURNING id`,
    [home],
  );
  itemId = item.rows[0].id;
  await pool.query("INSERT INTO item_type_roles (item_type_id, role) VALUES ($1, 'resident')", [
    itemId,
  ]);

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
      maxActiveLoans: 100,
      code: () => CODE,
    }),
  });
});

after(async () => {
  if (pool) await pool.end();
});

const bearer = (person) => ({ Authorization: `Bearer ${tokenFor(person)}` });

async function checkedOut() {
  const created = await request(app)
    .post('/loans')
    .set(bearer(ana))
    .set('Idempotency-Key', randomUUID())
    .send({ itemTypeId: itemId });
  assert.strictEqual(created.status, 201);
  const picked = await request(app)
    .post(`/loans/${created.body.id}/pickup`)
    .set(bearer(sam))
    .send({ code: CODE });
  assert.strictEqual(picked.status, 200);
  return created.body.id;
}

test('a return with no body still works and records no condition', opts, async () => {
  const id = await checkedOut();
  const res = await request(app).post(`/loans/${id}/return`).set(bearer(sam));
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.status, 'returned');
  assert.strictEqual(res.body.condition, undefined);
  const { rows } = await pool.query('SELECT return_condition FROM loans WHERE id = $1', [id]);
  assert.strictEqual(rows[0].return_condition, null);
});

test('staff can note worn, good or damaged, and a bad value is rejected', opts, async () => {
  const worn = await checkedOut();
  const res = await request(app)
    .post(`/loans/${worn}/return`)
    .set(bearer(sam))
    .send({ condition: 'worn' });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.condition, 'worn');

  const damaged = await checkedOut();
  const bad = await request(app)
    .post(`/loans/${damaged}/return`)
    .set(bearer(sam))
    .send({ condition: 'broken' });
  assert.strictEqual(bad.status, 400);
  const stillOut = await request(app).get(`/loans/${damaged}`).set(bearer(sam));
  assert.strictEqual(stillOut.body.status, 'checked_out');
  assert.strictEqual(stillOut.body.condition, undefined);
});
