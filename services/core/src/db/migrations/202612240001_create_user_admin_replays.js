/** @param {import("knex").Knex} knex */
export async function up(knex) {
  await knex.schema.createTable("user_admin_replays", (table) => {
    table
      .uuid("actor_id")
      .notNullable()
      .references("users.id")
      .onDelete("CASCADE");
    table.string("operation", 10).notNullable();
    table.string("target", 36).notNullable();
    table.string("idempotency_key", 128).notNullable();
    table.string("input_digest", 64).notNullable();
    table.jsonb("response").notNullable();
    table.timestamp("expires_at", { useTz: true }).notNullable().index();
    table.primary(["actor_id", "operation", "target", "idempotency_key"]);
  });
  await knex.raw(
    "CREATE INDEX idx_users_admin_name ON users (lower(full_name), id)",
  );
  await knex.raw(
    "CREATE INDEX idx_users_admin_cluster ON users (cinema_cluster_id)",
  );
  await knex.raw("CREATE INDEX idx_users_admin_role ON users (role_code)");
  await knex.raw(
    "CREATE INDEX idx_refresh_tokens_user_active ON refresh_tokens (user_id) WHERE revoked_at IS NULL",
  );
}

/** @param {import("knex").Knex} knex */
export async function down(knex) {
  await knex.raw(
    "DROP INDEX idx_refresh_tokens_user_active, idx_users_admin_role, idx_users_admin_cluster, idx_users_admin_name",
  );
  await knex.schema.dropTable("user_admin_replays");
}
