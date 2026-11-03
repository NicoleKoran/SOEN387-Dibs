// Shared test helpers: an in-memory user store and a ready-made app.
const bcrypt = require('bcryptjs');
const { createAuthService } = require('../src/services/auth');
const { createApp } = require('../src/app');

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

function buildServices(overrides = {}) {
  const auth = createAuthService({ users: fakeUserRepo(), jwtSecret: TEST_SECRET });
  return { auth, ...overrides };
}

function buildApp(overrides) {
  const services = buildServices(overrides);
  return { app: createApp(services), services };
}

module.exports = {
  TEST_SECRET,
  PASSWORD,
  USERS,
  BUILDING_A,
  BUILDING_B,
  fakeUserRepo,
  buildServices,
  buildApp,
};
