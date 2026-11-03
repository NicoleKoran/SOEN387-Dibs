const { test } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp } = require('../src/app');

test('GET /healthz returns 200 and status ok', async () => {
  const res = await request(createApp()).get('/healthz');
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(res.body, { status: 'ok' });
});

test('x-powered-by header is not sent', async () => {
  const res = await request(createApp()).get('/healthz');
  assert.strictEqual(res.headers['x-powered-by'], undefined);
});
