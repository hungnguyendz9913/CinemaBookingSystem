/** @param {import("knex").Knex} knex */
export async function up(knex) {
  await knex.raw(`
    ALTER TABLE payments
      ADD COLUMN compensation_status VARCHAR(20) NOT NULL DEFAULT 'none'
        CHECK (compensation_status IN ('none', 'required', 'completed')),
      ADD COLUMN compensation_operation_id UUID UNIQUE,
      ADD COLUMN compensation_reason VARCHAR(20) CHECK (compensation_reason IN ('refund', 'reversal')),
      ADD COLUMN compensation_command_reason VARCHAR(30)
        CHECK (compensation_command_reason IN ('user_cancellation', 'late_payment', 'amount_mismatch', 'duplicate_payment')),
      ADD COLUMN compensation_attempts INTEGER NOT NULL DEFAULT 0 CHECK (compensation_attempts BETWEEN 0 AND 6),
      ADD COLUMN compensation_submissions INTEGER NOT NULL DEFAULT 0 CHECK (compensation_submissions BETWEEN 0 AND 3),
      ADD COLUMN compensation_submission_started_at TIMESTAMPTZ,
      ADD COLUMN compensation_lease_token UUID,
      ADD COLUMN compensation_locked_until TIMESTAMPTZ,
      ADD COLUMN next_compensation_retry_at TIMESTAMPTZ,
      ADD COLUMN last_compensation_error TEXT,
      ADD COLUMN compensated_at TIMESTAMPTZ,
      ADD CONSTRAINT chk_payments_comp_only_on_success
        CHECK (compensation_status = 'none' OR attempt_status = 'succeeded'),
      ADD CONSTRAINT chk_payments_comp_identity CHECK (
        (compensation_status = 'none' AND compensation_operation_id IS NULL
          AND compensation_reason IS NULL AND compensation_command_reason IS NULL)
        OR (compensation_status <> 'none' AND compensation_operation_id IS NOT NULL
          AND compensation_operation_id <> operation_id AND compensation_reason IS NOT NULL
          AND compensation_command_reason IS NOT NULL
          AND ((compensation_reason = 'refund') = (compensation_command_reason = 'user_cancellation')))
      ),
      ADD CONSTRAINT chk_payments_compensation_lease
        CHECK ((compensation_lease_token IS NULL) = (compensation_locked_until IS NULL)),
      ADD CONSTRAINT chk_payments_compensated_at
        CHECK ((compensation_status = 'completed') = (compensated_at IS NOT NULL));

    CREATE INDEX idx_payments_comp_retry ON payments (compensation_status, next_compensation_retry_at)
      WHERE compensation_status = 'required';

    CREATE TABLE simulated_compensation_receipts (
      operation_id UUID PRIMARY KEY REFERENCES payments(compensation_operation_id) ON DELETE RESTRICT,
      amount_vnd BIGINT NOT NULL CHECK (amount_vnd >= 0),
      applied_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );

    CREATE TABLE payment_compensation_recovery_audit (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      operation_id UUID NOT NULL REFERENCES payments(compensation_operation_id) ON DELETE RESTRICT,
      operator_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('check', 'requeue')),
      outcome TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
  `);
}

/** @param {import("knex").Knex} knex */
export async function down(knex) {
  await knex.raw(`
    LOCK TABLE payments, simulated_compensation_receipts, payment_compensation_recovery_audit
      IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS (SELECT FROM payments WHERE compensation_status <> 'none')
        OR EXISTS (SELECT FROM simulated_compensation_receipts)
        OR EXISTS (SELECT FROM payment_compensation_recovery_audit) THEN
        RAISE EXCEPTION 'Cannot discard compensation evidence';
      END IF;
    END $$;
    DROP TABLE payment_compensation_recovery_audit, simulated_compensation_receipts;
    DROP INDEX idx_payments_comp_retry;
    ALTER TABLE payments
      DROP COLUMN compensation_status, DROP COLUMN compensation_operation_id,
      DROP COLUMN compensation_reason, DROP COLUMN compensation_command_reason,
      DROP COLUMN compensation_attempts, DROP COLUMN compensation_submissions,
      DROP COLUMN compensation_submission_started_at, DROP COLUMN compensation_lease_token,
      DROP COLUMN compensation_locked_until, DROP COLUMN next_compensation_retry_at,
      DROP COLUMN last_compensation_error, DROP COLUMN compensated_at;
  `);
}
