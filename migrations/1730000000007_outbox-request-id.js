/* Migration #7: the request id that created a loan, copied onto its outbox row
   so the email worker can log the same id (issue #25). */

exports.up = (pgm) => {
  pgm.sql('ALTER TABLE email_outbox ADD COLUMN request_id text;');
};

exports.down = (pgm) => {
  pgm.sql('ALTER TABLE email_outbox DROP COLUMN request_id;');
};
