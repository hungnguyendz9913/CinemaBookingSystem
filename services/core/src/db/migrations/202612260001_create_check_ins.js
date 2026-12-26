/**
 * Check-in admission and idempotent replay tables (doc/database-design.md §§2.5, 5.1; FR-17, BR-48).
 * @param {import("knex").Knex} db
 */
export async function up(db) {
  await db.raw(`
    CREATE TABLE check_ins (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      ticket_id UUID NOT NULL REFERENCES tickets(id) ON DELETE RESTRICT,
      showtime_id UUID NOT NULL REFERENCES showtimes(id) ON DELETE RESTRICT,
      checked_in_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      checked_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_check_ins_ticket UNIQUE (ticket_id)
    );

    CREATE INDEX idx_check_ins_showtime ON check_ins (showtime_id, checked_in_at);
    CREATE INDEX idx_check_ins_actor ON check_ins (checked_in_by);

    CREATE TABLE check_in_replays (
      showtime_id UUID NOT NULL REFERENCES showtimes(id) ON DELETE RESTRICT,
      principal TEXT NOT NULL,
      key VARCHAR(128) COLLATE "C" NOT NULL,
      request_digest VARCHAR(64) NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
      response_status INTEGER NOT NULL,
      response_body JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (showtime_id, principal, key)
    );
  `);
}

/**
 * @param {import("knex").Knex} db
 */
export async function down(db) {
  await db.raw(`
    LOCK TABLE check_in_replays, check_ins IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS (SELECT FROM check_in_replays) THEN
        RAISE EXCEPTION 'Cannot discard retained check-in replay records';
      END IF;
      IF EXISTS (SELECT FROM check_ins) THEN
        RAISE EXCEPTION 'Cannot discard recorded ticket check-in admissions';
      END IF;
    END $$;
    DROP TABLE check_in_replays;
    DROP TABLE check_ins;
  `);
}
