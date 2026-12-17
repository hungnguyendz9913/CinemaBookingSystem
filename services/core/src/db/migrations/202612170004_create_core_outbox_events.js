/**
 * Durable transactional outbox table: core_outbox_events
 * Strictly matches doc/database-design.md §2.5, §5.1, §6.1.
 * @param {import("knex").Knex} knex
 */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE core_outbox_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      operation_id UUID NOT NULL,
      target_service VARCHAR(30) NOT NULL,
      event_type VARCHAR(80) NOT NULL,
      aggregate_id UUID NOT NULL,
      payload JSONB NOT NULL,
      request_id VARCHAR(100) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      locked_until TIMESTAMPTZ NULL,
      last_error TEXT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_core_outbox_operation_id UNIQUE (operation_id),
      CONSTRAINT chk_core_outbox_target_service CHECK (target_service IN ('payment', 'notification')),
      CONSTRAINT chk_core_outbox_status CHECK (status IN ('pending', 'processing', 'delivered', 'failed_terminal')),
      CONSTRAINT chk_core_outbox_attempts CHECK (attempts >= 0)
    );

    CREATE INDEX idx_core_outbox_due
      ON core_outbox_events (status, next_retry_at, locked_until);

    CREATE INDEX idx_core_outbox_aggregate_event
      ON core_outbox_events (aggregate_id, event_type, status);
  `);
}

/**
 * @param {import("knex").Knex} knex
 */
export async function down(knex) {
  await knex.raw(`DROP TABLE IF EXISTS core_outbox_events;`);
}
