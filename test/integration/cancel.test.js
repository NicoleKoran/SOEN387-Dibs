// Cancel a hold against PostgreSQL (issue #52). Needs TEST_DATABASE_URL.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const request = require('supertest');
const { createPool } = require('../../src/data/db');
const { createItemRepo } = require('../../src/data/items');
const { createLoanRepo } = require('../../src/data/loans');
const { createEmailOutboxRepo } = require('../../src/data/email-outbox');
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
let outbox;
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
  outbox = createEmailOutboxRepo(pool);

  async function addBuilding() {
    const { rows } = await pool.query(
      "INSERT INTO buildings (name) VALUES ('Cancel ' || gen_random_uuid()) RETURNING id",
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

async function claim(person = ana) {
  const res = await request(app)
    .post('/loans')
    .set(bearer(person))
    .set('Idempotency-Key', randomUUID())
    .send({ itemTypeId: itemId });
  assert.strictEqual(res.status, 201);
  return res.body.id;
}

const cancel = (person, id) => request(app).post(`/loans/${id}/cancel`).set(bearer(person));

test(
  'the borrower can cancel, a second cancel is the same loan, and the email is skipped',
  opts,
  async () => {
    const before = await available();
    const id = await claim();
    const first = await cancel(ana, id);
    assert.strictEqual(first.status, 200);
    assert.strictEqual(first.body.status, 'cancelled');
    assert.strictEqual(first.body.pickupCode, undefined);
    assert.strictEqual(await available(), before);

    const row = await outbox.findByLoan(id);
    assert.strictEqual(row.status, 'skipped');

    const again = await cancel(ana, id);
    assert.strictEqual(again.status, 200);
    assert.strictEqual(again.body.id, id);
    assert.strictEqual(again.body.status, 'cancelled');
    assert.strictEqual(await available(), before);
  },
);

test('staff and another resident cannot cancel, and a checked-out loan is 409', opts, async () => {
  const id = await claim();
  assert.strictEqual((await cancel(sam, id)).status, 403);
  assert.strictEqual((await cancel(bea, id)).status, 404);

  const picked = await request(app)
    .post(`/loans/${id}/pickup`)
    .set(bearer(sam))
    .send({ code: CODE });
  assert.strictEqual(picked.status, 200);
  const late = await cancel(ana, id);
  assert.strictEqual(late.status, 409);
  assert.strictEqual(late.body.type, 'invalid-state');
});

test('an email that already went out stays sent when the hold is cancelled', opts, async () => {
  const id = await claim(bea);
  await pool.query(`UPDATE email_outbox SET status = 'sent', sent_at = now() WHERE loan_id = $1`, [
    id,
  ]);
  const res = await cancel(bea, id);
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await outbox.findByLoan(id)).status, 'sent');
});

test('a cancel and a pickup race on the same hold, and exactly one wins', opts, async () => {
  const id = await claim();
  const stockBefore = await available();
  let cancelWon = 0;
  let pickupWon = 0;
  await Promise.all(
    Array.from({ length: 8 }, () =>
      Promise.all([
        repo.cancelHeld(id).then((loan) => {
          if (loan) cancelWon += 1;
        }),
        repo.markPickedUp(id, new Date(Date.now() + 60 * 60 * 1000)).then((loan) => {
          if (loan) pickupWon += 1;
        }),
      ]),
    ),
  );
  assert.strictEqual(cancelWon + pickupWon, 1, `cancel ${cancelWon}, pickup ${pickupWon}`);
  const { rows } = await pool.query('SELECT status FROM loans WHERE id = $1', [id]);
  const stockAfter = await available();
  if (rows[0].status === 'cancelled') assert.strictEqual(stockAfter, stockBefore + 1);
  else {
    assert.strictEqual(rows[0].status, 'checked_out');
    assert.strictEqual(stockAfter, stockBefore);
  }
});
