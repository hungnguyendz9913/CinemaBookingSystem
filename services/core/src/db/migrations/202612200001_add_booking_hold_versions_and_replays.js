/** @param {import("knex").Knex} knex */
export async function up(knex) {
  await knex.schema.alterTable("bookings", (table) => {
    table.uuid("booking_version").notNullable().defaultTo(knex.raw("gen_random_uuid()"));
  });
  await knex.schema.createTable("booking_hold_replays", (table) => {
    table.uuid("showtime_id").notNullable().references("id").inTable("showtimes").onDelete("RESTRICT");
    table.text("principal").notNullable();
    table.string("key", 128).notNullable();
    table.jsonb("input").notNullable();
    table.jsonb("result").notNullable();
    table.timestamp("expires_at", { useTz: true }).notNullable().index();
    table.primary(["showtime_id", "principal", "key"]);
  });
}

/** @param {import("knex").Knex} knex */
export async function down(knex) {
  await knex.schema.dropTable("booking_hold_replays");
  await knex.schema.alterTable("bookings", (table) => table.dropColumn("booking_version"));
}
