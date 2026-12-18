/**
 * Initial identity & venue anchor tables: roles and cinema_clusters
 * Strictly matches doc/database-design.md §§2.2–2.3, §6.1.
 * @param {import("knex").Knex} knex
 */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE roles (
      code VARCHAR(20) PRIMARY KEY,
      name VARCHAR(50) NOT NULL,
      CONSTRAINT chk_roles_code CHECK (code IN ('customer', 'staff', 'manager', 'admin'))
    );
  `);

  await knex.raw(`
    CREATE TABLE cinema_clusters (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(150) NOT NULL,
      location VARCHAR(255) NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

/**
 * @param {import("knex").Knex} knex
 */
export async function down(knex) {
  await knex.raw(`DROP TABLE IF EXISTS cinema_clusters;`);
  await knex.raw(`DROP TABLE IF EXISTS roles;`);
}
