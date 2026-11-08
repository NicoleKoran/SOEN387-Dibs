// Front desk pickup and return against PostgreSQL (issue #15). Needs TEST_DATABASE_URL.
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
const LOAN_HOURS = 4;
let pool;
let app;
let ana;
let sam;
let otherStaff;
let itemId;

before(async () => {
  if (!url) return;
  execFileSync('npx', ['node-pg-migrate', 'up', '--migrations-dir', 'migrations'], {
    cwd: path.join(__dirname, '..', '..'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'ignore',
  });
  pool = createPool(url);

  async function addBuilding() {
    const { rows } = await pool.query(
      "INSERT INTO buildings (name) VALUES ('Front desk ' || gen_random_uuid()) RETURNING id",
    );
    return rows[0].id;
  }
  async function addUser(buildingId, role) {
    const { rows } = await pool.query(
      `INSERT INTO users (building_id, email, name, password_hash, role)
       VALUES ($1, $2, $2, 'x', $3) RETURNING id`,
      [buildingId, `${role}-${randomUUID()}@dibs.test`, role],
    );
    return { id: rows[0].id, role, building_id: buildingId };
  }
  const home = await addBuilding();
  ana = await addUser(home, 'resident');
  sam = await addUser(home, 'staff');
  otherStaff = await addUser(await addBuilding(), 'staff');

  const item = await pool.query(
    `INSERT INTO item_types (building_id, name, count, available, loan_hours)
     VALUES ($1, 'Basketball', 50, 50, $2) RETURNING id`,
    [home, LOAN_HOURS],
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

async function available() {
  const { rows } = await pool.query('SELECT available FROM item_types WHERE id = $1', [itemId]);
  return rows[0].available;
}

async function heldLoan() {
  const res = await request(app)
    .post('/loans')
    .set(bearer(ana))
    .set('Idempotency-Key', randomUUID())
    .send({ itemTypeId: itemId });
  assert.strictEqual(res.status, 201);
  return res.body.id;
}

const pickup = (person, id, code = CODE) =>
  request(app).post(`/loans/${id}/pickup`).set(bearer(person)).send({ code });
const giveBack = (person, id) => request(app).post(`/loans/${id}/return`).set(bearer(person));

test(
  'pickup with the right code checks the loan out, due after the item loan length',
  opts,
  async () => {
    const id = await heldLoan();
    const res = await pickup(sam, id);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.status, 'checked_out');
    const hours = (new Date(res.body.dueAt) - new Date(res.body.pickedUpAt)) / 3600000;
    assert.ok(Math.abs(hours - LOAN_HOURS) < 0.01, `due ${hours} hours after pickup`);
  },
);

test('a wrong code is 422 and the loan stays held', opts, async () => {
  const id = await heldLoan();
  const res = await pickup(sam, id, '000000');
  assert.strictEqual(res.status, 422);
  assert.strictEqual(res.body.type, 'bad-pickup-code');
  const { rows } = await pool.query('SELECT status FROM loans WHERE id = $1', [id]);
  assert.strictEqual(rows[0].status, 'held');
});

test('return puts the unit back; a second return is 409', opts, async () => {
  const id = await heldLoan();
  const before = await available();
  assert.strictEqual((await pickup(sam, id)).status, 200);
  const res = await giveBack(sam, id);
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.status, 'returned');
  assert.ok(res.body.returnedAt);
  assert.strictEqual(await available(), before + 1);

  const again = await giveBack(sam, id);
  assert.strictEqual(again.status, 409);
  assert.strictEqual(again.body.type, 'invalid-state');
  assert.strictEqual(await available(), before + 1);
});

test('wrong state is 409: return a held loan, pick up a checked-out one', opts, async () => {
  const id = await heldLoan();
  assert.strictEqual((await giveBack(sam, id)).status, 409);
  assert.strictEqual((await pickup(sam, id)).status, 200);
  assert.strictEqual((await pickup(sam, id)).status, 409);
});

test('parallel returns of one loan add the unit back only once', opts, async () => {
  const id = await heldLoan();
  assert.strictEqual((await pickup(sam, id)).status, 200);
  const before = await available();
  const results = await Promise.all(Array.from({ length: 5 }, () => giveBack(sam, id)));
  const statuses = results.map((r) => r.status).sort();
  assert.deepStrictEqual(statuses, [200, 409, 409, 409, 409]);
  assert.strictEqual(await available(), before + 1);
});

test('parallel pickups of one loan check it out only once', opts, async () => {
  const id = await heldLoan();
  const results = await Promise.all(Array.from({ length: 5 }, () => pickup(sam, id)));
  assert.strictEqual(results.filter((r) => r.status === 200).length, 1);
  assert.ok(results.every((r) => r.status === 200 || r.status === 409));
});

test('only staff of the same building can hand over or take back', opts, async () => {
  const id = await heldLoan();
  assert.strictEqual((await pickup(ana, id)).status, 403);
  assert.strictEqual((await pickup(otherStaff, id)).status, 404);
  assert.strictEqual((await pickup(sam, id)).status, 200);
  assert.strictEqual((await giveBack(ana, id)).status, 403);
  assert.strictEqual((await giveBack(otherStaff, id)).status, 404);
  const { rows } = await pool.query('SELECT status FROM loans WHERE id = $1', [id]);
  assert.strictEqual(rows[0].status, 'checked_out');
});
