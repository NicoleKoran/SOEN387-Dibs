// Hold expiry and the overdue block, with fakes: no database (issue #24).
const { test } = require('node:test');
const assert = require('node:assert');
const { createLoanService } = require('../../src/services/loans');
const { createExpiryWorker } = require('../../src/workers/expiry-worker');

const NOW = new Date('2026-11-06T15:00:00.000Z');
const USER = { id: 'ana', role: 'resident', buildingId: 'bldg' };
const ITEM = {
  id: 'ball',
  buildingId: 'bldg',
  name: 'Basketball',
  eligibleRoles: ['resident'],
  loanHours: 4,
};

function items() {
  return {
    async findById(id) {
      return id === ITEM.id ? ITEM : null;
    },
  };
}

function loansRepo(seed = []) {
  const rows = seed.map((loan) => ({ ...loan }));
  return {
    rows,
    async hasOverdue(borrowerId) {
      return rows.some((loan) => loan.borrowerId === borrowerId && loan.overdue);
    },
    async countActive() {
      return 0;
    },
    async findClaimByKey() {
      return null;
    },
    async findById(id) {
      return rows.find((loan) => loan.id === id) || null;
    },
    async createHeld() {
      return { error: 'overdue' };
    },
    async listDueHolds(asOf) {
      return rows
        .filter((loan) => loan.status === 'held' && new Date(loan.pickupDeadline) <= asOf)
        .map((loan) => loan.id);
    },
    async expireHeld(id) {
      const loan = rows.find((row) => row.id === id && row.status === 'held');
      if (!loan) return null;
      loan.status = 'expired';
      return loan;
    },
  };
}

function service(repo) {
  return createLoanService({
    loans: repo,
    items: items(),
    now: () => NOW,
    code: () => '123456',
  });
}

test('an overdue loan blocks a new claim with 409 overdue', async () => {
  const repo = loansRepo([
    { id: 'late', borrowerId: USER.id, status: 'checked_out', overdue: true },
  ]);
  await assert.rejects(service(repo).claim(USER, { itemTypeId: ITEM.id }), (err) => {
    assert.strictEqual(err.status, 409);
    assert.strictEqual(err.problemType, 'overdue');
    return true;
  });
});

test('the repository overdue result is mapped even when the earlier check missed it', async () => {
  const repo = loansRepo();
  repo.hasOverdue = async () => false;
  await assert.rejects(service(repo).claim(USER, { itemTypeId: ITEM.id }), (err) => {
    assert.strictEqual(err.problemType, 'overdue');
    return true;
  });
});

test('releaseExpiredHolds expires only holds whose window has closed', async () => {
  const repo = loansRepo([
    { id: 'due', status: 'held', pickupDeadline: '2026-11-06T14:00:00.000Z' },
    { id: 'open', status: 'held', pickupDeadline: '2026-11-06T16:00:00.000Z' },
    { id: 'out', status: 'checked_out', pickupDeadline: '2026-11-06T14:00:00.000Z' },
  ]);
  const released = await service(repo).releaseExpiredHolds();
  assert.strictEqual(released, 1);
  assert.strictEqual(repo.rows.find((loan) => loan.id === 'due').status, 'expired');
  assert.strictEqual(repo.rows.find((loan) => loan.id === 'open').status, 'held');
  assert.strictEqual(repo.rows.find((loan) => loan.id === 'out').status, 'checked_out');
});

test('a hold that was picked up between the list and the update is left alone', async () => {
  const repo = loansRepo([
    { id: 'due', status: 'held', pickupDeadline: '2026-11-06T14:00:00.000Z' },
  ]);
  repo.expireHeld = async () => null;
  assert.strictEqual(await service(repo).releaseExpiredHolds(), 0);
  assert.strictEqual(repo.rows[0].status, 'held');
});

test('the expiry worker reports how many holds one pass released', async () => {
  const loans = {
    async releaseExpiredHolds() {
      return 2;
    },
  };
  const worker = createExpiryWorker({ loans, log: () => {} });
  assert.strictEqual(await worker.runOnce(), 2);
});
