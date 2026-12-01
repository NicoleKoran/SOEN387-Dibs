// Desk notices with fakes: no database (issue #23).
const { test } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createDeskService } = require('../../src/services/desk');
const { buildApp, tokenFor, USERS, BUILDING_B } = require('../helpers');

const [ana, sam, maria] = USERS;
const LOAN_ID = 'dddddddd-0000-4000-8000-000000000001';

const NOTICE = {
  loanId: LOAN_ID,
  itemName: 'Basketball',
  borrowerName: 'Ana',
  pickupCode: '424242',
  pickupDeadline: '2026-11-06T15:30:00.000Z',
  createdAt: '2026-11-06T15:00:00.000Z',
};

function harness({ requeue = async () => true } = {}) {
  const loan = {
    id: LOAN_ID,
    buildingId: ana.building_id,
    status: 'held',
    deskNotice: true,
  };
  const calls = [];
  const desk = createDeskService({
    loans: {
      async listDeskNotices(buildingId) {
        return buildingId === ana.building_id ? [NOTICE] : [];
      },
      async findById(id) {
        return id === LOAN_ID ? loan : null;
      },
    },
    outbox: {
      async requeue(loanId) {
        calls.push(loanId);
        return requeue(loanId);
      },
    },
  });
  const { app } = buildApp({ desk });
  return { app, calls };
}

const auth = (person) => ({ Authorization: `Bearer ${tokenFor(person)}` });

test('staff see the pickup code; a resident and a manager do not', async () => {
  const { app } = harness();
  const staff = await request(app).get('/desk/notices').set(auth(sam));
  assert.strictEqual(staff.status, 200);
  assert.strictEqual(staff.body.notices[0].pickupCode, '424242');

  const resident = await request(app).get('/desk/notices').set(auth(ana));
  assert.strictEqual(resident.status, 403);

  const manager = await request(app).get('/desk/notices').set(auth(maria));
  assert.strictEqual(manager.status, 403);
});

test('resend queues the email again; a second resend is 409', async () => {
  const ok = harness();
  const first = await request(ok.app).post(`/desk/notices/${LOAN_ID}/resend`).set(auth(sam));
  assert.strictEqual(first.status, 200);
  assert.deepStrictEqual(first.body, { loanId: LOAN_ID, emailStatus: 'pending' });
  assert.deepStrictEqual(ok.calls, [LOAN_ID]);

  const again = harness({ requeue: async () => false });
  const second = await request(again.app).post(`/desk/notices/${LOAN_ID}/resend`).set(auth(sam));
  assert.strictEqual(second.status, 409);
  assert.strictEqual(second.body.type, 'invalid-state');
});

test('staff from another building get 404, and a resident cannot resend', async () => {
  const { app } = harness();
  const otherStaff = {
    id: 'bbbbbbbb-0000-4000-8000-000000000002',
    role: 'staff',
    building_id: BUILDING_B,
  };
  const hidden = await request(app).post(`/desk/notices/${LOAN_ID}/resend`).set(auth(otherStaff));
  assert.strictEqual(hidden.status, 404);

  const resident = await request(app).post(`/desk/notices/${LOAN_ID}/resend`).set(auth(ana));
  assert.strictEqual(resident.status, 403);
});
