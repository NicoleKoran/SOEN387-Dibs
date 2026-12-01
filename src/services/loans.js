// Who may see or change a loan.
//
// A resident who guesses another person's loan id gets 404, the same answer as
// a missing id, so the id cannot be probed. Staff and managers see loans in
// their own building only. The visibility check happens before any update, so
// a hidden loan is never picked up or returned.
//
// Claims: a role must be eligible for the item type, and a person may hold at
// most maxActiveLoans held or checked-out loans. Returned, expired, and
// cancelled loans do not count. A checked-out loan past its due time is overdue
// and blocks that person's new claims. The stock decrement, the cap and the
// overdue re-check run in one transaction in the repository.
//
// Holds: a claim that is not picked up by pickup_deadline is expired by the
// background worker. Expiry and pickup both update the loan only while it is
// still `held`, so exactly one of them wins and the unit is returned only then.
//
// Retries: a claim may carry an idempotency key. The first claim with a key
// stores it next to the loan, in the same transaction. A later claim by the same
// person with the same key and the same body gets that loan back instead of a
// new one; the same key with a different body is refused with 422. Only a
// successful claim stores the key, so a retry after 409 is tried again for real.
const { createHash, randomInt } = require('node:crypto');
const { DomainError, forbidden, notFound } = require('./errors');

const HOLD_MS = 30 * 60 * 1000;

function pickupCode() {
  return String(randomInt(0, 1000000)).padStart(6, '0');
}

function notEligible() {
  return new DomainError(403, 'not-eligible', 'Not eligible', 'Your role cannot borrow this item.');
}

function loanLimit(max) {
  return new DomainError(
    409,
    'loan-limit',
    'Loan limit reached',
    `You already have ${max} active loans.`,
  );
}

function noneAvailable() {
  return new DomainError(409, 'none-available', 'No unit available', 'No unit is free right now.');
}

function overdue() {
  return new DomainError(
    409,
    'overdue',
    'Overdue loan',
    'Return your overdue item before claiming another.',
  );
}

function keyReused() {
  return new DomainError(
    422,
    'idempotency-key-reused',
    'Idempotency key reused',
    'This Idempotency-Key was already used for a different request.',
  );
}

// Hash of the fields that define the claim, so key order in the JSON body does not matter.
function hashClaim(input) {
  return createHash('sha256')
    .update(JSON.stringify({ itemTypeId: input.itemTypeId }))
    .digest('hex');
}

function canSee(user, loan) {
  if (!loan || loan.buildingId !== user.buildingId) return false;
  if (user.role === 'resident') return loan.borrowerId === user.id;
  return user.role === 'staff' || user.role === 'manager';
}

/**
 * The pickup code the caller may see on this loan, or undefined.
 * Only the borrower sees it, and only while the loan is held: it works like a
 * boarding pass in their own signed-in app. Staff never see it, so they must
 * get it from the person at the desk.
 */
function pickupCodeFor(user, loan) {
  if (!user || !loan || loan.status !== 'held') return undefined;
  return loan.borrowerId === user.id ? loan.pickupCode : undefined;
}

function wantsOwnLoans(mine) {
  return mine !== false && mine !== 'false';
}

