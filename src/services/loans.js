// Who may claim an item, and how many active loans they may hold.
// A returned, expired, or cancelled loan does not count. The stock decrement
// happens in the repository so a claim cannot leave available below zero.
const { randomInt } = require('node:crypto');
const { DomainError, notFound } = require('./errors');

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

  async function claim(user, input) {
    const item = await items.findById(input.itemTypeId);
    if (!item || item.buildingId !== user.buildingId) throw notFound('No such item type.');
    if (!item.eligibleRoles.includes(user.role)) throw notEligible();

    const active = await loans.countActive(user.id);
    if (active >= maxActiveLoans) throw loanLimit(maxActiveLoans);

    const createdAt = now();
    const result = await loans.createHeld({
      itemTypeId: item.id,
      borrowerId: user.id,
      buildingId: user.buildingId,
      pickupCode: code(),
      pickupDeadline: new Date(createdAt.getTime() + HOLD_MS),
      maxActiveLoans,
    });
    if (!result || result.error === 'none-available') throw noneAvailable();
    if (result.error === 'loan-limit') throw loanLimit(maxActiveLoans);
    return result.loan;
  }

  return { claim };
}

module.exports = { createLoanService };
