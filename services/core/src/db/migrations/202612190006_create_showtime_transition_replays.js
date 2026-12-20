/** @param {import("knex").Knex} knex */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE showtime_transition_replays (
      showtime_id UUID NOT NULL REFERENCES showtimes(id) ON DELETE RESTRICT,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      idempotency_key VARCHAR(128) COLLATE "C" NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9_-]{16,128}$'),
      action VARCHAR(20) NOT NULL CHECK (action IN ('open_sales','start','complete')),
      response_detail JSONB NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      PRIMARY KEY (showtime_id, user_id, idempotency_key)
    );
    CREATE INDEX idx_showtime_transition_replays_expiry ON showtime_transition_replays (expires_at);
  `);
}

/** @param {import("knex").Knex} knex */
export async function down(knex) {
  await knex.schema.dropTable("showtime_transition_replays");
}
