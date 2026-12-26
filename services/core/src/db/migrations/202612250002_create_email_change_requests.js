/**
 * Customer email-change requests and history indexes (BR-111, database-design §§2.2, 5.1).
 * @param {import("knex").Knex} knex
 */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE email_change_requests (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      proposed_email VARCHAR(255) NULL,
      issued_session_version INTEGER NOT NULL,
      current_proof_hash VARCHAR(128) NULL,
      proposed_proof_hash VARCHAR(128) NULL,
      current_confirmed_at TIMESTAMPTZ NULL,
      proposed_confirmed_at TIMESTAMPTZ NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      expires_at TIMESTAMPTZ NOT NULL,
      closed_at TIMESTAMPTZ NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT chk_email_change_session_version CHECK (issued_session_version > 0),
      CONSTRAINT chk_email_change_status CHECK (
        status IN ('pending', 'completed', 'replaced', 'expired', 'conflict', 'revoked')
      ),
      CONSTRAINT chk_email_change_pending_fields CHECK (
        (
          status = 'pending'
          AND proposed_email IS NOT NULL
          AND current_proof_hash IS NOT NULL
          AND proposed_proof_hash IS NOT NULL
          AND current_proof_hash <> proposed_proof_hash
          AND closed_at IS NULL
        )
        OR (
          status <> 'pending'
          AND proposed_email IS NULL
          AND current_proof_hash IS NULL
          AND proposed_proof_hash IS NULL
          AND closed_at IS NOT NULL
        )
      ),
      CONSTRAINT chk_email_change_completed_confirmations CHECK (
        status <> 'completed'
        OR (current_confirmed_at IS NOT NULL AND proposed_confirmed_at IS NOT NULL)
      )
    );

    CREATE UNIQUE INDEX uq_email_change_open_user
      ON email_change_requests (user_id)
      WHERE status = 'pending';

    CREATE UNIQUE INDEX uq_email_change_current_proof
      ON email_change_requests (current_proof_hash)
      WHERE current_proof_hash IS NOT NULL;

    CREATE UNIQUE INDEX uq_email_change_proposed_proof
      ON email_change_requests (proposed_proof_hash)
      WHERE proposed_proof_hash IS NOT NULL;

    CREATE INDEX idx_email_change_user_created
      ON email_change_requests (user_id, created_at);

    CREATE INDEX idx_email_change_pending_expiry
      ON email_change_requests (expires_at) WHERE status = 'pending';

    CREATE INDEX idx_email_change_closed
      ON email_change_requests (closed_at) WHERE closed_at IS NOT NULL;

    CREATE INDEX idx_bookings_user_created
      ON bookings (user_id, created_at DESC);

    CREATE INDEX idx_bookings_user_status
      ON bookings (user_id, status)
      WHERE user_id IS NOT NULL;
  `);
}

/**
 * @param {import("knex").Knex} knex
 */
export async function down(knex) {
  await knex.raw(`
    DROP INDEX IF EXISTS idx_bookings_user_status;
    DROP INDEX IF EXISTS idx_bookings_user_created;

    DROP TABLE email_change_requests;
  `);
}
