/**
 * Identity table: users
 * Strictly matches doc/database-design.md §2.2, §5.1, §6.1.
 * @param {import("knex").Knex} knex
 */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email VARCHAR(255) NOT NULL,
      full_name VARCHAR(150) NOT NULL,
      phone VARCHAR(30) NULL,
      password_hash VARCHAR(255) NULL,
      role_code VARCHAR(20) NOT NULL REFERENCES roles(code) ON DELETE RESTRICT,
      cinema_cluster_id UUID NULL REFERENCES cinema_clusters(id) ON DELETE RESTRICT,
      email_verified_at TIMESTAMPTZ NULL,
      session_version INTEGER NOT NULL DEFAULT 1,
      is_locked BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_users_email UNIQUE (email),
      CONSTRAINT chk_users_session_version CHECK (session_version > 0),
      CONSTRAINT chk_users_cluster_scope CHECK (
        (role_code IN ('staff', 'manager') AND cinema_cluster_id IS NOT NULL)
        OR (role_code IN ('customer', 'admin') AND cinema_cluster_id IS NULL)
      ),
      CONSTRAINT chk_users_ops_password CHECK (
        role_code = 'customer'
        OR email_verified_at IS NULL
        OR password_hash IS NOT NULL
      )
    );
  `);
}

/**
 * @param {import("knex").Knex} knex
 */
export async function down(knex) {
  await knex.raw(`DROP TABLE IF EXISTS users;`);
}
