// Data-source layer for loans. Nothing else should query the loans table.
const SELECT_LOANS = `
  SELECT l.id, l.item_type_id, t.name AS item_name, l.borrower_id, u.name AS borrower_name,
         l.building_id,
         l.status, l.pickup_code, l.created_at, l.pickup_deadline, l.picked_up_at,
         l.due_at, l.returned_at, l.return_condition, t.loan_hours, l.desk_notice,
         (l.status = 'checked_out' AND l.due_at IS NOT NULL AND l.due_at < now()) AS overdue,
         e.status AS email_status
    FROM loans l
    JOIN item_types t ON t.id = l.item_type_id
    JOIN users u ON u.id = l.borrower_id
    LEFT JOIN email_outbox e ON e.loan_id = l.id`;

function toLoan(row) {
  return {
    id: row.id,
    itemTypeId: row.item_type_id,
    itemName: row.item_name,
    borrowerId: row.borrower_id,
    borrowerName: row.borrower_name,
    buildingId: row.building_id,
    status: row.status,
    pickupCode: row.pickup_code,
    createdAt: row.created_at,
    pickupDeadline: row.pickup_deadline,
    pickedUpAt: row.picked_up_at,
    dueAt: row.due_at,
    returnedAt: row.returned_at,
    condition: row.return_condition || null,
    loanHours: row.loan_hours,
    deskNotice: row.desk_notice === true,
    overdue: row.overdue === true,
    emailStatus: row.email_status || null,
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

  async function findClaimByKey(db, userId, key) {
    const { rows } = await db.query(
      'SELECT request_hash, loan_id FROM idempotency_keys WHERE user_id = $1 AND key = $2',
      [userId, key],
    );
    return rows[0] ? { requestHash: rows[0].request_hash, loanId: rows[0].loan_id } : null;
  }

  return {
    findById,

    /** The claim an Idempotency-Key already produced for this person, or null. */
    findClaimByKey(userId, key) {
      return findClaimByKey(pool, userId, key);
    },

    async countActive(borrowerId) {
      const { rows } = await pool.query(
        `SELECT count(*)::int AS n
           FROM loans
          WHERE borrower_id = $1 AND status IN ('held', 'checked_out')`,
        [borrowerId],
      );
      return rows[0].n;
    },

    /** True when this person has a checked-out loan past its due time. */
    async hasOverdue(borrowerId) {
      const { rows } = await pool.query(
        `SELECT 1
           FROM loans
          WHERE borrower_id = $1
            AND status = 'checked_out'
            AND due_at IS NOT NULL
            AND due_at < now()
          LIMIT 1`,
        [borrowerId],
      );
      return rows.length > 0;
    },

    /** Holds whose pickup window has closed. The worker expires these one by one. */
    async listDueHolds(asOf) {
      const { rows } = await pool.query(
        `SELECT id
           FROM loans
          WHERE status = 'held' AND pickup_deadline <= $1
          ORDER BY pickup_deadline`,
        [asOf],
      );
      return rows.map((row) => row.id);
    },

    /**
     * Decrements stock, inserts a held loan and queues its pickup-code email, in one
     * transaction.
     * Returns { error: 'loan-limit' | 'none-available' } when the row changed
     * between the service check and this statement.
     *
     * With an idempotency key, the key is stored in the same transaction as the
     * loan. If the key is already there (a retry that raced the first request),
     * nothing is created and { existing: { requestHash, loanId } } comes back.
     */
    async createHeld({
      itemTypeId,
      borrowerId,
      buildingId,
      pickupCode,
      pickupDeadline,
      maxActiveLoans,
      idempotencyKey,
      requestHash,
      requestId,
    }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // Lock the borrower's row so two claims by the same person run one at a
        // time. Without it, both can count the same active loans under READ
        // COMMITTED and both insert, going past the cap.
        await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [borrowerId]);
        // The same lock serializes retries of one claim, so this read cannot miss
        // a key another transaction is about to commit.
        if (idempotencyKey) {
          const existing = await findClaimByKey(client, borrowerId, idempotencyKey);
          if (existing) {
            await client.query('ROLLBACK');
            return { existing };
          }
        }
        const active = await client.query(
          `SELECT count(*)::int AS n
             FROM loans
            WHERE borrower_id = $1 AND status IN ('held', 'checked_out')`,
          [borrowerId],
        );
        const late = await client.query(
          `SELECT 1
             FROM loans
            WHERE borrower_id = $1
              AND status = 'checked_out'
              AND due_at IS NOT NULL
              AND due_at < now()
            LIMIT 1`,
          [borrowerId],
        );
        if (late.rowCount > 0) {
          await client.query('ROLLBACK');
          return { error: 'overdue' };
        }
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
        // The pickup-code email, queued in the same transaction: no loan without its email,
        // and no email for a claim that rolled back.
        await client.query(
          `INSERT INTO email_outbox (loan_id, idempotency_key, request_id)
           VALUES ($1::uuid, $1::text, $2)`,
          [inserted.rows[0].id, requestId || null],
        );
        if (idempotencyKey) {
          await client.query(
            `INSERT INTO idempotency_keys (user_id, key, request_hash, loan_id)
             VALUES ($1, $2, $3, $4)`,
            [borrowerId, idempotencyKey, requestHash, inserted.rows[0].id],
          );
        }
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

    /** Held loans in this building whose pickup email was given up on. Includes the code. */
    async listDeskNotices(buildingId) {
      const { rows } = await pool.query(
        `SELECT l.id AS loan_id, t.name AS item_name, u.name AS borrower_name,
                l.pickup_code, l.pickup_deadline, l.created_at
           FROM loans l
           JOIN item_types t ON t.id = l.item_type_id
           JOIN users u ON u.id = l.borrower_id
          WHERE l.building_id = $1 AND l.desk_notice AND l.status = 'held'
          ORDER BY l.created_at`,
        [buildingId],
      );
      return rows.map((row) => ({
        loanId: row.loan_id,
        itemName: row.item_name,
        borrowerName: row.borrower_name,
        pickupCode: row.pickup_code,
        pickupDeadline: row.pickup_deadline,
        createdAt: row.created_at,
      }));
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

    /**
     * held → expired and the unit goes back to the pool, in one transaction.
     * The status guard is the whole race: a pickup that already moved the loan
     * off `held` matches zero rows, and the unit stays with the borrower.
     * Returns null when this call lost.
     */
    async expireHeld(id) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const updated = await client.query(
          `UPDATE loans
              SET status = 'expired'
            WHERE id = $1 AND status = 'held'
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

    /**
     * held → cancelled and the unit goes back, in one transaction.
     * An email that has not gone out is marked skipped in the same transaction,
     * so the worker will not send a code for a hold that no longer exists.
     * Returns null when the loan was no longer held.
     */
    async cancelHeld(id) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const updated = await client.query(
          `UPDATE loans
              SET status = 'cancelled'
            WHERE id = $1 AND status = 'held'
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
        await client.query(
          `UPDATE email_outbox
              SET status = 'skipped', locked_until = NULL
            WHERE loan_id = $1 AND status IN ('pending', 'sending')`,
          [id],
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
      return findById(id);
    },

    /** checked_out → returned and the unit goes back to the pool, in one transaction. */
    async markReturned(id, condition) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const updated = await client.query(
          `UPDATE loans
              SET status = 'returned', returned_at = now(), return_condition = $2
            WHERE id = $1 AND status = 'checked_out'
            RETURNING item_type_id`,
          [id, condition || null],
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
