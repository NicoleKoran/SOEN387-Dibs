/* Migration #6: optional condition noted when an item comes back (issue #26).
   Null means the client did not send one, which is what every 1.0 client does. */

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE loans
      ADD COLUMN return_condition text
      CHECK (return_condition IS NULL OR return_condition IN ('good', 'worn', 'damaged'));
  `);
};

exports.down = (pgm) => {
  pgm.sql('ALTER TABLE loans DROP COLUMN return_condition;');
};
