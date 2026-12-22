/** @param {import("knex").Knex} db */
export async function up(db) {
  await db.schema.createTable("core_inbox_events", (table) => {
    table.uuid("id").primary().defaultTo(db.raw("gen_random_uuid()"));
    table.string("sender_service", 50).notNullable();
    table.string("event_id", 100).notNullable();
    table.string("payload_digest", 128).notNullable();
    table.integer("response_status");
    table.jsonb("response_body");
    table.timestamp("processed_at", { useTz: true }).notNullable().defaultTo(db.fn.now());
    table.unique(["sender_service", "event_id"], { indexName: "uq_core_inbox" });
  });
}

/** @param {import("knex").Knex} db */
export async function down(db) {
  await db.raw(`
    LOCK TABLE core_inbox_events IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS (SELECT FROM core_inbox_events) THEN
        RAISE EXCEPTION 'Cannot discard financial event receipts';
      END IF;
    END $$;
    DROP TABLE core_inbox_events;
  `);
}
