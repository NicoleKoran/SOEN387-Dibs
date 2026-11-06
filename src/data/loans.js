// Data-source layer for claims. Eligibility stays in the loan service.
const SELECT_LOAN = `
  SELECT l.id, l.item_type_id, t.name AS item_name, l.borrower_id, l.status,
         l.created_at, l.pickup_deadline, l.picked_up_at, l.due_at, l.returned_at,
         (l.status = 'checked_out' AND l.due_at IS NOT NULL AND l.due_at < now()) AS overdue
    FROM loans l
    JOIN item_types t ON t.id = l.item_type_id`;

function toLoan(row) {
  return {
    id: row.id,
    itemTypeId: row.item_type_id,
    itemName: row.item_name,
    borrowerId: row.borrower_id,
    status: row.status,
    createdAt: row.created_at,
    pickupDeadline: row.pickup_deadline,
    pickedUpAt: row.picked_up_at,
    dueAt: row.due_at,
    returnedAt: row.returned_at,
    overdue: row.overdue === true,
  };
}

function createLoanRepo(pool) {
  return {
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
        const { rows } = await client.query(`${SELECT_LOAN} WHERE l.id = $1`, [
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
  };
}

module.exports = { createLoanRepo };
