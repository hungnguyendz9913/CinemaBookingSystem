/** @param {import("knex").Knex} knex */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE screening_rooms (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      cinema_cluster_id UUID NOT NULL REFERENCES cinema_clusters(id) ON DELETE RESTRICT,
      name VARCHAR(100) NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_screening_rooms_cluster_name UNIQUE (cinema_cluster_id, name)
    );
  `);
}

/** @param {import("knex").Knex} knex */
export async function down(knex) {
  await knex.schema.dropTable("screening_rooms");
}
