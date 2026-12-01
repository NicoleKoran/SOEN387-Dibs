// Cancelling a hold, with fakes (issue #52).
const { test } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createLoanService } = require('../../src/services/loans');
const { buildApp, tokenFor, USERS, BUILDING_A } = require('../helpers');

const [ana, sam] = USERS;
const LOAN_ID = 'eeeeeeee-0000-4000-8000-000000000001';

function user(record) {
  return { id: record.id, role: record.role, buildingId: record.building_id };
}

function repo(status) {
  const loan = {
    id: LOAN_ID,
    itemTypeId: 'ball',
    itemName: 'Basketball',
    borrowerId: ana.id,
    borrowerName: 'Ana',
    buildingId: BUILDING_A,
    status,
    pickupCode: '424242',
    createdAt: '2026-11-06T15:00:00.000Z',
    pickupDeadline: '2026-11-06T15:30:00.000Z',
    pickedUpAt: null,
    dueAt: null,
    returnedAt: null,
    loanHours: 4,
    overdue: false,
    emailStatus: 'pending',
  };
  return {
    loan,
    async findById(id) {
      return id === loan.id ? { ...loan } : null;
    },
    async cancelHeld(id) {
      if (loan.id !== id || loan.status !== 'held') return null;
      loan.status = 'cancelled';
      loan.emailStatus = 'skipped';
      return { ...loan };
    },
  };
}

function service(status) {
  const loans = repo(status);
  return {
    loans,
    service: createLoanService({
      loans,
      items: {
        async findById() {
          return null;
        },
      },
    }),
  };
}

test('the borrower can cancel a hold, and a second cancel returns the same loan', async () => {
  const { service: loans } = service('held');
  const first = await loans.cancel(user(ana), LOAN_ID);
  assert.strictEqual(first.status, 'cancelled');
  const again = await loans.cancel(user(ana), LOAN_ID);
  assert.strictEqual(again.id, first.id);
  assert.strictEqual(again.status, 'cancelled');
});

test('staff who can see the loan still cannot cancel it', async () => {
  const { service: loans } = service('held');
  await assert.rejects(loans.cancel(user(sam), LOAN_ID), (err) => {
    assert.strictEqual(err.status, 403);
    return true;
  });
});

test('a checked-out loan cannot be cancelled', async () => {
  const { service: loans } = service('checked_out');
  await assert.rejects(loans.cancel(user(ana), LOAN_ID), (err) => {
    assert.strictEqual(err.status, 409);
    assert.strictEqual(err.problemType, 'invalid-state');
    return true;
  });
});

test('POST /loans/{id}/cancel is the borrower-only route', async () => {
  const { service: loans } = service('held');
  const { app } = buildApp({ loans });
  const res = await request(app)
    .post(`/loans/${LOAN_ID}/cancel`)
    .set('Authorization', `Bearer ${tokenFor(ana)}`);
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.status, 'cancelled');
  assert.strictEqual(res.body.pickupCode, undefined);
});
