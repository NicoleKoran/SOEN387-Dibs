// Hold expiry and overdue claims against PostgreSQL (issue #24).
// Needs TEST_DATABASE_URL. The schema tests wipe that database; this file does not.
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
let repo;
let ana;
let bea;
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

  async function addBuilding() {
    const { rows } = await pool.query(
      "INSERT INTO buildings (name) VALUES ('Expiry ' || gen_random_uuid()) RETURNING id",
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
  bea = await addUser(home, 'resident');
  sam = await addUser(home, 'staff');

  const item = await pool.query(
    `INSERT INTO item_types (building_id, name, count, available, loan_hours)
     VALUES ($1, 'Basketball', 20, 20, 4) RETURNING id`,
    [home],
  );
  itemId = item.rows[0].id;
  await pool.query("INSERT INTO item_type_roles (item_type_id, role) VALUES ($1, 'resident')", [
    itemId,
  ]);

  repo = createLoanRepo(pool);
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
      loans: repo,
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

async function claim(person) {
  return request(app)
    .post('/loans')
    .set(bearer(person))
    .set('Idempotency-Key', randomUUID())
    .send({ itemTypeId: itemId });
}

test('a checked-out loan past its due time blocks that person with 409 overdue', opts, async () => {
  const before = await available();
  const created = await claim(ana);
  assert.strictEqual(created.status, 201);
  const picked = await request(app)
    .post(`/loans/${created.body.id}/pickup`)
    .set(bearer(sam))
    .send({ code: CODE });
  assert.strictEqual(picked.status, 200);

  await pool.query("UPDATE loans SET due_at = now() - interval '1 minute' WHERE id = $1", [
    created.body.id,
  ]);
  const listed = await request(app).get(`/loans/${created.body.id}`).set(bearer(ana));
  assert.strictEqual(listed.body.overdue, true);

  const denied = await claim(ana);
  assert.strictEqual(denied.status, 409);
  assert.strictEqual(denied.body.type, 'overdue');
  assert.strictEqual(await available(), before - 1);

  const other = await claim(bea);
  assert.strictEqual(other.status, 201);

  const back = await request(app).post(`/loans/${created.body.id}/return`).set(bearer(sam));
  assert.strictEqual(back.status, 200);
});

test('an unclaimed hold past its window goes back to the pool', opts, async () => {
  const before = await available();
  const created = await claim(bea);
  assert.strictEqual(created.status, 201);
  await pool.query("UPDATE loans SET pickup_deadline = now() - interval '1 minute' WHERE id = $1", [
    created.body.id,
  ]);

  const late = await request(app)
    .post(`/loans/${created.body.id}/pickup`)
    .set(bearer(sam))
    .send({ code: CODE });
  assert.strictEqual(late.status, 409);

  const released = await createLoanService({
    loans: repo,
    items: createItemRepo(pool),
  }).releaseExpiredHolds();
  assert.ok(released >= 1);

  const after = await request(app).get(`/loans/${created.body.id}`).set(bearer(bea));
  assert.strictEqual(after.body.status, 'expired');
  assert.strictEqual(await available(), before);
});

test('expiry and a pickup race on the same hold, and exactly one wins', opts, async () => {
  const created = await claim(ana);
  assert.strictEqual(created.status, 201);
  const id = created.body.id;
  const stockBefore = await available();

  let pickupWon = 0;
  let expiryWon = 0;
  await Promise.all(
    Array.from({ length: 8 }, () =>
      Promise.all([
        repo.markPickedUp(id, new Date(Date.now() + 60 * 60 * 1000)).then((loan) => {
          if (loan) pickupWon += 1;
        }),
        repo.expireHeld(id).then((loan) => {
          if (loan) expiryWon += 1;
        }),
      ]),
    ),
  );

  assert.strictEqual(pickupWon + expiryWon, 1, `pickup ${pickupWon}, expiry ${expiryWon}`);
  const { rows } = await pool.query('SELECT status FROM loans WHERE id = $1', [id]);
  assert.ok(rows[0].status === 'checked_out' || rows[0].status === 'expired');
  const stockAfter = await available();
  if (rows[0].status === 'expired') assert.strictEqual(stockAfter, stockBefore + 1);
  else assert.strictEqual(stockAfter, stockBefore);
});
