/** @param {import("knex").Knex} knex */
export async function up(knex) {
  await knex.schema.createTable("guest_checkout_sessions", (table) => {
    table.string("token_hash", 64).primary();
    table.timestamp("bootstrap_expires_at", { useTz: true }).notNullable();
  });
  await knex.schema.createTable("guest_checkout_grants", (table) => {
    table.string("token_hash", 64).notNullable().references("token_hash").inTable("guest_checkout_sessions");
    table.uuid("booking_id").notNullable().references("id").inTable("bookings").onDelete("CASCADE");
    table.timestamp("expires_at", { useTz: true }).notNullable();
    table.primary(["token_hash", "booking_id"]);
  });
  await knex.schema.alterTable("bookings", (table) => {
    table.index("user_id");
    table.index("client_key_hash");
    table.index("checkout_token_hash");
  });
}

/** @param {import("knex").Knex} knex */
export async function down(knex) {
  await knex.schema.dropTable("guest_checkout_grants");
  await knex.schema.dropTable("guest_checkout_sessions");
  await knex.schema.alterTable("bookings", (table) => {
    table.dropIndex("user_id");
    table.dropIndex("client_key_hash");
    table.dropIndex("checkout_token_hash");
  });
}
