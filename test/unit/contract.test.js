const { test } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { buildApp } = require('../helpers');

const { app } = buildApp();

test('serves the contract at /openapi.yaml', async () => {
  const res = await request(app).get('/openapi.yaml');
  assert.strictEqual(res.status, 200);
  assert.match(res.text, /openapi: 3\.1\.0/);
});

test('serves Swagger UI at /docs', async () => {
  const res = await request(app).get('/docs/');
  assert.strictEqual(res.status, 200);
  assert.match(res.text, /swagger-ui/i);
});

test('rejects a protected route without a token as problem details', async () => {
  const res = await request(app).get('/items');
  assert.strictEqual(res.status, 401);
  assert.match(res.headers['content-type'], /application\/problem\+json/);
  assert.strictEqual(res.body.status, 401);
  assert.strictEqual(res.body.type, 'unauthorized');
});

test('rejects a body that breaks the contract with 400 and field errors', async () => {
  const res = await request(app).post('/auth/token').send({ email: 'not-an-email' });
  assert.strictEqual(res.status, 400);
  assert.ok(Array.isArray(res.body.errors) && res.body.errors.length > 0);
});

test('rejects malformed JSON with 400, no stack trace', async () => {
  const res = await request(app)
    .post('/auth/token')
    .set('Content-Type', 'application/json')
    .send('{"email":');
  assert.strictEqual(res.status, 400);
  assert.strictEqual(res.body.detail, 'Request body is not valid JSON.');
  assert.doesNotMatch(res.text, /at .*\.js:\d+/);
});

test('unknown route returns 404 problem details', async () => {
  const res = await request(app).get('/nope');
  assert.strictEqual(res.status, 404);
  assert.strictEqual(res.body.type, 'not-found');
});

test('rejects a claim without Idempotency-Key', async () => {
  const res = await request(app)
    .post('/loans')
    .set('Authorization', 'Bearer x')
    .send({ itemTypeId: '7f1c2d3e-0000-4000-8000-000000000001' });
  assert.strictEqual(res.status, 400);
});
