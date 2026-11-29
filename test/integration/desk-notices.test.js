// Failed pickup emails become a front-desk notice (issue #23). Needs TEST_DATABASE_URL.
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
const { createResendClient } = require('../../src/data/resend');
const { createAuthService } = require('../../src/services/auth');
const { createItemService } = require('../../src/services/items');
const { createLoanService } = require('../../src/services/loans');
const { createDeskService } = require('../../src/services/desk');
const { createEmailWorker } = require('../../src/workers/email-worker');
const { createApp } = require('../../src/app');
const { tokenFor, TEST_SECRET } = require('../helpers');

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'TEST_DATABASE_URL not set' };
const CODE = '424242';
let pool;
let app;
let outbox;
let ana;
let sam;
let maria;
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
  outbox = createEmailOutboxRepo(pool);

  async function addBuilding() {
    const { rows } = await pool.query(
      "INSERT INTO buildings (name) VALUES ('Desk ' || gen_random_uuid()) RETURNING id",
    );
    return rows[0].id;
  }
  async function addUser(buildingId, role, name) {
    const { rows } = await pool.query(
      `INSERT INTO users (building_id, email, name, password_hash, role)
       VALUES ($1, $2, $3, 'x', $4) RETURNING id`,
      [buildingId, `${role}-${randomUUID()}@dibs.test`, name, role],
    );
    return { id: rows[0].id, role, building_id: buildingId };
  }

  const home = await addBuilding();
  ana = await addUser(home, 'resident', 'Ana');
  sam = await addUser(home, 'staff', 'Sam');
  maria = await addUser(home, 'manager', 'Maria');
  otherStaff = await addUser(await addBuilding(), 'staff', 'Other');

  const item = await pool.query(
    `INSERT INTO item_types (building_id, name, count, available, loan_hours)
     VALUES ($1, 'Basketball', 20, 20, 4) RETURNING id`,
    [home],
  );
  itemId = item.rows[0].id;
  await pool.query("INSERT INTO item_type_roles (item_type_id, role) VALUES ($1, 'resident')", [
    itemId,
  ]);

  const itemRepo = createItemRepo(pool);
  const loanRepo = createLoanRepo(pool);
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
      loans: loanRepo,
      items: itemRepo,
      maxActiveLoans: 100,
      code: () => CODE,
    }),
    desk: createDeskService({ loans: loanRepo, outbox }),
  });
});

after(async () => {
  if (pool) await pool.end();
});

const bearer = (person) => ({ Authorization: `Bearer ${tokenFor(person)}` });

async function claim() {
  const res = await request(app)
    .post('/loans')
    .set(bearer(ana))
    .set('Idempotency-Key', randomUUID())
    .send({ itemTypeId: itemId });
  assert.strictEqual(res.status, 201);
  return res.body;
}

test(
  'a failed email is listed for staff with the code, and can be queued again',
  opts,
  async () => {
    const loan = await claim();
    const mailer = createResendClient({
      apiUrl: 'http://127.0.0.1:9',
      apiKey: 'test-key',
      from: 'Dibs <noreply@dibs.test>',
      timeoutMs: 300,
    });
    const worker = createEmailWorker({ outbox, mailer, maxAttempts: 1, log: () => {} });
    // Other tests leave pending emails behind. Drop those so this pass only sees this loan.
    await pool.query('DELETE FROM email_outbox WHERE loan_id <> $1', [loan.id]);
    assert.deepStrictEqual(await worker.runOnce(), ['failed']);

    const notices = await request(app).get('/desk/notices').set(bearer(sam));
    assert.strictEqual(notices.status, 200);
    const notice = notices.body.notices.find((row) => row.loanId === loan.id);
    assert.ok(notice, 'staff notice is missing');
    assert.strictEqual(notice.pickupCode, CODE);
    assert.strictEqual(notice.borrowerName, 'Ana');

    const asLoan = await request(app).get(`/loans/${loan.id}`).set(bearer(sam));
    assert.strictEqual(asLoan.body.pickupCode, undefined);
    assert.strictEqual(asLoan.body.status, 'held');

    assert.strictEqual((await request(app).get('/desk/notices').set(bearer(ana))).status, 403);
    assert.strictEqual((await request(app).get('/desk/notices').set(bearer(maria))).status, 403);
    const hidden = await request(app)
      .post(`/desk/notices/${loan.id}/resend`)
      .set(bearer(otherStaff));
    assert.strictEqual(hidden.status, 404);

    const resent = await request(app).post(`/desk/notices/${loan.id}/resend`).set(bearer(sam));
    assert.strictEqual(resent.status, 200);
    assert.strictEqual(resent.body.emailStatus, 'pending');
    const row = await outbox.findByLoan(loan.id);
    assert.strictEqual(row.status, 'pending');
    assert.strictEqual(row.attempts, 0);

    const gone = await request(app).get('/desk/notices').set(bearer(sam));
    assert.strictEqual(
      gone.body.notices.some((row) => row.loanId === loan.id),
      false,
    );
    const twice = await request(app).post(`/desk/notices/${loan.id}/resend`).set(bearer(sam));
    assert.strictEqual(twice.status, 409);
  },
);
