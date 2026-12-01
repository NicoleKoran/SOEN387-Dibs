// Front desk follow-up when the pickup email never arrives (issue #23).
//
// The email worker sets desk_notice after its last try. Staff of that building
// can read the pickup code here, the one place a member of staff is allowed to
// see it, and can put the email back on the queue. Residents and managers are
// refused: the code is not part of the normal loan response.
const { DomainError, forbidden, notFound } = require('./errors');

function createDeskService({ loans, outbox }) {
  function assertStaff(user) {
    if (user.role !== 'staff') {
      throw forbidden('Only front-desk staff can handle email notices.');
    }
  }

  async function listNotices(user) {
    assertStaff(user);
    return loans.listDeskNotices(user.buildingId);
  }

  async function resend(user, loanId) {
    assertStaff(user);
    const loan = await loans.findById(loanId);
    if (!loan || loan.buildingId !== user.buildingId) throw notFound('No such loan.');
    const queued = await outbox.requeue(loanId);
    if (!queued) {
      throw new DomainError(
        409,
        'invalid-state',
        'Conflict',
        'This loan has no failed pickup email to send again.',
      );
    }
    return { loanId, emailStatus: 'pending' };
  }

  return { listNotices, resend };
}

module.exports = { createDeskService };
