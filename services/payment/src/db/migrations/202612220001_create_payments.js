/** @param {import('knex').Knex} knex */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE payments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      operation_id UUID NOT NULL UNIQUE,
      booking_id UUID NOT NULL,
      request_id VARCHAR(100) NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      amount_vnd BIGINT NOT NULL CHECK (amount_vnd >= 0),
      collected_amount_vnd BIGINT CHECK (collected_amount_vnd >= 0),
      execution_mode VARCHAR(20) NOT NULL CHECK (execution_mode = 'simulated'),
      attempt_status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (attempt_status IN ('pending', 'succeeded', 'failed')),
      success_source VARCHAR(30) CHECK (success_source = 'simulated'),
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      CHECK ((attempt_status = 'succeeded') = (collected_amount_vnd IS NOT NULL)),
      CHECK ((attempt_status = 'succeeded') = (success_source IS NOT NULL)),
      CHECK (collected_amount_vnd = amount_vnd)
    );
    CREATE INDEX idx_payments_booking ON payments (booking_id);
    CREATE INDEX idx_payments_pending ON payments (created_at, id) WHERE attempt_status = 'pending';
  `);
}

/** @param {import('knex').Knex} knex */
export async function down(knex) {
  await knex.schema.dropTable("payments");
}
