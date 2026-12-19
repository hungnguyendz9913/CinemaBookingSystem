/** @param {import("knex").Knex} knex */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE seat_map_publication_replays (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      admin_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      room_id UUID NOT NULL REFERENCES screening_rooms(id) ON DELETE RESTRICT,
      idempotency_key VARCHAR(128) COLLATE "C" NOT NULL
        CHECK (idempotency_key ~ '^[A-Za-z0-9_-]{16,128}$'),
      request_payload JSONB NOT NULL,
      response_layout JSONB,
      expires_at TIMESTAMPTZ NOT NULL,
      UNIQUE (room_id, admin_id, idempotency_key)
    );
    CREATE INDEX idx_seat_map_replays_room_expiry
      ON seat_map_publication_replays (room_id, expires_at);
  `);
}

/** @param {import("knex").Knex} knex */
export async function down(knex) {
  await knex.schema.dropTable("seat_map_publication_replays");
}
