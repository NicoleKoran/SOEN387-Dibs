const { test } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const express = require('express');
const { createAuthService } = require('../../src/services/auth');
const { requireAuth } = require('../../src/routes/authenticate');
const { errorHandler } = require('../../src/routes/errors');
const { buildApp, fakeUserRepo, TEST_SECRET, PASSWORD, USERS } = require('../helpers');

const { app } = buildApp();
const auth = createAuthService({ users: fakeUserRepo(), jwtSecret: TEST_SECRET });

// A tiny app with one protected route, to test the middleware on its own.
const protectedApp = express();
protectedApp.use(requireAuth({ auth }));
protectedApp.get('/me', (req, res) => res.json(req.user));
protectedApp.use(errorHandler);

async function tokenFor(email) {
  const res = await request(app).post('/auth/token').send({ email, password: PASSWORD });
  return res.body.accessToken;
}

// --- #8 sign in ---------------------------------------------------------------

test('signing in returns a bearer token with user, role and building', async () => {
  const res = await request(app)
    .post('/auth/token')
    .send({ email: 'ana@dibs.test', password: PASSWORD });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.tokenType, 'Bearer');
  assert.strictEqual(res.body.expiresIn, 3600);
  const claims = jwt.verify(res.body.accessToken, TEST_SECRET, { algorithms: ['HS256'] });
  assert.strictEqual(claims.sub, USERS[0].id);
  assert.strictEqual(claims.role, 'resident');
  assert.strictEqual(claims.building, USERS[0].building_id);
});

test('email is matched case-insensitively', async () => {
  const res = await request(app)
    .post('/auth/token')
    .send({ email: 'ANA@dibs.test', password: PASSWORD });
  assert.strictEqual(res.status, 200);
});

test('wrong password and unknown email give the same 401', async () => {
  const wrong = await request(app)
    .post('/auth/token')
    .send({ email: 'ana@dibs.test', password: 'nope' });
  const unknown = await request(app)
    .post('/auth/token')
    .send({ email: 'who@dibs.test', password: 'nope' });
  assert.strictEqual(wrong.status, 401);
  assert.strictEqual(unknown.status, 401);
  const strip = ({ requestId: _id, ...rest }) => rest;
  assert.deepStrictEqual(strip(wrong.body), strip(unknown.body));
  assert.match(wrong.headers['content-type'], /problem\+json/);
});

// --- #9 authenticated requests ------------------------------------------------

test('a valid token sets req.user', async () => {
  const token = await tokenFor('sam@dibs.test');
  const res = await request(protectedApp).get('/me').set('Authorization', `Bearer ${token}`);
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(res.body, {
    id: USERS[1].id,
    role: 'staff',
    buildingId: USERS[1].building_id,
  });
});

test('missing token gives 401', async () => {
  const res = await request(protectedApp).get('/me');
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.type, 'unauthorized');
});

test('DEMO ATTACK: editing the role claim breaks the signature and gives 401', async () => {
  const token = await tokenFor('ana@dibs.test');
  const [header, payload, signature] = token.split('.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
  claims.role = 'staff';
  const forged = [
    header,
    Buffer.from(JSON.stringify(claims)).toString('base64url'),
    signature,
  ].join('.');

  const res = await request(protectedApp).get('/me').set('Authorization', `Bearer ${forged}`);
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.detail, 'Token is invalid.');
});

test('a token with alg "none" is rejected', async () => {
  const unsigned = jwt.sign({ role: 'manager', building: USERS[0].building_id }, null, {
    algorithm: 'none',
    subject: USERS[0].id,
  });
  const res = await request(protectedApp).get('/me').set('Authorization', `Bearer ${unsigned}`);
  assert.strictEqual(res.status, 401);
});

test('a token signed with another secret is rejected', async () => {
  const other = jwt.sign({ role: 'resident', building: USERS[0].building_id }, 'x'.repeat(40), {
    subject: USERS[0].id,
  });
  const res = await request(protectedApp).get('/me').set('Authorization', `Bearer ${other}`);
  assert.strictEqual(res.status, 401);
});

test('an expired token is rejected', async () => {
  const expired = jwt.sign(
    { role: 'resident', building: USERS[0].building_id, exp: Math.floor(Date.now() / 1000) - 10 },
    TEST_SECRET,
    { subject: USERS[0].id },
  );
  const res = await request(protectedApp).get('/me').set('Authorization', `Bearer ${expired}`);
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.detail, 'Token has expired.');
});

test('a token with an unknown role is rejected', async () => {
  const odd = jwt.sign({ role: 'admin', building: USERS[0].building_id }, TEST_SECRET, {
    subject: USERS[0].id,
  });
  const res = await request(protectedApp).get('/me').set('Authorization', `Bearer ${odd}`);
  assert.strictEqual(res.status, 401);
});

test('protected API routes need a token even when the request is otherwise valid', async () => {
  const res = await request(app).get('/items').set('Authorization', 'Bearer not-a-jwt');
  assert.strictEqual(res.status, 401);
});