function createLoanService({
  loans,
  items,
  maxActiveLoans = 3,
  now = () => new Date(),
  code = pickupCode,
}) {
  if (!Number.isInteger(maxActiveLoans) || maxActiveLoans < 1) {
    throw new Error('maxActiveLoans must be a positive whole number');
  }

  // Returns the earlier loan for a reused key, or null when the key is new.
  async function replay(user, idempotencyKey, requestHash, prior) {
    const found = prior || (await loans.findClaimByKey(user.id, idempotencyKey));
    if (!found) return null;
    if (found.requestHash !== requestHash) throw keyReused();
    return { loan: await loans.findById(found.loanId), replayed: true };
  }

  /**
   * Claims one unit. Returns { loan, replayed }; replayed is true when the
   * idempotency key was seen before and no new loan was created.
   */
  async function claim(user, input, idempotencyKey, requestId) {
    const requestHash = hashClaim(input);
    if (idempotencyKey) {
      const earlier = await replay(user, idempotencyKey, requestHash);
      if (earlier) return earlier;
    }

    const item = await items.findById(input.itemTypeId);
    if (!item || item.buildingId !== user.buildingId) throw notFound('No such item type.');
    if (!item.eligibleRoles.includes(user.role)) throw notEligible();

    if (await loans.hasOverdue(user.id)) {
      const earlier = idempotencyKey && (await replay(user, idempotencyKey, requestHash));
      if (earlier) return earlier;
      throw overdue();
    }

    const active = await loans.countActive(user.id);
    if (active >= maxActiveLoans) {
      // A twin request with this key may have committed since the first lookup;
      // its loan is what pushed us to the cap, so give that loan back.
      const earlier = idempotencyKey && (await replay(user, idempotencyKey, requestHash));
      if (earlier) return earlier;
      throw loanLimit(maxActiveLoans);
    }

    const createdAt = now();
    const result = await loans.createHeld({
      itemTypeId: item.id,
      borrowerId: user.id,
      buildingId: user.buildingId,
      pickupCode: code(),
      pickupDeadline: new Date(createdAt.getTime() + HOLD_MS),
      maxActiveLoans,
      idempotencyKey,
      requestHash,
      requestId,
    });
    if (result && result.existing)
      return replay(user, idempotencyKey, requestHash, result.existing);
    if (!result || result.error === 'none-available') throw noneAvailable();
    if (result.error === 'loan-limit') throw loanLimit(maxActiveLoans);
    if (result.error === 'overdue') throw overdue();
    return { loan: result.loan, replayed: false };
  }

  /**
   * Releases every hold whose pickup window has closed. Each loan is expired
   * only if it is still held, so a pickup that won the race is left alone.
   * Returns how many holds were actually released.
   */
  async function releaseExpiredHolds(asOf = now()) {
    const ids = await loans.listDueHolds(asOf);
    let released = 0;
    for (const id of ids) {
      if (await loans.expireHeld(id)) released += 1;
    }
    return released;
  }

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

  /**
   * Cancels a hold the caller has not picked up yet. A second cancel returns
   * the same loan. Pickup, return and expiry are refused with 409. Anyone who
   * is not the borrower is refused, even if they can see the loan.
   */
  async function cancel(user, loanId) {
    const loan = await requireVisible(user, loanId);
    if (loan.borrowerId !== user.id) {
      throw forbidden('Only the borrower can cancel a claim.');
    }
    if (loan.status === 'cancelled') return loan;
    if (loan.status !== 'held') {
      throw new DomainError(409, 'invalid-state', 'Conflict', 'Only a held loan can be cancelled.');
    }
    const updated = await loans.cancelHeld(loanId);
    if (!updated) {
      const current = await loans.findById(loanId);
      if (current && current.status === 'cancelled') return current;
      throw new DomainError(409, 'invalid-state', 'Conflict', 'Only a held loan can be cancelled.');
    }
    return updated;
  }

  async function returnLoan(user, loanId, condition) {
    const loan = await requireVisible(user, loanId);
    assertStaff(user);
    if (condition != null && !['good', 'worn', 'damaged'].includes(condition)) {
      throw new DomainError(
        422,
        'bad-condition',
        'Unprocessable content',
        'Condition must be good, worn or damaged.',
      );
    }
    if (loan.status !== 'checked_out') {
      throw new DomainError(
        409,
        'invalid-state',
        'Conflict',
        'Only a checked-out loan can be returned.',
      );
    }
    const updated = await loans.markReturned(loanId, condition || null);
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

  return { claim, listLoans, getLoan, pickup, returnLoan, cancel, releaseExpiredHolds };
}

module.exports = { createLoanService, pickupCodeFor };
