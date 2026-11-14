const { test } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createLoanService, pickupCodeFor } = require('../../src/services/loans');
const { buildApp, fakeLoanRepo, tokenFor, USERS, BUILDING_A, BUILDING_B } = require('../helpers');

const [ana, sam, maria, zed] = USERS;
const ben = {
  id: 'aaaaaaaa-0000-4000-8000-000000000010',
  role: 'resident',
  building_id: BUILDING_A,
};
const ITEM = 'cccccccc-0000-4000-8000-000000000001';
const ANA_LOAN = 'dddddddd-0000-4000-8000-000000000001';
const BEN_LOAN = 'dddddddd-0000-4000-8000-000000000002';

function loan(overrides) {
  return {
    id: ANA_LOAN,
    itemTypeId: ITEM,
    itemName: 'Basketball',
    borrowerId: ana.id,
    buildingId: BUILDING_A,
    status: 'held',
    pickupCode: '111111',
    createdAt: '2026-11-06T12:00:00.000Z',
    pickupDeadline: '2026-11-06T15:30:00.000Z',
    pickedUpAt: null,
    dueAt: null,
    returnedAt: null,
    loanHours: 4,
    ...overrides,
  };
}

const seed = [
  loan({}),
  loan({
    id: BEN_LOAN,
    borrowerId: ben.id,
    pickupCode: '222222',
    createdAt: '2026-11-06T13:00:00.000Z',
  }),
];

function user(record) {
  return { id: record.id, role: record.role, buildingId: record.building_id };
}

function service(rows = seed) {
  const repo = fakeLoanRepo(rows);
  return {
    repo,
    loans: createLoanService({ loans: repo, now: () => new Date('2026-11-06T15:00:00Z') }),
  };
}

const auth = (record) => ({ Authorization: `Bearer ${tokenFor(record)}` });

// --- service rules, no HTTP ---------------------------------------------------

test('service: a resident cannot read, pick up, or return someone else’s loan', async () => {
  const { repo, loans } = service();
  await assert.rejects(loans.getLoan(user(ana), BEN_LOAN), (err) => err.status === 404);
  await assert.rejects(loans.pickup(user(ana), BEN_LOAN, '222222'), (err) => err.status === 404);
  await assert.rejects(loans.returnLoan(user(ana), BEN_LOAN), (err) => err.status === 404);
  assert.strictEqual(repo.rows.find((row) => row.id === BEN_LOAN).status, 'held');
});

test('service: a missing loan is also 404', async () => {
  const { loans } = service();
  await assert.rejects(
    loans.getLoan(user(ana), 'dddddddd-0000-4000-8000-000000000099'),
    (err) => err.status === 404,
  );
});

test('service: staff and managers in the building can read a resident loan', async () => {
  const { loans } = service();
  assert.strictEqual((await loans.getLoan(user(sam), BEN_LOAN)).borrowerId, ben.id);
  assert.strictEqual((await loans.getLoan(user(maria), ANA_LOAN)).borrowerId, ana.id);
});

test('service: another building cannot see the loan', async () => {
  const { loans } = service();
  await assert.rejects(loans.getLoan(user(zed), ANA_LOAN), (err) => err.status === 404);
});

test('service: residents cannot list the whole building', async () => {
  const { loans } = service();
  await assert.rejects(loans.listLoans(user(ana), { mine: false }), (err) => err.status === 403);
  const mine = await loans.listLoans(user(ana), {});
  assert.deepStrictEqual(
    mine.map((row) => row.id),
    [ANA_LOAN],
  );
});

test('service: staff listing the building does not include the other building', async () => {
  const rows = [
    ...seed,
    loan({
      id: 'dddddddd-0000-4000-8000-000000000003',
      borrowerId: zed.id,
      buildingId: BUILDING_B,
    }),
  ];
  const { loans } = service(rows);
  const list = await loans.listLoans(user(sam), { mine: false });
  assert.deepStrictEqual(
    list.map((row) => row.id),
    [BEN_LOAN, ANA_LOAN],
  );
});

test('service: a resident pickup of their own loan is refused and does not check it out', async () => {
  const { repo, loans } = service();
  await assert.rejects(loans.pickup(user(ana), ANA_LOAN, '111111'), (err) => err.status === 403);
  assert.strictEqual(repo.rows.find((row) => row.id === ANA_LOAN).status, 'held');
});

// --- HTTP ---------------------------------------------------------------------

