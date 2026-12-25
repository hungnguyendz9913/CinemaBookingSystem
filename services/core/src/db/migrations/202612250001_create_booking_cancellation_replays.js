/** @param {import('knex').Knex} knex */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE booking_cancellation_replays (
      booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
      principal text NOT NULL,
      key varchar(128) COLLATE "C" NOT NULL,
      request_digest varchar(64) NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (booking_id, principal, key)
    );
  `);
}

/** @param {import('knex').Knex} knex */
export async function down(knex) {
  await knex.raw("LOCK TABLE booking_cancellation_replays IN ACCESS EXCLUSIVE MODE");
  if (await knex("booking_cancellation_replays").first("booking_id")) {
    throw new Error("Cannot remove retained booking cancellation replay records");
  }
  await knex.schema.dropTable("booking_cancellation_replays");
}
