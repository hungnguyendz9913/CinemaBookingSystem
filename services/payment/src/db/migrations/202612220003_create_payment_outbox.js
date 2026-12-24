/** @param {import('knex').Knex} knex */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE payment_outbox_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      event_id UUID NOT NULL UNIQUE,
      payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
      event_type VARCHAR(80) NOT NULL,
      payload JSONB NOT NULL,
      request_id VARCHAR(100) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'processing', 'delivered', 'failed_terminal')),
      attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
      next_retry_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      locked_until TIMESTAMPTZ,
      last_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX idx_pay_outbox_due ON payment_outbox_events (status, next_retry_at, locked_until);
    CREATE UNIQUE INDEX uq_payment_attempt_result ON payment_outbox_events (payment_id)
      WHERE event_type = 'payment_attempt_result';
  `);
}

/** @param {import('knex').Knex} knex */
export async function down(knex) {
  await knex.schema.dropTable("payment_outbox_events");
}
