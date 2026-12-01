/* Migration #4: the front-desk flag for a pickup email that never went out (issue #23).
   The loan stays held. Staff read the code from GET /desk/notices and can re-queue the email. */

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE loans
      ADD COLUMN desk_notice boolean NOT NULL DEFAULT false;
    CREATE INDEX loans_desk_notice_idx ON loans (building_id)
      WHERE desk_notice AND status = 'held';
  `);
};

exports.down = (pgm) => {
  pgm.sql('ALTER TABLE loans DROP COLUMN desk_notice;');
};
