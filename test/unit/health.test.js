const { test } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { buildApp } = require('../helpers');

test('GET /healthz returns 200 and status ok', async () => {
  const res = await request(buildApp().app).get('/healthz');
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(res.body, { status: 'ok' });
});

test('x-powered-by header is not sent', async () => {
  const res = await request(buildApp().app).get('/healthz');
  assert.strictEqual(res.headers['x-powered-by'], undefined);
});

test('GET /readyz is 200 when the database answers and 503 when it does not', async () => {
  const up = buildApp({ ping: async () => {} }).app;
  const ok = await request(up).get('/readyz');
  assert.strictEqual(ok.status, 200);
  assert.deepStrictEqual(ok.body, { status: 'ok' });

  const down = buildApp({
    ping: async () => {
      throw new Error('connection refused');
    },
  }).app;
  const res = await request(down).get('/readyz');
  assert.strictEqual(res.status, 503);
  assert.deepStrictEqual(res.body, { status: 'not-ready' });
});

test('GET /readyz is 503 when the app was not given a database', async () => {
  const res = await request(buildApp().app).get('/readyz');
  assert.strictEqual(res.status, 503);
});