test('resident A cannot read, pick up, or return resident B’s loan', async () => {
  const repo = fakeLoanRepo(seed);
  const { app } = buildApp({ loans: createLoanService({ loans: repo }) });

  const read = await request(app).get(`/loans/${BEN_LOAN}`).set(auth(ana));
  assert.strictEqual(read.status, 404);
  assert.strictEqual(read.body.type, 'not-found');
  assert.ok(!('pickupCode' in (read.body || {})));

  const pickup = await request(app)
    .post(`/loans/${BEN_LOAN}/pickup`)
    .set(auth(ana))
    .send({ code: '222222' });
  assert.strictEqual(pickup.status, 404);

  const returned = await request(app).post(`/loans/${BEN_LOAN}/return`).set(auth(ana));
  assert.strictEqual(returned.status, 404);

  assert.strictEqual(repo.rows.find((row) => row.id === BEN_LOAN).status, 'held');
});

test('GET /loans?mine=true is only the caller’s loans, with their own pickup code', async () => {
  const { app } = buildApp({ loans: createLoanService({ loans: fakeLoanRepo(seed) }) });
  const res = await request(app).get('/loans').set(auth(ana));
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(
    res.body.loans.map((row) => row.id),
    [ANA_LOAN],
  );
  assert.strictEqual(res.body.loans[0].pickupCode, '111111');
  assert.strictEqual(res.body.loans[0].overdue, false);
});

test('staff can read a loan in their building, then pick it up and return it', async () => {
  const repo = fakeLoanRepo(seed);
  const { app } = buildApp({
    loans: createLoanService({ loans: repo, now: () => new Date('2026-11-06T15:00:00Z') }),
  });

  const seen = await request(app).get(`/loans/${BEN_LOAN}`).set(auth(sam));
  assert.strictEqual(seen.status, 200);
  assert.strictEqual(seen.body.borrowerId, ben.id);
  assert.ok(!('pickupCode' in seen.body), 'staff never see the pickup code');

  const picked = await request(app)
    .post(`/loans/${BEN_LOAN}/pickup`)
    .set(auth(sam))
    .send({ code: '222222' });
  assert.strictEqual(picked.status, 200);
  assert.strictEqual(picked.body.status, 'checked_out');
  assert.strictEqual(picked.body.dueAt, '2026-11-06T19:00:00.000Z');

  const back = await request(app).post(`/loans/${BEN_LOAN}/return`).set(auth(sam));
  assert.strictEqual(back.status, 200);
  assert.strictEqual(back.body.status, 'returned');
  assert.strictEqual(repo.rows.find((row) => row.id === ANA_LOAN).status, 'held');
});

test('a manager can read a building loan but cannot hand it over', async () => {
  const repo = fakeLoanRepo(seed);
  const { app } = buildApp({ loans: createLoanService({ loans: repo }) });
  const read = await request(app).get(`/loans/${ANA_LOAN}`).set(auth(maria));
  assert.strictEqual(read.status, 200);
  const pickup = await request(app)
    .post(`/loans/${ANA_LOAN}/pickup`)
    .set(auth(maria))
    .send({ code: '111111' });
  assert.strictEqual(pickup.status, 403);
  assert.strictEqual(repo.rows.find((row) => row.id === ANA_LOAN).status, 'held');
});

test('mine=false is forbidden for a resident and allowed for staff', async () => {
  const { app } = buildApp({ loans: createLoanService({ loans: fakeLoanRepo(seed) }) });
  const resident = await request(app).get('/loans').query({ mine: false }).set(auth(ana));
  assert.strictEqual(resident.status, 403);

  const staff = await request(app).get('/loans').query({ mine: false }).set(auth(sam));
  assert.strictEqual(staff.status, 200);
  assert.strictEqual(staff.body.loans.length, 2);
  assert.ok(
    staff.body.loans.every((row) => !('pickupCode' in row)),
    'no codes for staff',
  );

  const manager = await request(app).get('/loans').query({ mine: false }).set(auth(maria));
  assert.ok(
    manager.body.loans.every((row) => !('pickupCode' in row)),
    'no codes for managers',
  );
});

test('service: only the borrower sees the code, and only while the loan is held', () => {
  const held = loan({});
  assert.strictEqual(pickupCodeFor(user(ana), held), '111111');
  assert.strictEqual(pickupCodeFor(user(ben), held), undefined);
  assert.strictEqual(pickupCodeFor(user(sam), held), undefined);
  assert.strictEqual(pickupCodeFor(user(ana), loan({ status: 'checked_out' })), undefined);
});

test('service: a held loan past its pickup window cannot be picked up', async () => {
  const { loans, repo } = service([loan({ pickupDeadline: '2026-11-06T14:59:00.000Z' })]);
  await assert.rejects(
    loans.pickup(user(sam), ANA_LOAN, '111111'),
    (err) => err.status === 409 && err.problemType === 'invalid-state',
  );
  assert.strictEqual(repo.rows[0].status, 'held');
});
