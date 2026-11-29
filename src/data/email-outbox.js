// Data-source layer for the email outbox. Only the email worker uses it.
//
// Picking jobs: each worker takes a batch with FOR UPDATE SKIP LOCKED, so two workers
// never take the same row; a row another worker is reading is skipped, not waited on.
// Taking a job marks it `sending` with a lease (locked_until) and commits right away,
// so no transaction stays open during the slow call to the email company. If a worker
// dies mid-send, its lease runs out and another worker picks the job up again.

function toJob(row) {
  return {
    id: row.id,
    loanId: row.loan_id,
    idempotencyKey: row.idempotency_key,
    attempts: row.attempts,
    to: row.email,
    borrowerName: row.borrower_name,
    itemName: row.item_name,
    pickupCode: row.pickup_code,
    pickupDeadline: row.pickup_deadline,
    requestId: row.request_id || null,
  };
}

function createEmailOutboxRepo(pool) {
  return {
    /**
     * Takes up to `limit` due jobs and leases them for `leaseMs`. `attempts` on each
     * returned job already counts the try that is about to happen.
     */
    async claimDue(limit, leaseMs) {
      const { rows } = await pool.query(
        `WITH due AS (
           SELECT id
             FROM email_outbox
            WHERE (status = 'pending' AND next_attempt_at <= now())
               OR (status = 'sending' AND locked_until < now())
            ORDER BY next_attempt_at
            LIMIT $1
            FOR UPDATE SKIP LOCKED
         ), taken AS (
           UPDATE email_outbox o
              SET status = 'sending',
                  attempts = o.attempts + 1,
                  locked_until = now() + make_interval(secs => $2::numeric / 1000)
             FROM due
            WHERE o.id = due.id
           RETURNING o.*
         )
         SELECT taken.id, taken.loan_id, taken.idempotency_key, taken.attempts,
                taken.request_id, u.email, u.name AS borrower_name, t.name AS item_name,
                l.pickup_code, l.pickup_deadline
           FROM taken
           JOIN loans l ON l.id = taken.loan_id
           JOIN users u ON u.id = l.borrower_id
           JOIN item_types t ON t.id = l.item_type_id`,
        [limit, leaseMs],
      );
      return rows.map(toJob);
    },

    /** True when the loan is still waiting for pickup. The worker checks this before sending. */
    async loanIsHeld(loanId) {
      const { rows } = await pool.query('SELECT status FROM loans WHERE id = $1', [loanId]);
      return rows[0] ? rows[0].status === 'held' : false;
    },

    /**
     * Records a successful send. Only a row still `sending` matches, so a cancel
     * that already skipped the job is not overwritten.
     * Returns false when the row was no longer ours.
     */
    async markSent(id, providerId) {
      const { rowCount } = await pool.query(
        `UPDATE email_outbox
            SET status = 'sent', sent_at = now(), provider_id = $2,
                locked_until = NULL, last_error = NULL
          WHERE id = $1 AND status = 'sending'`,
        [id, providerId || null],
      );
      return rowCount === 1;
    },

    async markSkipped(id) {
      await pool.query(
        `UPDATE email_outbox
            SET status = 'skipped', locked_until = NULL
          WHERE id = $1 AND status IN ('pending', 'sending')`,
        [id],
      );
    },

    async markRetry(id, delayMs, error) {
      await pool.query(
        `UPDATE email_outbox
            SET status = 'pending', locked_until = NULL, last_error = $3,
                next_attempt_at = now() + make_interval(secs => $2::numeric / 1000)
          WHERE id = $1`,
        [id, delayMs, error],
      );
    },

    /**
     * Gives up on a job and flags the loan for the front desk, in one transaction.
     * The loan stays held; staff read the pickup code from the notice list.
     */
    async markFailed(id, error) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const updated = await client.query(
          `UPDATE email_outbox
              SET status = 'failed', locked_until = NULL, last_error = $2
            WHERE id = $1
            RETURNING loan_id`,
          [id, error],
        );
        if (updated.rowCount === 1) {
          await client.query('UPDATE loans SET desk_notice = true WHERE id = $1', [
            updated.rows[0].loan_id,
          ]);
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    /**
     * Puts a failed email back on the queue and clears the desk flag.
     * Only a held loan whose email is `failed` matches, so a second click
     * after the first one already queued does nothing.
     * Returns false when there was nothing to re-queue.
     */
    async requeue(loanId) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const updated = await client.query(
          `UPDATE email_outbox o
              SET status = 'pending',
                  attempts = 0,
                  next_attempt_at = now(),
                  locked_until = NULL,
                  last_error = NULL
             FROM loans l
            WHERE o.loan_id = $1
              AND l.id = o.loan_id
              AND o.status = 'failed'
              AND l.status = 'held'
              AND l.desk_notice
            RETURNING o.id`,
          [loanId],
        );
        if (updated.rowCount === 0) {
          await client.query('ROLLBACK');
          return false;
        }
        await client.query('UPDATE loans SET desk_notice = false WHERE id = $1', [loanId]);
        await client.query('COMMIT');
        return true;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async findByLoan(loanId) {
      const { rows } = await pool.query('SELECT * FROM email_outbox WHERE loan_id = $1', [loanId]);
      return rows[0] || null;
    },
  };
}

module.exports = { createEmailOutboxRepo };
