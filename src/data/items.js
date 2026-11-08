// Data-source layer for item types and who may borrow them.

const SELECT_ITEMS = `
  SELECT t.id, t.building_id, t.name, t.description, t.count, t.available, t.loan_hours,
         array_agg(r.role ORDER BY r.role) AS eligible_roles
    FROM item_types t
    JOIN item_type_roles r ON r.item_type_id = t.id`;

function toItem(row) {
  return {
    id: row.id,
    buildingId: row.building_id,
    name: row.name,
    description: row.description,
    count: row.count,
    available: row.available,
    eligibleRoles: row.eligible_roles,
    loanHours: row.loan_hours,
  };
}

function createItemRepo(pool) {
  return {
    /** Item types in a building; if `role` is given, only those that role may borrow. */
    async listForBuilding(buildingId, role) {
      const params = [buildingId];
      let roleFilter = '';
      if (role) {
        params.push(role);
        roleFilter = `AND EXISTS (SELECT 1 FROM item_type_roles x
                                   WHERE x.item_type_id = t.id AND x.role = $2)`;
      }
      const { rows } = await pool.query(
        `${SELECT_ITEMS}
          WHERE t.building_id = $1 ${roleFilter}
          GROUP BY t.id
          ORDER BY t.name`,
        params,
      );
      return rows.map(toItem);
    },

    async findById(id) {
      const { rows } = await pool.query(`${SELECT_ITEMS} WHERE t.id = $1 GROUP BY t.id`, [id]);
      return rows[0] ? toItem(rows[0]) : null;
    },

    /** Inserts an item type and its roles in one transaction. Returns null if the name is taken. */
    async create(buildingId, { name, description, count, eligibleRoles, loanHours }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const inserted = await client.query(
          `INSERT INTO item_types (building_id, name, description, count, available, loan_hours)
           VALUES ($1, $2, $3, $4, $4, $5)
           ON CONFLICT (building_id, name) DO NOTHING
           RETURNING id`,
          [buildingId, name, description ?? null, count, loanHours],
        );
        if (inserted.rowCount === 0) {
          await client.query('ROLLBACK');
          return null;
        }
        const id = inserted.rows[0].id;
        await client.query(
          `INSERT INTO item_type_roles (item_type_id, role) SELECT $1, unnest($2::text[])`,
          [id, eligibleRoles],
        );
        const { rows } = await client.query(`${SELECT_ITEMS} WHERE t.id = $1 GROUP BY t.id`, [id]);
        await client.query('COMMIT');
        return toItem(rows[0]);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
  };
}

module.exports = { createItemRepo };
