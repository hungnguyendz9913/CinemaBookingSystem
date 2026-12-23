/** @param {import("knex").Knex} db */
export async function up(db) {
  await db.raw(`
    CREATE TABLE booking_payments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
      operation_id uuid NOT NULL UNIQUE,
      payment_id uuid UNIQUE,
      execution_mode varchar(20) NOT NULL CHECK (execution_mode IN ('simulated','gateway')),
      gateway_provider varchar(30),
      amount_vnd bigint NOT NULL CHECK (amount_vnd >= 0),
      collected_amount_vnd bigint CHECK (collected_amount_vnd >= 0),
      attempt_status varchar(20) NOT NULL DEFAULT 'pending' CHECK (attempt_status IN ('pending','succeeded','failed')),
      compensation_status varchar(20) NOT NULL DEFAULT 'none' CHECK (compensation_status IN ('none','required','completed')),
      compensation_reason varchar(30) CHECK (compensation_reason IN ('user_cancellation','late_payment','duplicate_payment','amount_mismatch')),
      checkout_url varchar(1000),
      gateway_session_expires_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CHECK ((attempt_status = 'succeeded') = (collected_amount_vnd IS NOT NULL)),
      CHECK ((compensation_status = 'none') = (compensation_reason IS NULL))
    );
    CREATE UNIQUE INDEX uq_booking_payments_active_attempt
      ON booking_payments (booking_id) WHERE attempt_status = 'pending';
    CREATE INDEX idx_booking_payments_latest
      ON booking_payments (booking_id, created_at DESC, id DESC);
    CREATE TABLE booking_payment_replays (
      booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
      principal text NOT NULL,
      key varchar(128) COLLATE "C" NOT NULL CHECK (key ~ '^[A-Za-z0-9_-]{16,128}$'),
      mode varchar(20) NOT NULL,
      attempt_id uuid NOT NULL UNIQUE REFERENCES booking_payments(id) ON DELETE RESTRICT,
      response jsonb NOT NULL,
      PRIMARY KEY (booking_id, principal, key)
    );
  `);
}

/** @param {import("knex").Knex} db */
export async function down(db) {
  await db.raw(`
    LOCK TABLE booking_payment_replays, booking_payments IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS (SELECT FROM booking_payments) THEN
        RAISE EXCEPTION 'Cannot discard financial execution records';
      END IF;
    END $$;
    DROP TABLE booking_payment_replays, booking_payments;
  `);
}
