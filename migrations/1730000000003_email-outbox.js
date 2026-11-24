/* Migration #3: the email outbox. A claim writes its loan and one outbox row in the same
   transaction, so a held loan always has an email waiting to go out. The worker in
   src/workers/email-worker.js sends it later; the API never waits on the email company. */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE email_outbox (
      id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      loan_id          uuid NOT NULL UNIQUE REFERENCES loans(id) ON DELETE CASCADE,
      -- Sent to Resend as the Idempotency-Key header. Starts as the loan id, so a retry after
      -- a lost response can never deliver a second email.
      idempotency_key  text NOT NULL,
      -- pending: waiting for its next try. sending: a worker has it (until locked_until).
      -- sent: Resend accepted it. failed: gave up after the last try (see #23).
      status           text NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
      attempts         integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
      next_attempt_at  timestamptz NOT NULL DEFAULT now(),
      locked_until     timestamptz,
      last_error       text,
      provider_id      text,
      created_at       timestamptz NOT NULL DEFAULT now(),
      sent_at          timestamptz
    );
    -- Lets the worker find due jobs quickly.
    CREATE INDEX email_outbox_due_idx ON email_outbox (next_attempt_at)
      WHERE status IN ('pending', 'sending');
  `);
};

exports.down = (pgm) => {
  pgm.sql('DROP TABLE email_outbox;');
};
