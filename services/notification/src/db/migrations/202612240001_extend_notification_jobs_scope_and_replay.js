/**
 * Extend notification_jobs with caller scope (S2S-07) and DEC-10 replay retention metadata
 * (doc/database-design.md §4.2, system-architecture.md §5.4).
 * @param {import("knex").Knex} knex
 */
export async function up(knex) {
  await knex.raw(`
    ALTER TABLE notification_jobs
      ADD COLUMN sender_service VARCHAR(50) NOT NULL DEFAULT 'core-service',
      ADD COLUMN replay_expires_at TIMESTAMPTZ NULL,
      ADD COLUMN manual_retry_used_at TIMESTAMPTZ NULL;

    UPDATE notification_jobs AS j
    SET sender_service = i.sender_service
    FROM notification_inbox_events AS i
    WHERE i.delivery_id = j.delivery_id;

    CREATE INDEX idx_notif_jobs_sender_delivery
      ON notification_jobs (sender_service, delivery_id);

    CREATE INDEX idx_notif_jobs_replay_cleanup
      ON notification_jobs (replay_expires_at)
      WHERE payload_ciphertext IS NOT NULL AND replay_expires_at IS NOT NULL;
  `);
}

/**
 * @param {import("knex").Knex} knex
 */
export async function down(knex) {
  await knex.raw(`
    DROP INDEX IF EXISTS idx_notif_jobs_replay_cleanup;
    DROP INDEX IF EXISTS idx_notif_jobs_sender_delivery;
    ALTER TABLE notification_jobs
      DROP COLUMN IF EXISTS manual_retry_used_at,
      DROP COLUMN IF EXISTS replay_expires_at,
      DROP COLUMN IF EXISTS sender_service;
  `);
}
