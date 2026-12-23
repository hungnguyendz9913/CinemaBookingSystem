/** @param {import("knex").Knex} db */
export async function up(db) {
  await db.schema.createTable("payment_result_conflicts", (table) => {
    table.uuid("id").primary().defaultTo(db.raw("gen_random_uuid()"));
    table.uuid("attempt_id").references("id").inTable("booking_payments").onDelete("RESTRICT");
    table.string("evidence_digest", 64).notNullable().unique();
    table.string("reason", 40).notNullable();
    table.jsonb("evidence").notNullable();
    table.timestamp("recorded_at", { useTz: true }).notNullable().defaultTo(db.fn.now());
    table.timestamp("resolved_at", { useTz: true });
  });
  await db.raw("CREATE INDEX idx_unresolved_payment_result_conflicts ON payment_result_conflicts (attempt_id) WHERE resolved_at IS NULL");
}

/** @param {import("knex").Knex} db */
export async function down(db) {
  await db.raw(`
    LOCK TABLE payment_result_conflicts IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS (SELECT FROM payment_result_conflicts) THEN
        RAISE EXCEPTION 'Cannot discard payment reconciliation evidence';
      END IF;
    END $$;
    DROP TABLE payment_result_conflicts;
  `);
}
