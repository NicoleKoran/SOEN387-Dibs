// Domain layer: registering item types and deciding who sees which.
//
// Rules:
// - Only managers register item types, and always in their own building
//   (the building comes from the token, never from the request body).
// - Managers see every item type in their building; everyone else sees only
//   the item types their role may borrow.
const { DomainError, forbidden } = require('./errors');

const ROLES = ['resident', 'staff', 'manager'];

function invalid(detail) {
  return new DomainError(422, 'invalid-item', 'Invalid item type', detail);
}

function validate(input) {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name.length < 1 || name.length > 100) throw invalid('name must be 1 to 100 characters.');
  if (!Number.isInteger(input.count) || input.count < 1 || input.count > 500) {
    throw invalid('count must be a whole number from 1 to 500.');
  }
  if (!Number.isInteger(input.loanHours) || input.loanHours < 1 || input.loanHours > 168) {
    throw invalid('loanHours must be a whole number from 1 to 168.');
  }
  const roles = [...new Set(input.eligibleRoles || [])];
  if (roles.length === 0 || roles.some((r) => !ROLES.includes(r))) {
    throw invalid(`eligibleRoles must list at least one of: ${ROLES.join(', ')}.`);
  }
  return {
    name,
    description: input.description,
    count: input.count,
    loanHours: input.loanHours,
    eligibleRoles: roles,
  };
}

function createItemService({ items }) {
  async function listItems(user) {
    const role = user.role === 'manager' ? null : user.role;
    return items.listForBuilding(user.buildingId, role);
  }

  async function createItem(user, input) {
    if (user.role !== 'manager') throw forbidden('Only managers can register item types.');
    const clean = validate(input);
    const item = await items.create(user.buildingId, clean);
    if (!item) {
      throw new DomainError(
        409,
        'duplicate-item',
        'Item type already exists',
        `"${clean.name}" is already registered in this building.`,
      );
    }
    return item;
  }

  return { listItems, createItem };
}

module.exports = { createItemService };
