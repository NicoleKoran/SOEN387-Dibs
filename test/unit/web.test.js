const { test } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { buildApp } = require('../helpers');

test('GET /app/ serves the web app without a token', async () => {
  const res = await request(buildApp().app).get('/app/');
  assert.strictEqual(res.status, 200);
  assert.match(res.headers['content-type'], /text\/html/);
  assert.match(res.text, /<title>Dibs<\/title>/);
});

test('GET /app/app.js and /app/app.css are served', async () => {
  const { app } = buildApp();
  const js = await request(app).get('/app/app.js');
  assert.strictEqual(js.status, 200);
  assert.match(js.headers['content-type'], /javascript/);
  const css = await request(app).get('/app/app.css');
  assert.strictEqual(css.status, 200);
  assert.match(css.headers['content-type'], /css/);
});

test('the site root sends people to the web app', async () => {
  const res = await request(buildApp().app).get('/');
  assert.strictEqual(res.status, 302);
  assert.strictEqual(res.headers.location, '/app/');
});

test('the web app gets no special access to the API', async () => {
  const res = await request(buildApp().app).get('/items').set('Referer', 'http://localhost/app/');
  assert.strictEqual(res.status, 401);
});
