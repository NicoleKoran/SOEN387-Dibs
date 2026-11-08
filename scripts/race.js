// Race demo: many people claim the last few units of one item at the same moment.
//
// Usage: DATABASE_URL=... npm run race [-- --naive] [--claims 50] [--units 5]
//
// It sets up a scratch building with one resident per claim and an item with a few
// units, starts the real app on a free port, and fires every claim over HTTP at once.
// The safe run must end with exactly `units` loans, the rest 409, and 0 available.
//
// --naive swaps in a read-then-write claim (read `available`, then write back
// `available - 1` with no lock or guard). Two requests read the same number, both
// write, and the item is oversold. That is the bug the one-statement guarded
// UPDATE in src/data/loans.js prevents. The scratch data is deleted afterwards.
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { createPool } = require('../src/data/db');
const { createItemRepo } = require('../src/data/items');
const { createLoanRepo } = require('../src/data/loans');
const { createAuthService } = require('../src/services/auth');
const { createItemService } = require('../src/services/items');
const { createLoanService } = require('../src/services/loans');
const { createApp } = require('../src/app');

const SECRET = randomUUID() + randomUUID();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The bug, on purpose: check and write are two statements with a gap between.
function naiveCreateHeld(pool, repo) {
  return async ({ itemTypeId, borrowerId, buildingId, pickupCode, pickupDeadline }) => {
    const { rows } = await pool.query('SELECT available FROM item_types WHERE id = $1', [
      itemTypeId,
    ]);
    const seen = rows[0].available;
    if (seen <= 0) return { error: 'none-available' };
    await sleep(20); // a slow request: everyone else reads the same `seen` meanwhile
    await pool.query('UPDATE item_types SET available = $2 WHERE id = $1', [itemTypeId, seen - 1]);
    const inserted = await pool.query(
      `INSERT INTO loans (item_type_id, borrower_id, building_id, pickup_code, pickup_deadline)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [itemTypeId, borrowerId, buildingId, pickupCode, pickupDeadline],
    );
    return { loan: await repo.findById(inserted.rows[0].id) };
  };
}

async function setUp(pool, { claims, units }) {
  const building = await pool.query(
    "INSERT INTO buildings (name) VALUES ('Race ' || gen_random_uuid()) RETURNING id",
  );
  const buildingId = building.rows[0].id;
  const people = await pool.query(
    `INSERT INTO users (building_id, email, name, password_hash, role)
     SELECT $1::uuid, 'racer' || n || '-' || $1::text || '@dibs.test', 'Racer ' || n, 'x', 'resident'
       FROM generate_series(1, $2) AS n
     RETURNING id`,
    [buildingId, claims],
  );
  const item = await pool.query(
    `INSERT INTO item_types (building_id, name, count, available, loan_hours)
     VALUES ($1, 'Basketball', $2, $2, 4) RETURNING id`,
    [buildingId, units],
  );
  const itemId = item.rows[0].id;
  await pool.query("INSERT INTO item_type_roles (item_type_id, role) VALUES ($1, 'resident')", [
    itemId,
  ]);
  return { buildingId, itemId, userIds: people.rows.map((r) => r.id) };
}

async function tearDown(pool, buildingId) {
  await pool.query(
    'DELETE FROM idempotency_keys WHERE user_id IN (SELECT id FROM users WHERE building_id = $1)',
    [buildingId],
  );
  await pool.query('DELETE FROM loans WHERE building_id = $1', [buildingId]);
  await pool.query('DELETE FROM item_types WHERE building_id = $1', [buildingId]);
  await pool.query('DELETE FROM users WHERE building_id = $1', [buildingId]);
  await pool.query('DELETE FROM buildings WHERE id = $1', [buildingId]);
}

/**
 * Runs one race and returns what happened. Does not judge the result.
 * @returns {Promise<{created:number, refused:number, other:number[], available:number, loans:number}>}
 */
async function race(pool, { claims = 50, units = 5, naive = false } = {}) {
  const { buildingId, itemId, userIds } = await setUp(pool, { claims, units });
  const loanRepo = createLoanRepo(pool);
  const itemRepo = createItemRepo(pool);
  const repo = naive ? { ...loanRepo, createHeld: naiveCreateHeld(pool, loanRepo) } : loanRepo;
  const app = createApp({
    auth: createAuthService({ users: { findByEmail: async () => null }, jwtSecret: SECRET }),
    items: createItemService({ items: itemRepo }),
    loans: createLoanService({ loans: repo, items: itemRepo }),
  });
  const server = app.listen(0);
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const url = `http://127.0.0.1:${server.address().port}/loans`;
    const statuses = await Promise.all(
      userIds.map((id) => {
        const token = jwt.sign({ role: 'resident', building: buildingId }, SECRET, {
          algorithm: 'HS256',
          subject: id,
          expiresIn: 60,
        });
        return fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': randomUUID(),
          },
          body: JSON.stringify({ itemTypeId: itemId }),
        }).then((res) => res.status);
      }),
    );
    const left = await pool.query('SELECT available FROM item_types WHERE id = $1', [itemId]);
    const made = await pool.query('SELECT count(*)::int AS n FROM loans WHERE item_type_id = $1', [
      itemId,
    ]);
    return {
      created: statuses.filter((s) => s === 201).length,
      refused: statuses.filter((s) => s === 409).length,
      other: statuses.filter((s) => s !== 201 && s !== 409),
      available: left.rows[0].available,
      loans: made.rows[0].n,
    };
  } finally {
    server.close();
    await tearDown(pool, buildingId);
  }
}

function option(args, name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : fallback;
}

async function main() {
  const args = process.argv.slice(2);
  const naive = args.includes('--naive');
  const claims = option(args, '--claims', 50);
  const units = option(args, '--units', 5);
  if (!process.env.DATABASE_URL) {
    console.error('Set DATABASE_URL (and run `npm run migrate` first).');
    process.exit(1);
  }
  const pool = createPool(process.env.DATABASE_URL);
  try {
    console.log(`${naive ? 'NAIVE' : 'SAFE'}: ${claims} people claim ${units} units at once`);
    const r = await race(pool, { claims, units, naive });
    console.log(`  201 created:       ${r.created}`);
    console.log(`  409 none left:     ${r.refused}`);
    if (r.other.length) console.log(`  other statuses:    ${r.other.join(', ')}`);
    console.log(`  loans in database: ${r.loans}`);
    console.log(`  available at end:  ${r.available}`);
    const correct = r.created === units && r.loans === units && r.available === 0;
    if (correct) console.log('PASS: never lent more units than exist.');
    else console.log(`OVERSOLD: ${r.loans} loans for ${units} units.`);
    // Exit 0 when the run shows what it is meant to: safe holds, naive oversells.
    process.exitCode = correct === !naive ? 0 : 1;
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { race };
