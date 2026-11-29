// The email outbox against PostgreSQL (issue #22). Needs TEST_DATABASE_URL.
// A claim and its email row commit together; workers never share a job; the worker
// sends through a fake provider and gives up cleanly when the provider is unreachable.
const { test, before, beforeEach, after } = require('node:test');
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
const { createEmailWorker } = require('../../src/workers/email-worker');
const { createAuthService } = require('../../src/services/auth');
const { createItemService } = require('../../src/services/items');
const { createLoanService } = require('../../src/services/loans');
const { createApp } = require('../../src/app');
const { tokenFor, TEST_SECRET } = require('../helpers');

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'TEST_DATABASE_URL not set' };
let pool;
let app;
let outbox;
let ana;
let itemId;
let lastUnitId;

before(async () => {
  if (!url) return;
  execFileSync('npx', ['node-pg-migrate', 'up', '--migrations-dir', 'migrations'], {
    cwd: path.join(__dirname, '..', '..'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'ignore',
  });
  pool = createPool(url);
  outbox = createEmailOutboxRepo(pool);

  const building = await pool.query(
    "INSERT INTO buildings (name) VALUES ('Email ' || gen_random_uuid()) RETURNING id",
  );
  const home = building.rows[0].id;
  const user = await pool.query(
    `INSERT INTO users (building_id, email, name, password_hash, role)
     VALUES ($1, $2, 'Ana Email', 'x', 'resident') RETURNING id`,
    [home, `ana-${randomUUID()}@dibs.test`],
  );
  ana = { id: user.rows[0].id, role: 'resident', building_id: home };
  async function addItem(name, count) {
    const { rows } = await pool.query(
      `INSERT INTO item_types (building_id, name, count, available, loan_hours)
       VALUES ($1, $2, $3, $3, 2) RETURNING id`,
      [home, name, count],
    );
    await pool.query("INSERT INTO item_type_roles (item_type_id, role) VALUES ($1, 'resident')", [
      rows[0].id,
    ]);
    return rows[0].id;
  }
  itemId = await addItem('Basketball', 50);
  lastUnitId = await addItem('Ladder', 1);

  const itemRepo = createItemRepo(pool);
  app = createApp({
    auth: createAuthService({ users: { findByEmail: async () => null }, jwtSecret: TEST_SECRET }),
    items: createItemService({ items: itemRepo }),
    loans: createLoanService({ loans: createLoanRepo(pool), items: itemRepo, maxActiveLoans: 100 }),
  });
});

// Other test files leave queued emails behind; start each test with an empty queue so a
// worker here only sees jobs this test made.
beforeEach(async () => {
  if (pool) await pool.query('DELETE FROM email_outbox');
});

after(async () => {
  if (pool) await pool.end();
});

const claim = (item = itemId) =>
  request(app)
    .post('/loans')
    .set('Authorization', `Bearer ${tokenFor(ana)}`)
    .set('Idempotency-Key', randomUUID())
    .send({ itemTypeId: item });

const getLoan = (id) =>
  request(app)
    .get(`/loans/${id}`)
    .set('Authorization', `Bearer ${tokenFor(ana)}`);

const quiet = () => {};

test('a claim queues exactly one email, keyed by the loan id', opts, async () => {
  const res = await claim().set('X-Request-Id', 'trace-1234-abcd');
  assert.strictEqual(res.status, 201);
  assert.strictEqual(res.body.emailStatus, 'pending');
  const row = await outbox.findByLoan(res.body.id);
  assert.strictEqual(row.status, 'pending');
  assert.strictEqual(row.idempotency_key, res.body.id);
  assert.strictEqual(row.attempts, 0);
  assert.strictEqual(row.request_id, 'trace-1234-abcd');
  assert.strictEqual(res.headers['x-request-id'], 'trace-1234-abcd');
});

test('a refused claim queues no email', opts, async () => {
  assert.strictEqual((await claim(lastUnitId)).status, 201);
  const refused = await claim(lastUnitId);
  assert.strictEqual(refused.status, 409);
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM email_outbox');
  assert.strictEqual(rows[0].n, 1);
});

test('two workers polling at once never take the same job', opts, async () => {
  for (let i = 0; i < 6; i++) assert.strictEqual((await claim()).status, 201);
  const [a, b] = await Promise.all([outbox.claimDue(4, 30000), outbox.claimDue(4, 30000)]);
  const ids = [...a, ...b].map((job) => job.id);
  assert.strictEqual(ids.length, 6);
  assert.strictEqual(new Set(ids).size, 6);
  // Leased jobs are not handed out again while the lease holds.
  assert.deepStrictEqual(await outbox.claimDue(10, 30000), []);
});

test('a job whose worker died is picked up again once its lease runs out', opts, async () => {
  const loan = (await claim()).body;
  const [first] = await outbox.claimDue(1, 30000);
  assert.strictEqual(first.loanId, loan.id);
  await pool.query("UPDATE email_outbox SET locked_until = now() - interval '1 second'");
  const [again] = await outbox.claimDue(1, 30000);
  assert.strictEqual(again.id, first.id);
  assert.strictEqual(again.attempts, 2);
});

test('the worker sends the email and the loan shows it as sent', opts, async () => {
  const loan = (await claim()).body;
  const sent = [];
  const mailer = {
    name: 'fake',
    async send(email) {
      sent.push(email);
      return { id: 'msg_ok' };
    },
  };
  const worker = createEmailWorker({ outbox, mailer, log: quiet });
  assert.deepStrictEqual(await worker.runOnce(), ['sent']);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].idempotencyKey, loan.id);
  assert.match(sent[0].text, new RegExp(loan.pickupCode));
  const row = await outbox.findByLoan(loan.id);
  assert.strictEqual(row.status, 'sent');
  assert.strictEqual(row.provider_id, 'msg_ok');
  assert.strictEqual((await getLoan(loan.id)).body.emailStatus, 'sent');
});

test(
  'with the provider unreachable, the worker retries then fails; the loan stays held',
  opts,
  async () => {
    const loan = (await claim()).body;
    const mailer = createResendClient({
      apiUrl: 'http://127.0.0.1:9', // nothing listens here
      apiKey: 'test-key',
      from: 'Dibs <noreply@dibs.test>',
      timeoutMs: 500,
    });
    const worker = createEmailWorker({
      outbox,
      mailer,
      maxAttempts: 3,
      baseDelayMs: 1,
      maxDelayMs: 1,
      log: quiet,
    });
    const outcomes = [];
    for (let i = 0; i < 20 && outcomes.at(-1) !== 'failed'; i++) {
      outcomes.push(...(await worker.runOnce()));
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.deepStrictEqual(outcomes, ['retry', 'retry', 'failed']);
    const row = await outbox.findByLoan(loan.id);
    assert.strictEqual(row.status, 'failed');
    assert.strictEqual(row.attempts, 3);
    assert.match(row.last_error, /reach/);
    const after = (await getLoan(loan.id)).body;
    assert.strictEqual(after.status, 'held');
    assert.strictEqual(after.emailStatus, 'failed');
  },
);
