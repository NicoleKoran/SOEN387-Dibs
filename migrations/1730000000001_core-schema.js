/* Migration #1: core tables for buildings, people, item types and loans. */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE buildings (
      id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name        text NOT NULL,
      created_at  timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE users (
      id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      building_id    uuid NOT NULL REFERENCES buildings(id),
      email          text NOT NULL,
      name           text NOT NULL,
      password_hash  text NOT NULL,
      role           text NOT NULL CHECK (role IN ('resident', 'staff', 'manager')),
      created_at     timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX users_email_key ON users (lower(email));

    CREATE TABLE item_types (
      id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      building_id  uuid NOT NULL REFERENCES buildings(id),
      name         text NOT NULL,
      description  text,
      count        integer NOT NULL CHECK (count BETWEEN 1 AND 500),
      -- The contended resource. The CHECK is a last line of defence: even a buggy
      -- update can never push the free count below zero or above the total.
      available    integer NOT NULL,
      loan_hours   integer NOT NULL CHECK (loan_hours BETWEEN 1 AND 168),
      created_at   timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT item_types_available_check CHECK (available >= 0 AND available <= count),
      UNIQUE (building_id, name)
    );

    CREATE TABLE item_type_roles (
      item_type_id  uuid NOT NULL REFERENCES item_types(id) ON DELETE CASCADE,
      role          text NOT NULL CHECK (role IN ('resident', 'staff', 'manager')),
      PRIMARY KEY (item_type_id, role)
    );

    CREATE TABLE loans (
      id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      item_type_id     uuid NOT NULL REFERENCES item_types(id),
      borrower_id      uuid NOT NULL REFERENCES users(id),
      building_id      uuid NOT NULL REFERENCES buildings(id),
      status           text NOT NULL DEFAULT 'held'
                       CHECK (status IN ('held', 'checked_out', 'returned', 'expired', 'cancelled')),
      pickup_code      text NOT NULL CHECK (pickup_code ~ '^[0-9]{6}$'),
      created_at       timestamptz NOT NULL DEFAULT now(),
      pickup_deadline  timestamptz NOT NULL,
      picked_up_at     timestamptz,
      due_at           timestamptz,
      returned_at      timestamptz
    );
    CREATE INDEX loans_borrower_status_idx ON loans (borrower_id, status);
    CREATE INDEX loans_building_idx ON loans (building_id, created_at DESC);
    -- Lets the expiry worker find stale holds quickly.
    CREATE INDEX loans_held_deadline_idx ON loans (pickup_deadline) WHERE status = 'held';
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE loans;
    DROP TABLE item_type_roles;
    DROP TABLE item_types;
    DROP TABLE users;
    DROP TABLE buildings;
  `);
};
