/* Migration #5: an outbox row can be skipped when the hold is cancelled before the
   email goes out (issue #52). A sent email stays sent; we cannot unsend it. */

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_status_check;
    ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_status_check
      CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'skipped'));
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    UPDATE email_outbox SET status = 'failed' WHERE status = 'skipped';
    ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_status_check;
    ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_status_check
      CHECK (status IN ('pending', 'sending', 'sent', 'failed'));
  `);
};
