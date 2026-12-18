/**
 * Credential proof & session rotation tables: account_tokens and refresh_tokens
 * Strictly matches doc/database-design.md §2.2, §5.1, §6.1.
 * @param {import("knex").Knex} knex
 */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE account_tokens (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_type VARCHAR(30) NOT NULL,
      token_hash VARCHAR(128) NOT NULL,
      issued_session_version INTEGER NULL,
      issued_email_digest VARCHAR(128) NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      consumed_at TIMESTAMPTZ NULL,
      revoked_at TIMESTAMPTZ NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_account_tokens_hash UNIQUE (token_hash),
      CONSTRAINT chk_account_tokens_type CHECK (
        token_type IN ('email_verification', 'operational_invitation', 'password_reset')
      ),
      CONSTRAINT chk_account_tokens_reset_binding CHECK (
        token_type <> 'password_reset'
        OR (issued_session_version IS NOT NULL AND issued_email_digest IS NOT NULL)
      )
    );

    CREATE INDEX idx_account_tokens_user_type_created
      ON account_tokens (user_id, token_type, created_at);
  `);

  await knex.raw(`
    CREATE TABLE refresh_tokens (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      family_id UUID NOT NULL,
      token_hash VARCHAR(128) NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ NULL,
      revoked_at TIMESTAMPTZ NULL,
      revoked_reason VARCHAR(50) NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_refresh_hash UNIQUE (token_hash),
      CONSTRAINT chk_refresh_tokens_revoked_reason CHECK (
        revoked_reason IS NULL
        OR revoked_reason IN (
          'logout',
          'reuse_detected',
          'password_change',
          'account_locked',
          'role_or_scope_changed'
        )
      )
    );

    CREATE INDEX idx_refresh_family ON refresh_tokens (family_id);
  `);
}

/**
 * @param {import("knex").Knex} knex
 */
export async function down(knex) {
  await knex.raw(`DROP TABLE IF EXISTS refresh_tokens;`);
  await knex.raw(`DROP TABLE IF EXISTS account_tokens;`);
}
