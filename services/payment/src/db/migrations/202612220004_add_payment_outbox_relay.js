/** @param {import('knex').Knex} db */
export async function up(db) {
  await db.schema.alterTable("payment_outbox_events", (table) => {
    table.binary("wire_body");
    table.uuid("claim_token");
  });
}

/** @param {import('knex').Knex} db */
export async function down(db) {
  await db.raw(`
    LOCK TABLE payment_outbox_events IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS (SELECT FROM payment_outbox_events WHERE wire_body IS NOT NULL OR claim_token IS NOT NULL) THEN
        RAISE EXCEPTION 'Cannot discard financial delivery evidence';
      END IF;
    END $$;
    ALTER TABLE payment_outbox_events DROP COLUMN wire_body, DROP COLUMN claim_token;
  `);
}
