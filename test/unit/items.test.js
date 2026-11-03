const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createItemService } = require('../../src/services/items');
const { buildApp, fakeItemRepo, tokenFor, USERS, BUILDING_A, BUILDING_B } = require('../helpers');

const [ana, sam, maria, zed] = USERS;

const SEED = [
  {
    id: 'cccccccc-0000-4000-8000-000000000001',
    buildingId: BUILDING_A,
    name: 'Basketball',
    description: null,
    count: 5,
    available: 5,
    eligibleRoles: ['resident', 'staff'],
    loanHours: 4,
  },
  {
    id: 'cccccccc-0000-4000-8000-000000000002',
    buildingId: BUILDING_A,
    name: 'Folding ladder',
    description: null,
    count: 1,
    available: 1,
    eligibleRoles: ['staff'],
    loanHours: 2,
  },
  {
    id: 'cccccccc-0000-4000-8000-000000000003',
    buildingId: BUILDING_B,
    name: 'Kayak',
    description: null,
    count: 2,
    available: 2,
    eligibleRoles: ['resident'],
    loanHours: 6,
  },
];

let app;
beforeEach(() => {
  const repo = fakeItemRepo(SEED);
  ({ app } = buildApp({ items: createItemService({ items: repo }) }));
});

const auth = (u) => ({ Authorization: `Bearer ${tokenFor(u)}` });
const names = (res) => res.body.items.map((i) => i.name);

const ladder = { name: 'Cordless drill', count: 2, eligibleRoles: ['staff'], loanHours: 3 };

// --- #12 listing --------------------------------------------------------------

test('a resident sees only items residents may borrow, in their own building', async () => {
  const res = await request(app).get('/items').set(auth(ana));
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(names(res), ['Basketball']);
  assert.strictEqual(res.body.items[0].available, 5);
  assert.strictEqual(res.body.items[0].count, 5);
});

test('staff see staff items too', async () => {
  const res = await request(app).get('/items').set(auth(sam));
  assert.deepStrictEqual(names(res), ['Basketball', 'Folding ladder']);
});

test('a manager sees every item type in their building', async () => {
  const res = await request(app).get('/items').set(auth(maria));
  assert.deepStrictEqual(names(res), ['Basketball', 'Folding ladder']);
});

test('nobody sees another building’s items', async () => {
  const res = await request(app).get('/items').set(auth(zed));
  assert.deepStrictEqual(names(res), ['Kayak']);
});

test('empty description is left out of the response', async () => {
  const res = await request(app).get('/items').set(auth(ana));
  assert.ok(!('description' in res.body.items[0]));
});

// --- #11 registering ----------------------------------------------------------

test('a manager registers an item type in their own building', async () => {
  const res = await request(app).post('/items').set(auth(maria)).send(ladder);
  assert.strictEqual(res.status, 201);
  assert.strictEqual(res.body.buildingId, BUILDING_A);
  assert.strictEqual(res.body.available, 2);
  assert.match(res.headers.location, /^\/items\//);

  const staffView = await request(app).get('/items').set(auth(sam));
  assert.ok(names(staffView).includes('Cordless drill'));
  const residentView = await request(app).get('/items').set(auth(ana));
  assert.ok(!names(residentView).includes('Cordless drill'));
});

test('a resident cannot register an item type', async () => {
  const res = await request(app).post('/items').set(auth(ana)).send(ladder);
  assert.strictEqual(res.status, 403);
  assert.strictEqual(res.body.type, 'forbidden');
});

test('staff cannot register an item type', async () => {
  const res = await request(app).post('/items').set(auth(sam)).send(ladder);
  assert.strictEqual(res.status, 403);
});

test('a manager cannot choose another building (extra fields are rejected)', async () => {
  const res = await request(app)
    .post('/items')
    .set(auth(maria))
    .send({ ...ladder, buildingId: BUILDING_B });
  assert.strictEqual(res.status, 400);
});

test('a duplicate name in the same building gives 409', async () => {
  const res = await request(app)
    .post('/items')
    .set(auth(maria))
    .send({ ...ladder, name: 'Basketball' });
  assert.strictEqual(res.status, 409);
  assert.strictEqual(res.body.type, 'duplicate-item');
});

test('out-of-range values are rejected by the contract', async () => {
  for (const bad of [
    { count: 0 },
    { count: 501 },
    { loanHours: 0 },
    { loanHours: 169 },
    { eligibleRoles: [] },
    { eligibleRoles: ['admin'] },
  ]) {
    const res = await request(app)
      .post('/items')
      .set(auth(maria))
      .send({ ...ladder, ...bad });
    assert.strictEqual(res.status, 400, JSON.stringify(bad));
  }
});

// --- service rules on their own (no HTTP) -------------------------------------

test('service: a blank name is rejected with 422 even if HTTP validation is bypassed', async () => {
  const svc = createItemService({ items: fakeItemRepo() });
  const user = { id: maria.id, role: 'manager', buildingId: BUILDING_A };
  await assert.rejects(svc.createItem(user, { ...ladder, name: '   ' }), (e) => e.status === 422);
});

test('service: non-managers are refused before anything is stored', async () => {
  const repo = fakeItemRepo();
  const svc = createItemService({ items: repo });
  const user = { id: ana.id, role: 'resident', buildingId: BUILDING_A };
  await assert.rejects(svc.createItem(user, ladder), (e) => e.status === 403);
  assert.strictEqual(repo.rows.length, 0);
});
