// Who may see or change a loan.
//
// A resident who guesses another person's loan id gets 404, the same answer as
// a missing id, so the id cannot be probed. Staff and managers see loans in
// their own building only. The visibility check happens before any update, so
// a hidden loan is never picked up or returned.
const { DomainError, forbidden, notFound } = require('./errors');

function canSee(user, loan) {
  if (!loan || loan.buildingId !== user.buildingId) return false;
  if (user.role === 'resident') return loan.borrowerId === user.id;
  return user.role === 'staff' || user.role === 'manager';
}

function wantsOwnLoans(mine) {
  return mine !== false && mine !== 'false';
}

function createLoanService({ loans, now = () => new Date() }) {
  async function requireVisible(user, loanId) {
    const loan = await loans.findById(loanId);
    if (!canSee(user, loan)) throw notFound('No such loan.');
    return loan;
  }

  function assertStaff(user) {
    if (user.role !== 'staff') {
      throw forbidden('Only front-desk staff can update a loan.');
    }
  }

  async function listLoans(user, query = {}) {
    const status = query.status || null;
    if (!wantsOwnLoans(query.mine)) {
      if (user.role === 'resident') {
        throw forbidden('Residents can only list their own loans.');
      }
      return loans.listForBuilding(user.buildingId, status);
    }
    return loans.listForBorrower(user.id, status);
  }

  async function getLoan(user, loanId) {
    return requireVisible(user, loanId);
  }

  async function pickup(user, loanId, code) {
    const loan = await requireVisible(user, loanId);
    assertStaff(user);
    if (loan.status !== 'held') {
      throw new DomainError(409, 'invalid-state', 'Conflict', 'Only a held loan can be picked up.');
    }
    // The expiry job may not have run yet, so check the window here too.
    if (loan.pickupDeadline && new Date(loan.pickupDeadline) <= now()) {
      throw new DomainError(409, 'invalid-state', 'Conflict', 'The pickup window has passed.');
    }
    if (loan.pickupCode !== code) {
      throw new DomainError(
        422,
        'bad-pickup-code',
        'Unprocessable content',
        'Pickup code is incorrect.',
      );
    }
    const dueAt = new Date(now().getTime() + loan.loanHours * 60 * 60 * 1000);
    const updated = await loans.markPickedUp(loanId, dueAt);
    if (!updated) {
      throw new DomainError(409, 'invalid-state', 'Conflict', 'Only a held loan can be picked up.');
    }
    return updated;
  }

  async function returnLoan(user, loanId) {
    const loan = await requireVisible(user, loanId);
    assertStaff(user);
    if (loan.status !== 'checked_out') {
      throw new DomainError(
        409,
        'invalid-state',
        'Conflict',
        'Only a checked-out loan can be returned.',
      );
    }
    const updated = await loans.markReturned(loanId);
    if (!updated) {
      throw new DomainError(
        409,
        'invalid-state',
        'Conflict',
        'Only a checked-out loan can be returned.',
      );
    }
    return updated;
  }

  return { listLoans, getLoan, pickup, returnLoan };
}

module.exports = { createLoanService };
