/**
 * Google OAuth identities and single-use OAuth PKCE flow tables (EXT-04, BR-104).
 * Strictly matches doc/database-design.md §2.2.
 * @param {import("knex").Knex} knex
 */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE oauth_identities (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider VARCHAR(30) NOT NULL,
      provider_subject VARCHAR(255) NOT NULL,
      verified_email VARCHAR(255) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT chk_oauth_identities_provider CHECK (provider IN ('google')),
      CONSTRAINT uq_oauth_provider_sub UNIQUE (provider, provider_subject),
      CONSTRAINT uq_oauth_user_provider UNIQUE (user_id, provider)
    );

    CREATE TABLE oauth_flows (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      state_hash VARCHAR(128) NOT NULL,
      browser_binding_hash VARCHAR(128) NOT NULL,
      nonce_hash VARCHAR(128) NOT NULL,
      pkce_verifier_ciphertext BYTEA NULL,
      purpose VARCHAR(16) NOT NULL,
      target_user_id UUID NULL REFERENCES users(id) ON DELETE CASCADE,
      refresh_family_id UUID NULL,
      session_version INTEGER NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      consumed_at TIMESTAMPTZ NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_oauth_flows_state_hash UNIQUE (state_hash),
      CONSTRAINT chk_oauth_flows_purpose CHECK (purpose IN ('sign_in', 'link')),
      CONSTRAINT chk_oauth_flows_purpose_binding CHECK (
        (
          purpose = 'sign_in'
          AND target_user_id IS NULL
          AND refresh_family_id IS NULL
          AND session_version IS NULL
        )
        OR (
          purpose = 'link'
          AND target_user_id IS NOT NULL
          AND refresh_family_id IS NOT NULL
          AND session_version IS NOT NULL
          AND session_version > 0
        )
      )
    );

    CREATE INDEX idx_oauth_flows_expires_at ON oauth_flows (expires_at);
  `);
}

/**
 * @param {import("knex").Knex} knex
 */
export async function down(knex) {
  await knex.raw(`DROP TABLE IF EXISTS oauth_flows;`);
  await knex.raw(`DROP TABLE IF EXISTS oauth_identities;`);
}
