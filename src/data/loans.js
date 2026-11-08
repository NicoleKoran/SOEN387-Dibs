// Data-source layer for loans. Nothing else should query the loans table.
const SELECT_LOANS = `
  SELECT l.id, l.item_type_id, t.name AS item_name, l.borrower_id, l.building_id,
         l.status, l.pickup_code, l.created_at, l.pickup_deadline, l.picked_up_at,
         l.due_at, l.returned_at, t.loan_hours,
         (l.status = 'checked_out' AND l.due_at IS NOT NULL AND l.due_at < now()) AS overdue
    FROM loans l
    JOIN item_types t ON t.id = l.item_type_id`;

function toLoan(row) {
  return {
    id: row.id,
    itemTypeId: row.item_type_id,
    itemName: row.item_name,
    borrowerId: row.borrower_id,
    buildingId: row.building_id,
    status: row.status,
    pickupCode: row.pickup_code,
    createdAt: row.created_at,
    pickupDeadline: row.pickup_deadline,
    pickedUpAt: row.picked_up_at,
    dueAt: row.due_at,
    returnedAt: row.returned_at,
    loanHours: row.loan_hours,
    overdue: row.overdue === true,
  };
}

function createLoanRepo(pool) {
  async function findById(id) {
    const { rows } = await pool.query(`${SELECT_LOANS} WHERE l.id = $1`, [id]);
    return rows[0] ? toLoan(rows[0]) : null;
  }

  function list(where, params, status) {
    const statusClause = status ? ` AND l.status = $${params.length + 1}` : '';
    const values = status ? [...params, status] : params;
    return pool
      .query(`${SELECT_LOANS} WHERE ${where}${statusClause} ORDER BY l.created_at DESC`, values)
      .then(({ rows }) => rows.map(toLoan));
  }

  return {
    findById,

    async countActive(borrowerId) {
      const { rows } = await pool.query(
        `SELECT count(*)::int AS n
           FROM loans
          WHERE borrower_id = $1 AND status IN ('held', 'checked_out')`,
        [borrowerId],
      );
      return rows[0].n;
    },

    /**
     * Decrements stock and inserts a held loan in one transaction.
     * Returns { error: 'loan-limit' | 'none-available' } when the row changed
     * between the service check and this statement.
     */
    async createHeld({
      itemTypeId,
      borrowerId,
      buildingId,
      pickupCode,
      pickupDeadline,
      maxActiveLoans,
    }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // Lock the borrower's row so two claims by the same person run one at a
        // time. Without it, both can count the same active loans under READ
        // COMMITTED and both insert, going past the cap.
        await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [borrowerId]);
        const active = await client.query(
          `SELECT count(*)::int AS n
             FROM loans
            WHERE borrower_id = $1 AND status IN ('held', 'checked_out')`,
          [borrowerId],
        );
        if (active.rows[0].n >= maxActiveLoans) {
          await client.query('ROLLBACK');
          return { error: 'loan-limit' };
        }
        const updated = await client.query(
          `UPDATE item_types
              SET available = available - 1
            WHERE id = $1 AND building_id = $2 AND available > 0
            RETURNING id`,
          [itemTypeId, buildingId],
        );
        if (updated.rowCount === 0) {
          await client.query('ROLLBACK');
          return { error: 'none-available' };
        }
        const inserted = await client.query(
          `INSERT INTO loans (item_type_id, borrower_id, building_id, pickup_code, pickup_deadline)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id`,
          [itemTypeId, borrowerId, buildingId, pickupCode, pickupDeadline],
        );
        const { rows } = await client.query(`${SELECT_LOANS} WHERE l.id = $1`, [
          inserted.rows[0].id,
        ]);
        await client.query('COMMIT');
        return { loan: toLoan(rows[0]) };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    listForBorrower(borrowerId, status) {
      return list('l.borrower_id = $1', [borrowerId], status);
    },

    listForBuilding(buildingId, status) {
      return list('l.building_id = $1', [buildingId], status);
    },

    /** held → checked_out, only if the row is still held. Returns null if someone else won. */
    async markPickedUp(id, dueAt) {
      const { rowCount } = await pool.query(
        `UPDATE loans
            SET status = 'checked_out', picked_up_at = now(), due_at = $2
          WHERE id = $1 AND status = 'held'`,
        [id, dueAt],
      );
      if (rowCount === 0) return null;
      return findById(id);
    },

    /** checked_out → returned and the unit goes back to the pool, in one transaction. */
    async markReturned(id) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const updated = await client.query(
          `UPDATE loans
              SET status = 'returned', returned_at = now()
            WHERE id = $1 AND status = 'checked_out'
            RETURNING item_type_id`,
          [id],
        );
        if (updated.rowCount === 0) {
          await client.query('ROLLBACK');
          return null;
        }
        await client.query('UPDATE item_types SET available = available + 1 WHERE id = $1', [
          updated.rows[0].item_type_id,
        ]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
      return findById(id);
    },
  };
}

module.exports = { createLoanRepo };
