/** @param {import("knex").Knex} db */
export async function up(db) {
  await db.raw(`
    CREATE TABLE concession_selections (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
      concession_combo_id uuid NOT NULL REFERENCES concession_combos(id) ON DELETE RESTRICT,
      combo_name_snapshot varchar(150) NOT NULL,
      unit_price_vnd integer NOT NULL CHECK (unit_price_vnd >= 0),
      quantity integer NOT NULL CHECK (quantity > 0),
      subtotal_vnd integer NOT NULL CHECK (subtotal_vnd = unit_price_vnd * quantity),
      CONSTRAINT uq_concession_per_booking UNIQUE (booking_id, concession_combo_id)
    );
    CREATE TABLE checkout_confirmations (
      booking_id uuid PRIMARY KEY REFERENCES bookings(id) ON DELETE RESTRICT,
      key varchar(128) NOT NULL,
      expected_version text NOT NULL,
      review_version text NOT NULL,
      result jsonb NOT NULL,
      expires_at timestamptz NOT NULL
    );
  `);
}

/** @param {import("knex").Knex} db */
export async function down(db) {
  await db.raw(`
    LOCK TABLE checkout_confirmations, concession_selections IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS (SELECT FROM checkout_confirmations) OR EXISTS (SELECT FROM concession_selections)
      THEN RAISE EXCEPTION 'Cannot discard checkout selections or confirmations';
      END IF;
    END $$;
    DROP TABLE checkout_confirmations, concession_selections;
  `);
}
