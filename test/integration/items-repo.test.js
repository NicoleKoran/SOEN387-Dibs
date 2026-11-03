// Runs only with TEST_DATABASE_URL. Uses the schema the other integration test set up,
// so it creates its own building to stay independent.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { createPool } = require('../../src/data/db');
const { createItemRepo } = require('../../src/data/items');

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'TEST_DATABASE_URL not set' };
let pool;
let repo;
let buildingId;

before(async () => {
  if (!url) return;
  execFileSync('npx', ['node-pg-migrate', 'up', '--migrations-dir', 'migrations'], {
    cwd: path.join(__dirname, '..', '..'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'ignore',
  });
  pool = createPool(url);
  repo = createItemRepo(pool);
  const { rows } = await pool.query(
    "INSERT INTO buildings (name) VALUES ('Items repo test ' || gen_random_uuid()) RETURNING id",
  );
  buildingId = rows[0].id;
});

after(async () => {
  if (pool) await pool.end();
});

test('create stores the item type with its roles and full availability', opts, async () => {
  const item = await repo.create(buildingId, {
    name: 'Tent',
    count: 3,
    loanHours: 48,
    eligibleRoles: ['staff', 'resident'],
  });
  assert.strictEqual(item.available, 3);
  assert.deepStrictEqual(item.eligibleRoles, ['resident', 'staff']);
  assert.strictEqual(item.buildingId, buildingId);
});

test('create returns null for a duplicate name and stores nothing', opts, async () => {
  const dup = await repo.create(buildingId, {
    name: 'Tent',
    count: 1,
    loanHours: 1,
    eligibleRoles: ['resident'],
  });
  assert.strictEqual(dup, null);
  const all = await repo.listForBuilding(buildingId, null);
  assert.strictEqual(all.length, 1);
});

test('listForBuilding filters by role', opts, async () => {
  await repo.create(buildingId, {
    name: 'Drill',
    count: 1,
    loanHours: 2,
    eligibleRoles: ['staff'],
  });
  const resident = await repo.listForBuilding(buildingId, 'resident');
  const staff = await repo.listForBuilding(buildingId, 'staff');
  assert.deepStrictEqual(
    resident.map((i) => i.name),
    ['Tent'],
  );
  assert.deepStrictEqual(
    staff.map((i) => i.name),
    ['Drill', 'Tent'],
  );
});
