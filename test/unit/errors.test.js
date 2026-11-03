const { test } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { buildApp, tokenFor, USERS } = require('../helpers');

const [ana, , maria] = USERS;
const auth = (u) => ({ Authorization: `Bearer ${tokenFor(u)}` });

function isProblem(res, status) {
  assert.strictEqual(res.status, status);
  assert.match(res.headers['content-type'], /^application\/problem\+json/);
  assert.strictEqual(res.body.status, status);
  assert.ok(typeof res.body.type === 'string' && res.body.type.length > 0);
  assert.ok(typeof res.body.title === 'string' && res.body.title.length > 0);
  assert.doesNotMatch(res.text, /\bat .+:\d+:\d+/, 'no stack trace');
}

test('400: wrong type in the body', async () => {
  const { app } = buildApp();
  const res = await request(app)
    .post('/items')
    .set(auth(maria))
    .send({ name: 'Ball', count: 'five', eligibleRoles: ['resident'], loanHours: 2 });
  isProblem(res, 400);
  assert.ok(res.body.errors.some((e) => e.path.includes('count')));
});

test('400: malformed JSON', async () => {
  const { app } = buildApp();
  const res = await request(app)
    .post('/auth/token')
    .set('Content-Type', 'application/json')
    .send('{');
  isProblem(res, 400);
});

test('401: no token', async () => {
  isProblem(await request(buildApp().app).get('/items'), 401);
});

test('403: wrong role', async () => {
  const res = await request(buildApp().app)
    .post('/items')
    .set(auth(ana))
    .send({ name: 'Ball', count: 1, eligibleRoles: ['resident'], loanHours: 2 });
  isProblem(res, 403);
});

test('404: unknown route', async () => {
  isProblem(await request(buildApp().app).get('/nowhere').set(auth(ana)), 404);
});

test('409: conflict from a domain rule', async () => {
  const { app } = buildApp();
  const body = { name: 'Ball', count: 1, eligibleRoles: ['resident'], loanHours: 2 };
  await request(app).post('/items').set(auth(maria)).send(body);
  isProblem(await request(app).post('/items').set(auth(maria)).send(body), 409);
});

test('413: body over 100 kB', async () => {
  const res = await request(buildApp().app)
    .post('/auth/token')
    .set('Content-Type', 'application/json')
    .send(JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(120 * 1024) }));
  isProblem(res, 413);
});

test('500: an unexpected error is generic, has a request id, and never leaks details', async () => {
  const boom = {
    async listItems() {
      throw new Error('connection to db-host-17 refused: password authentication failed');
    },
  };
  const { app } = buildApp({ items: boom });
  const original = console.error;
  console.error = () => {};
  try {
    const res = await request(app).get('/items').set(auth(ana));
    isProblem(res, 500);
    assert.strictEqual(res.body.detail, 'Something went wrong on our side.');
    assert.doesNotMatch(res.text, /db-host-17|password/);
    assert.strictEqual(res.body.requestId, res.headers['x-request-id']);
  } finally {
    console.error = original;
  }
});

test('every response carries X-Request-Id, reusing a sane incoming one', async () => {
  const { app } = buildApp();
  const mine = await request(app).get('/healthz').set('X-Request-Id', 'demo-req-0001');
  assert.strictEqual(mine.headers['x-request-id'], 'demo-req-0001');
  const odd = await request(app).get('/healthz').set('X-Request-Id', '<script>');
  assert.match(odd.headers['x-request-id'], /^[0-9a-f-]{36}$/);
});
