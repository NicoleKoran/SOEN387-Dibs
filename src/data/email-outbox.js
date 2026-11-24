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
                u.email, u.name AS borrower_name, t.name AS item_name,
                l.pickup_code, l.pickup_deadline
           FROM taken
           JOIN loans l ON l.id = taken.loan_id
           JOIN users u ON u.id = l.borrower_id
           JOIN item_types t ON t.id = l.item_type_id`,
        [limit, leaseMs],
      );
      return rows.map(toJob);
    },

    async markSent(id, providerId) {
      await pool.query(
        `UPDATE email_outbox
            SET status = 'sent', sent_at = now(), provider_id = $2,
                locked_until = NULL, last_error = NULL
          WHERE id = $1`,
        [id, providerId || null],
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

    /** Gives up on a job. Issue #23 also flags the loan for the front desk here. */
    async markFailed(id, error) {
      await pool.query(
        `UPDATE email_outbox
            SET status = 'failed', locked_until = NULL, last_error = $2
          WHERE id = $1`,
        [id, error],
      );
    },

    async findByLoan(loanId) {
      const { rows } = await pool.query('SELECT * FROM email_outbox WHERE loan_id = $1', [loanId]);
      return rows[0] || null;
    },
  };
}

module.exports = { createEmailOutboxRepo };
