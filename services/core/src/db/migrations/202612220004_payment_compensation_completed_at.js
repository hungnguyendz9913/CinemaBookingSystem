/** @param {import("knex").Knex} db */
export async function up(db) {
  await db.raw(`
    ALTER TABLE booking_payments
      ADD COLUMN compensation_completed_at TIMESTAMPTZ,
      ADD CONSTRAINT chk_payment_compensation_completion CHECK (
        compensation_completed_at IS NULL OR compensation_status = 'completed'
      );
  `);
}

/** @param {import("knex").Knex} db */
export async function down(db) {
  await db.raw(`
    LOCK TABLE booking_payments IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS (SELECT FROM booking_payments WHERE compensation_completed_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Cannot discard verified compensation timestamps';
      END IF;
    END $$;
    ALTER TABLE booking_payments
      DROP CONSTRAINT chk_payment_compensation_completion,
      DROP COLUMN compensation_completed_at;
  `);
}
