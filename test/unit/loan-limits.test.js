const { test } = require('node:test');
const assert = require('node:assert');
const { randomUUID } = require('node:crypto');
const request = require('supertest');
const { createLoanService } = require('../../src/services/loans');
const { buildApp, fakeItemRepo, tokenFor, USERS, BUILDING_A } = require('../helpers');

const [ana, sam, maria, zed] = USERS;
const BALL = 'cccccccc-0000-4000-8000-000000000001';
const LADDER = 'cccccccc-0000-4000-8000-000000000002';
const KAYAK = 'cccccccc-0000-4000-8000-000000000003';

const ITEMS = [
  {
    id: BALL,
    buildingId: BUILDING_A,
    name: 'Basketball',
    description: null,
    count: 5,
    available: 5,
    eligibleRoles: ['resident', 'staff'],
    loanHours: 4,
  },
  {
    id: LADDER,
    buildingId: BUILDING_A,
    name: 'Folding ladder',
    description: null,
    count: 1,
    available: 1,
    eligibleRoles: ['staff'],
    loanHours: 2,
  },
  {
    id: KAYAK,
    buildingId: '22222222-2222-4222-8222-222222222222',
    name: 'Kayak',
    description: null,
    count: 2,
    available: 2,
    eligibleRoles: ['resident'],
    loanHours: 6,
  },
];

function user(record) {
  return { id: record.id, role: record.role, buildingId: record.building_id };
}

function fakeClaims(seed = []) {
  const rows = seed.map((loan) => ({ ...loan }));
  return {
    rows,
    failStock: false,
    async findClaimByKey() {
      return null;
    },
    async countActive(borrowerId) {
      return rows.filter(
        (loan) =>
          loan.borrowerId === borrowerId &&
          (loan.status === 'held' || loan.status === 'checked_out'),
      ).length;
    },
    async hasOverdue() {
      return false;
    },
    async createHeld(input) {
      if (this.failStock) return { error: 'none-available' };
      const loan = {
        id: randomUUID(),
        itemTypeId: input.itemTypeId,
        itemName: 'Basketball',
        borrowerId: input.borrowerId,
        status: 'held',
        createdAt: '2026-11-06T15:00:00.000Z',
        pickupDeadline: input.pickupDeadline,
        pickedUpAt: null,
        dueAt: null,
        returnedAt: null,
        overdue: false,
      };
      rows.push(loan);
      return { loan };
    },
  };
}

function setup(loanSeed = [], maxActiveLoans = 3) {
  const items = fakeItemRepo(ITEMS);
  const claims = fakeClaims(loanSeed);
  const loans = createLoanService({
    loans: claims,
    items,
    maxActiveLoans,
    now: () => new Date('2026-11-06T15:00:00.000Z'),
    code: () => '123456',
  });
  const { app } = buildApp({ loans });
  return { app, items, claims, loans };
}

const auth = (record) => ({ Authorization: `Bearer ${tokenFor(record)}` });

function claim(app, person, itemTypeId) {
  return request(app)
    .post('/loans')
    .set(auth(person))
    .set('Idempotency-Key', randomUUID())
    .send({ itemTypeId });
}

test('service: a role that cannot borrow the item is refused and nothing is stored', async () => {
  const { loans, claims } = setup();
  await assert.rejects(loans.claim(user(ana), { itemTypeId: LADDER }), (err) => {
    assert.strictEqual(err.status, 403);
    assert.strictEqual(err.problemType, 'not-eligible');
    return true;
  });
  assert.strictEqual(claims.rows.length, 0);
});

test('service: the fourth active loan is refused', async () => {
  const existing = [1, 2, 3].map((n) => ({
    id: `dddddddd-0000-4000-8000-00000000000${n}`,
    borrowerId: ana.id,
    status: n === 3 ? 'checked_out' : 'held',
  }));
  const { loans, claims } = setup(existing);
  await assert.rejects(loans.claim(user(ana), { itemTypeId: BALL }), (err) => {
    assert.strictEqual(err.status, 409);
    assert.strictEqual(err.problemType, 'loan-limit');
    return true;
  });
  assert.strictEqual(claims.rows.length, 3);
});

test('service: returned loans do not count, and the limit is configurable', async () => {
  const returned = [1, 2, 3].map((n) => ({
    id: `dddddddd-0000-4000-8000-00000000000${n}`,
    borrowerId: ana.id,
    status: 'returned',
  }));
  const { loans } = setup(returned, 1);
  const { loan: first } = await loans.claim(user(ana), { itemTypeId: BALL });
  assert.strictEqual(first.status, 'held');
  assert.strictEqual(first.pickupDeadline.toISOString(), '2026-11-06T15:30:00.000Z');
  await assert.rejects(
    loans.claim(user(ana), { itemTypeId: BALL }),
    (err) => err.problemType === 'loan-limit',
  );
});

test('service: an item in another building is hidden', async () => {
  const { loans } = setup();
  await assert.rejects(loans.claim(user(ana), { itemTypeId: KAYAK }), (err) => err.status === 404);
});

test('claiming an item your role cannot borrow returns 403 not-eligible', async () => {
  const { app } = setup();
  const res = await claim(app, ana, LADDER);
  assert.strictEqual(res.status, 403);
  assert.strictEqual(res.body.type, 'not-eligible');
  const staff = await claim(app, sam, LADDER);
  assert.strictEqual(staff.status, 201);
  const manager = await claim(setup().app, maria, LADDER);
  assert.strictEqual(manager.status, 403);
  assert.strictEqual(manager.body.type, 'not-eligible');
});

test('a fourth active loan returns 409 loan-limit', async () => {
  const { app } = setup();
  for (let n = 0; n < 3; n += 1) {
    const res = await claim(app, ana, BALL);
    assert.strictEqual(res.status, 201, `claim ${n + 1}`);
    assert.strictEqual(res.body.overdue, false);
    assert.match(res.headers.location, /^\/loans\//);
  }
  const fourth = await claim(app, ana, BALL);
  assert.strictEqual(fourth.status, 409);
  assert.strictEqual(fourth.body.type, 'loan-limit');
});

test('an empty pool returns 409 none-available', async () => {
  const { app, claims } = setup();
  claims.failStock = true;
  const res = await claim(app, ana, BALL);
  assert.strictEqual(res.status, 409);
  assert.strictEqual(res.body.type, 'none-available');
});

test('a resident cannot claim an item from another building', async () => {
  const { app } = setup();
  const res = await claim(app, zed, BALL);
  assert.strictEqual(res.status, 404);
});
