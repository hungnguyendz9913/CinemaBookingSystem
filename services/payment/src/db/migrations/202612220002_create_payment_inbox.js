/** @param {import('knex').Knex} knex */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE payment_inbox_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      sender_service VARCHAR(50) NOT NULL,
      operation_id VARCHAR(100) NOT NULL,
      payload_digest VARCHAR(128) NOT NULL,
      processed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      UNIQUE (sender_service, operation_id)
    );
  `);
}

/** @param {import('knex').Knex} knex */
export async function down(knex) {
  await knex.schema.dropTable("payment_inbox_events");
}
