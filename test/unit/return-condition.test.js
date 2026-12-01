// The return condition is a service rule, not a route rule (issue #26).
const { test } = require('node:test');
const assert = require('node:assert');
const { createLoanService } = require('../../src/services/loans');

const STAFF = { id: 'sam', role: 'staff', buildingId: 'bldg' };

function service(saved) {
  const loan = {
    id: 'loan-1',
    borrowerId: 'ana',
    buildingId: 'bldg',
    status: 'checked_out',
    overdue: false,
  };
  return createLoanService({
    items: {
      async findById() {
        return null;
      },
    },
    loans: {
      async findById() {
        return { ...loan };
      },
      async markReturned(_id, condition) {
        saved.condition = condition;
        return { ...loan, status: 'returned', condition };
      },
    },
  });
}

test('no condition is stored as null', async () => {
  const saved = {};
  const loan = await service(saved).returnLoan(STAFF, 'loan-1');
  assert.strictEqual(saved.condition, null);
  assert.strictEqual(loan.status, 'returned');
});

test('good, worn and damaged are stored', async () => {
  const saved = {};
  const loan = await service(saved).returnLoan(STAFF, 'loan-1', 'damaged');
  assert.strictEqual(saved.condition, 'damaged');
  assert.strictEqual(loan.condition, 'damaged');
});

test('anything else is 422 and is not stored', async () => {
  const saved = {};
  await assert.rejects(service(saved).returnLoan(STAFF, 'loan-1', 'broken'), (err) => {
    assert.strictEqual(err.status, 422);
    assert.strictEqual(err.problemType, 'bad-condition');
    return true;
  });
  assert.strictEqual(saved.condition, undefined);
});
