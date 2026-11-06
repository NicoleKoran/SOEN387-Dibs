// Loan visibility against PostgreSQL. Needs TEST_DATABASE_URL.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const request = require('supertest');
const { createPool } = require('../../src/data/db');
const { createUserRepo } = require('../../src/data/users');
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
let ben;
let sam;
let benLoanId;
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
    "INSERT INTO buildings (name) VALUES ('Loan access ' || gen_random_uuid()) RETURNING id",
  );
  const buildingId = building.rows[0].id;
  async function addUser(email, role) {
    const { rows } = await pool.query(
      `INSERT INTO users (building_id, email, name, password_hash, role)
       VALUES ($1, $2, $2, 'x', $3) RETURNING id, role`,
      [buildingId, email, role],
    );
    return { id: rows[0].id, role: rows[0].role, building_id: buildingId };
  }
  ana = await addUser(`ana-${buildingId}@dibs.test`, 'resident');
  ben = await addUser(`ben-${buildingId}@dibs.test`, 'resident');
  sam = await addUser(`sam-${buildingId}@dibs.test`, 'staff');

  const item = await pool.query(
    `INSERT INTO item_types (building_id, name, count, available, loan_hours)
     VALUES ($1, 'Basketball', 5, 4, 4) RETURNING id`,
    [buildingId],
  );
  itemId = item.rows[0].id;
  await pool.query('INSERT INTO item_type_roles (item_type_id, role) VALUES ($1, $2)', [
    itemId,
    'resident',
  ]);

  async function addLoan(borrowerId, code) {
    const { rows } = await pool.query(
      `INSERT INTO loans (item_type_id, borrower_id, building_id, pickup_code, pickup_deadline)
       VALUES ($1, $2, $3, $4, now() + interval '30 minutes') RETURNING id`,
      [itemId, borrowerId, buildingId, code],
    );
    return rows[0].id;
  }
  await addLoan(ana.id, '111111');
  benLoanId = await addLoan(ben.id, '222222');

  app = createApp({
    auth: createAuthService({
      users: createUserRepo(pool),
      jwtSecret: TEST_SECRET,
    }),
    items: createItemService({ items: createItemRepo(pool) }),
    loans: createLoanService({
      loans: createLoanRepo(pool),
      now: () => new Date('2026-11-06T15:00:00Z'),
    }),
  });
});

after(async () => {
  if (pool) await pool.end();
});

const bearer = (person) => ({ Authorization: `Bearer ${tokenFor(person)}` });

test('a resident cannot touch another loan; staff in the building can', opts, async () => {
  const read = await request(app).get(`/loans/${benLoanId}`).set(bearer(ana));
  assert.strictEqual(read.status, 404);

  const pickup = await request(app)
    .post(`/loans/${benLoanId}/pickup`)
    .set(bearer(ana))
    .send({ code: '222222' });
  assert.strictEqual(pickup.status, 404);

  const returned = await request(app).post(`/loans/${benLoanId}/return`).set(bearer(ana));
  assert.strictEqual(returned.status, 404);

  const stillHeld = await pool.query('SELECT status FROM loans WHERE id = $1', [benLoanId]);
  assert.strictEqual(stillHeld.rows[0].status, 'held');

  const picked = await request(app)
    .post(`/loans/${benLoanId}/pickup`)
    .set(bearer(sam))
    .send({ code: '222222' });
  assert.strictEqual(picked.status, 200);
  assert.strictEqual(picked.body.status, 'checked_out');
  assert.strictEqual(picked.body.borrowerId, ben.id);

  const before = await pool.query('SELECT available FROM item_types WHERE id = $1', [itemId]);
  const back = await request(app).post(`/loans/${benLoanId}/return`).set(bearer(sam));
  assert.strictEqual(back.status, 200);
  assert.strictEqual(back.body.status, 'returned');
  const afterCount = await pool.query('SELECT available FROM item_types WHERE id = $1', [itemId]);
  assert.strictEqual(afterCount.rows[0].available, before.rows[0].available + 1);
});
