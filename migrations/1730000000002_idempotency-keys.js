/* Migration #2: remembers each claim's Idempotency-Key so a retried request replays the first
   loan instead of creating a second one. Keys are scoped to the person who sent them. */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE idempotency_keys (
      user_id       uuid NOT NULL REFERENCES users(id),
      key           text NOT NULL CHECK (char_length(key) BETWEEN 8 AND 128),
      -- SHA-256 of the request body, to tell "same request again" from "key reused for
      -- something else".
      request_hash  text NOT NULL,
      loan_id       uuid NOT NULL REFERENCES loans(id),
      created_at    timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, key)
    );
  `);
};

exports.down = (pgm) => {
  pgm.sql('DROP TABLE idempotency_keys;');
};
