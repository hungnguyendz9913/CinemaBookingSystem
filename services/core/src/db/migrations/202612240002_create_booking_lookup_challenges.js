/** @param {import('knex').Knex} knex */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE booking_lookup_challenges (
      id uuid PRIMARY KEY,
      booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
      otp_digest varchar(128) NOT NULL,
      created_at timestamptz NOT NULL,
      otp_expires_at timestamptz NOT NULL,
      failed_attempts_at timestamptz[] NOT NULL DEFAULT '{}',
      used_at timestamptz,
      revoked_at timestamptz,
      grant_hash varchar(128) UNIQUE,
      grant_expires_at timestamptz,
      CHECK (otp_expires_at > created_at),
      CHECK (used_at IS NULL OR revoked_at IS NULL),
      CHECK ((used_at IS NULL AND grant_hash IS NULL AND grant_expires_at IS NULL)
          OR (used_at IS NOT NULL AND grant_hash IS NOT NULL AND grant_expires_at > used_at AND grant_expires_at IS NOT NULL))
    );
    CREATE INDEX idx_booking_lookup_challenges_history ON booking_lookup_challenges (booking_id, created_at);
    CREATE UNIQUE INDEX uq_booking_lookup_challenges_unused ON booking_lookup_challenges (booking_id)
      WHERE used_at IS NULL AND revoked_at IS NULL;
  `);
}

/** @param {import('knex').Knex} knex */
export async function down(knex) {
  await knex.schema.dropTable("booking_lookup_challenges");
}
