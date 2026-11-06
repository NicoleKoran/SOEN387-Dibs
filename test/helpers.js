// Shared test helpers: an in-memory user store and a ready-made app.
const bcrypt = require('bcryptjs');
const { createAuthService } = require('../src/services/auth');
const { createApp } = require('../src/app');
const { createItemService } = require('../src/services/items');
const { randomUUID } = require('node:crypto');

const TEST_SECRET = 'test-secret-that-is-at-least-32-characters-long';
const PASSWORD = 'correct horse battery staple';
const HASH = bcrypt.hashSync(PASSWORD, 4);

const BUILDING_A = '11111111-1111-4111-8111-111111111111';
const BUILDING_B = '22222222-2222-4222-8222-222222222222';

const USERS = [
  {
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
    email: 'ana@dibs.test',
    role: 'resident',
    building_id: BUILDING_A,
  },
  {
    id: 'aaaaaaaa-0000-4000-8000-000000000002',
    email: 'sam@dibs.test',
    role: 'staff',
    building_id: BUILDING_A,
  },
  {
    id: 'aaaaaaaa-0000-4000-8000-000000000003',
    email: 'maria@dibs.test',
    role: 'manager',
    building_id: BUILDING_A,
  },
  {
    id: 'bbbbbbbb-0000-4000-8000-000000000001',
    email: 'zed@dibs.test',
    role: 'resident',
    building_id: BUILDING_B,
  },
].map((u) => ({ ...u, name: u.email, password_hash: HASH }));

function fakeUserRepo(users = USERS) {
  return {
    async findByEmail(email) {
      return users.find((u) => u.email.toLowerCase() === email.toLowerCase()) || null;
    },
  };
}

// In-memory stand-in for src/data/items.js with the same behaviour.
function fakeItemRepo(seed = []) {
  const rows = seed.map((i) => ({ ...i }));
  return {
    rows,
    async listForBuilding(buildingId, role) {
      return rows
        .filter((i) => i.buildingId === buildingId && (!role || i.eligibleRoles.includes(role)))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((i) => ({ ...i }));
    },
    async findById(id) {
      const item = rows.find((i) => i.id === id);
      return item ? { ...item, eligibleRoles: [...item.eligibleRoles] } : null;
    },
    async create(buildingId, input) {
      if (rows.some((i) => i.buildingId === buildingId && i.name === input.name)) return null;
      const item = {
        id: randomUUID(),
        buildingId,
        name: input.name,
        description: input.description ?? null,
        count: input.count,
        available: input.count,
        eligibleRoles: [...input.eligibleRoles].sort(),
        loanHours: input.loanHours,
      };
      rows.push(item);
      return { ...item };
    },
  };
}

function buildServices(overrides = {}) {
  const auth = createAuthService({ users: fakeUserRepo(), jwtSecret: TEST_SECRET });
  const items = createItemService({ items: fakeItemRepo() });
  return { auth, items, ...overrides };
}

function buildApp(overrides) {
  const services = buildServices(overrides);
  return { app: createApp(services), services };
}

/** Signs a token for one of USERS directly, for tests that don't exercise sign-in. */
function tokenFor(user) {
  const jwt = require('jsonwebtoken');
  return jwt.sign({ role: user.role, building: user.building_id }, TEST_SECRET, {
    algorithm: 'HS256',
    subject: user.id,
    expiresIn: 600,
  });
}

module.exports = {
  fakeItemRepo,
  tokenFor,
  TEST_SECRET,
  PASSWORD,
  USERS,
  BUILDING_A,
  BUILDING_B,
  fakeUserRepo,
  buildServices,
  buildApp,
};
