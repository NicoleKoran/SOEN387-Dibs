const { test } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { buildApp } = require('../helpers');

test('GET /demo/ serves the demo page without a token', async () => {
  const res = await request(buildApp().app).get('/demo/');
  assert.strictEqual(res.status, 200);
  assert.match(res.headers['content-type'], /text\/html/);
  assert.match(res.text, /<title>Dibs demo<\/title>/);
});

test('GET /demo/demo.js serves the script', async () => {
  const res = await request(buildApp().app).get('/demo/demo.js');
  assert.strictEqual(res.status, 200);
  assert.match(res.headers['content-type'], /javascript/);
});

test('the demo page gets no special access to the API', async () => {
  const res = await request(buildApp().app).get('/items').set('Referer', 'http://localhost/demo/');
  assert.strictEqual(res.status, 401);
});
