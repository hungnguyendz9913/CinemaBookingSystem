/**
 * Notification service tables: notification_jobs, delivery_attempts, notification_inbox_events
 * Strictly matches doc/database-design.md §4.2, §5.1, §6.1.
 * @param {import("knex").Knex} knex
 */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE notification_jobs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      delivery_id UUID NOT NULL,
      request_id VARCHAR(100) NOT NULL,
      template_type VARCHAR(40) NOT NULL,
      booking_id UUID NULL,
      user_id UUID NULL,
      payload_ciphertext BYTEA NULL,
      send_before TIMESTAMPTZ NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'queued',
      attempts INTEGER NOT NULL DEFAULT 0,
      next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      locked_until TIMESTAMPTZ NULL,
      sent_at TIMESTAMPTZ NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_notification_jobs_delivery_id UNIQUE (delivery_id),
      CONSTRAINT chk_notification_jobs_template_type CHECK (
        template_type IN (
          'email_verification',
          'operational_invitation',
          'booking_lookup_otp',
          'ticket_e_tickets',
          'password_reset',
          'email_change_confirmation',
          'credential_change_notice'
        )
      ),
      CONSTRAINT chk_notification_jobs_status CHECK (
        status IN ('queued', 'processing', 'retrying', 'sent', 'failed_terminal')
      ),
      CONSTRAINT chk_notification_jobs_attempts CHECK (attempts >= 0),
      CONSTRAINT chk_notification_jobs_sent_at CHECK (status <> 'sent' OR sent_at IS NOT NULL)
    );

    CREATE INDEX idx_notif_jobs_due
      ON notification_jobs (status, next_retry_at, locked_until);

    CREATE INDEX idx_notif_jobs_booking
      ON notification_jobs (booking_id);
  `);

  await knex.raw(`
    CREATE TABLE delivery_attempts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      notification_job_id UUID NOT NULL REFERENCES notification_jobs(id) ON DELETE CASCADE,
      attempt_number INTEGER NOT NULL,
      smtp_message_id VARCHAR(255) NULL,
      outcome VARCHAR(20) NOT NULL,
      error_summary VARCHAR(500) NULL,
      attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_delivery_attempts_job_number UNIQUE (notification_job_id, attempt_number),
      CONSTRAINT chk_delivery_attempts_number CHECK (attempt_number > 0),
      CONSTRAINT chk_delivery_attempts_outcome CHECK (
        outcome IN ('accepted', 'transient_error', 'permanent_error', 'unknown')
      )
    );
  `);

  await knex.raw(`
    CREATE TABLE notification_inbox_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      sender_service VARCHAR(50) NOT NULL,
      delivery_id UUID NOT NULL,
      payload_digest VARCHAR(128) NOT NULL,
      response_status INTEGER NULL,
      response_body JSONB NULL,
      processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_notif_inbox UNIQUE (sender_service, delivery_id)
    );
  `);
}

/**
 * @param {import("knex").Knex} knex
 */
export async function down(knex) {
  await knex.raw(`DROP TABLE IF EXISTS notification_inbox_events;`);
  await knex.raw(`DROP TABLE IF EXISTS delivery_attempts;`);
  await knex.raw(`DROP TABLE IF EXISTS notification_jobs;`);
}
