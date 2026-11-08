// Calls a listening server and checks every response against openapi/dibs.yaml.
// Needs TEST_DATABASE_URL pointing at a database this file may migrate and seed.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { createPool } = require('../../src/data/db');
const { createUserRepo } = require('../../src/data/users');
const { createItemRepo } = require('../../src/data/items');
const { createLoanRepo } = require('../../src/data/loans');
const { createAuthService } = require('../../src/services/auth');
const { createItemService } = require('../../src/services/items');
const { createLoanService } = require('../../src/services/loans');
const { createApp } = require('../../src/app');
const { loadSpec } = require('../../src/contract');
const { seed } = require('../../scripts/seed');
const { assertMatchesContract } = require('../openapi-response');

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'TEST_DATABASE_URL not set' };
const PASSWORD = 'conformance-password';
const SECRET = 'test-secret-that-is-at-least-32-characters-long';

let pool;
let server;
let base;
const spec = loadSpec();

function migrate() {
  execFileSync('npx', ['node-pg-migrate', 'up', '--migrations-dir', 'migrations'], {
    cwd: path.join(__dirname, '..', '..'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'ignore',
  });
}

// `route` is the contract path; `params` fills its {placeholders}.
async function call(method, route, { token, body, query, params = {}, headers = {} } = {}) {
  const filled = route.replace(/\{(\w+)\}/g, (_, name) => params[name]);
  const pathAndQuery = query ? `${filled}?${new URLSearchParams(query)}` : filled;
  const res = await fetch(base + pathAndQuery, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const parsed = text ? JSON.parse(text) : undefined;
  assertMatchesContract(spec, {
    method,
    route,
    status: res.status,
    contentType: res.headers.get('content-type'),
    body: parsed,
  });
  return { status: res.status, body: parsed };
}

before(async () => {
  if (!url) return;
  pool = createPool(url);
  // Own the schema so a previous run's seed password cannot linger.
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  migrate();
  await seed(pool, PASSWORD);
  const itemRepo = createItemRepo(pool);
  const app = createApp({
    auth: createAuthService({
      users: createUserRepo(pool),
      jwtSecret: SECRET,
      tokenTtlSeconds: 600,
    }),
    items: createItemService({ items: itemRepo }),
    loans: createLoanService({
      loans: createLoanRepo(pool),
      items: itemRepo,
      code: () => '123456',
    }),
  });
  server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (pool) await pool.end();
});

test('responses from the running service match the contract', opts, async () => {
  const health = await call('GET', '/healthz');
  assert.strictEqual(health.body.status, 'ok');

  const badLogin = await call('POST', '/auth/token', {
    body: { email: 'ana@dibs.test', password: 'wrong-password' },
  });
  assert.strictEqual(badLogin.status, 401);
  assert.strictEqual(badLogin.body.type, 'unauthorized');

  const ana = await call('POST', '/auth/token', {
    body: { email: 'ana@dibs.test', password: PASSWORD },
  });
  assert.strictEqual(ana.status, 200);
  assert.strictEqual(ana.body.tokenType, 'Bearer');

  const anonymous = await call('GET', '/items');
  assert.strictEqual(anonymous.status, 401);

  const list = await call('GET', '/items', { token: ana.body.accessToken });
  assert.strictEqual(list.status, 200);
  assert.ok(list.body.items.some((item) => item.name === 'Basketball'));

  const maria = await call('POST', '/auth/token', {
    body: { email: 'maria@dibs.test', password: PASSWORD },
  });
  const name = `Conformance paddle ${randomUUID().slice(0, 8)}`;
  const created = await call('POST', '/items', {
    token: maria.body.accessToken,
    body: { name, count: 1, eligibleRoles: ['resident'], loanHours: 2 },
  });
  assert.strictEqual(created.status, 201);
  assert.strictEqual(created.body.name, name);

  const denied = await call('POST', '/items', {
    token: ana.body.accessToken,
    body: {
      name: `Resident item ${randomUUID().slice(0, 8)}`,
      count: 1,
      eligibleRoles: ['resident'],
      loanHours: 2,
    },
  });
  assert.strictEqual(denied.status, 403);
  assert.strictEqual(denied.body.type, 'forbidden');

  const duplicate = await call('POST', '/items', {
    token: maria.body.accessToken,
    body: { name, count: 1, eligibleRoles: ['resident'], loanHours: 2 },
  });
  assert.strictEqual(duplicate.status, 409);
  assert.strictEqual(duplicate.body.type, 'duplicate-item');
});

test('loan responses from the running service match the contract', opts, async () => {
  const login = async (email) =>
    (await call('POST', '/auth/token', { body: { email, password: PASSWORD } })).body.accessToken;
  const ana = await login('ana@dibs.test');
  const ben = await login('ben@dibs.test');
  const sam = await login('sam@dibs.test');

  const items = await call('GET', '/items', { token: sam });
  const ball = items.body.items.find((item) => item.name === 'Basketball');
  const ladder = items.body.items.find((item) => item.name === 'Folding ladder');

  const notEligible = await call('POST', '/loans', {
    token: ana,
    headers: { 'idempotency-key': randomUUID() },
    body: { itemTypeId: ladder.id },
  });
  assert.strictEqual(notEligible.status, 403);
  assert.strictEqual(notEligible.body.type, 'not-eligible');

  const claimed = await call('POST', '/loans', {
    token: ana,
    headers: { 'idempotency-key': randomUUID() },
    body: { itemTypeId: ball.id },
  });
  assert.strictEqual(claimed.status, 201);
  assert.strictEqual(claimed.body.status, 'held');
  const params = { loanId: claimed.body.id };

  const mine = await call('GET', '/loans', { token: ana, query: { mine: 'true' } });
  assert.strictEqual(mine.status, 200);
  assert.ok(mine.body.loans.some((loan) => loan.id === claimed.body.id));

  const own = await call('GET', '/loans/{loanId}', { token: ana, params });
  assert.strictEqual(own.status, 200);

  const hidden = await call('GET', '/loans/{loanId}', { token: ben, params });
  assert.strictEqual(hidden.status, 404);

  const wrongCode = await call('POST', '/loans/{loanId}/pickup', {
    token: sam,
    params,
    body: { code: '000000' },
  });
  assert.strictEqual(wrongCode.status, 422);

  const picked = await call('POST', '/loans/{loanId}/pickup', {
    token: sam,
    params,
    body: { code: '123456' },
  });
  assert.strictEqual(picked.status, 200);
  assert.strictEqual(picked.body.status, 'checked_out');

  const returned = await call('POST', '/loans/{loanId}/return', { token: sam, params, body: {} });
  assert.strictEqual(returned.status, 200);
  assert.strictEqual(returned.body.status, 'returned');

  const again = await call('POST', '/loans/{loanId}/return', { token: sam, params, body: {} });
  assert.strictEqual(again.status, 409);
  assert.strictEqual(again.body.type, 'invalid-state');
});
