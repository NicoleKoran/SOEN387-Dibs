// Seeds one building with demo people and item types. Safe to run twice:
// it does nothing if the demo building already exists.
//
// Usage: DATABASE_URL=... SEED_PASSWORD=... npm run seed
const bcrypt = require('bcryptjs');
const { createPool } = require('../src/data/db');

const BUILDING = 'Maple Residence';

const PEOPLE = [
  { email: 'ana@dibs.test', name: 'Ana Resident', role: 'resident' },
  { email: 'ben@dibs.test', name: 'Ben Resident', role: 'resident' },
  { email: 'cleo@dibs.test', name: 'Cleo Resident', role: 'resident' },
  { email: 'sam@dibs.test', name: 'Sam Staff', role: 'staff' },
  { email: 'maria@dibs.test', name: 'Maria Manager', role: 'manager' },
];

const ITEMS = [
  { name: 'Basketball', count: 5, loanHours: 4, roles: ['resident', 'staff'] },
  { name: 'Board game: Catan', count: 2, loanHours: 24, roles: ['resident', 'staff'] },
  { name: 'Folding ladder', count: 1, loanHours: 2, roles: ['staff'] },
  { name: 'Cordless drill', count: 1, loanHours: 2, roles: ['staff', 'manager'] },
];

async function seed(pool, password) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await client.query('SELECT id FROM buildings WHERE name = $1', [BUILDING]);
    if (existing.rowCount > 0) {
      await client.query('ROLLBACK');
      return { created: false, buildingId: existing.rows[0].id };
    }

    const { rows } = await client.query('INSERT INTO buildings (name) VALUES ($1) RETURNING id', [
      BUILDING,
    ]);
    const buildingId = rows[0].id;
    const hash = await bcrypt.hash(password, 10);

    for (const p of PEOPLE) {
      await client.query(
        `INSERT INTO users (building_id, email, name, password_hash, role)
         VALUES ($1, $2, $3, $4, $5)`,
        [buildingId, p.email, p.name, hash, p.role],
      );
    }

    for (const item of ITEMS) {
      const res = await client.query(
        `INSERT INTO item_types (building_id, name, count, available, loan_hours)
         VALUES ($1, $2, $3, $3, $4) RETURNING id`,
        [buildingId, item.name, item.count, item.loanHours],
      );
      for (const role of item.roles) {
        await client.query('INSERT INTO item_type_roles (item_type_id, role) VALUES ($1, $2)', [
          res.rows[0].id,
          role,
        ]);
      }
    }

    await client.query('COMMIT');
    return { created: true, buildingId };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

if (require.main === module) {
  const password = process.env.SEED_PASSWORD;
  if (!password) {
    console.error('Set SEED_PASSWORD to the password the demo accounts should use.');
    process.exit(1);
  }
  const pool = createPool(process.env.DATABASE_URL);
  seed(pool, password)
    .then((r) => console.log(r.created ? 'Seeded demo building.' : 'Demo building already exists.'))
    .catch((err) => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}

module.exports = { seed, PEOPLE, ITEMS };
