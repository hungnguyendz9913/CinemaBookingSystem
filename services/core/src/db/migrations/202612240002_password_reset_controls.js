/**
 * Password-reset durable rolling rate-limit events and operator Admin reset command ledger.
 * Strictly matches doc/database-design.md §2.2, §6.1, §7 (`BR-110`, `DB-REV-04`, `D-07`, `D-10`).
 * @param {import("knex").Knex} db
 */
export async function up(db) {
  await db.raw(`
    CREATE TABLE password_reset_rate_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      key_type VARCHAR(10) NOT NULL,
      key_digest VARCHAR(128) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT chk_password_reset_rate_events_key_type CHECK (
        key_type IN ('email', 'ip')
      )
    );

    CREATE INDEX idx_password_reset_rate_events_lookup
      ON password_reset_rate_events (key_type, key_digest, created_at);

    CREATE TABLE operator_password_reset_commands (
      command_id UUID PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      operator_id VARCHAR(120) NOT NULL,
      reason VARCHAR(500) NOT NULL,
      request_id VARCHAR(100) NOT NULL,
      executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT chk_operator_password_reset_operator_id CHECK (
        char_length(btrim(operator_id)) > 0
      ),
      CONSTRAINT chk_operator_password_reset_reason CHECK (
        char_length(btrim(reason)) > 0
      )
    );

    CREATE INDEX idx_operator_password_reset_commands_user
      ON operator_password_reset_commands (user_id, executed_at);
  `);
}

/**
 * @param {import("knex").Knex} db
 */
export async function down(db) {
  await db.raw(`
    DROP TABLE IF EXISTS operator_password_reset_commands;
    DROP TABLE IF EXISTS password_reset_rate_events;
  `);
}
