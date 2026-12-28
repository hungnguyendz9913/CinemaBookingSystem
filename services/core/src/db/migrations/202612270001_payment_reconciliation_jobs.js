import { ATTEMPT_LOOKUP_EVENT, REVERSAL_LOOKUP_EVENT } from "../../services/payment-reconciliation-jobs.js";

/** @param {import('knex').Knex} knex */
export async function up(knex) {
  await knex.raw(`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_core_payment_lookup_job
      ON core_outbox_events (event_type, aggregate_id)
      WHERE target_service = 'payment'
        AND event_type IN ('${ATTEMPT_LOOKUP_EVENT}', '${REVERSAL_LOOKUP_EVENT}');

    INSERT INTO core_outbox_events (operation_id, target_service, event_type, aggregate_id, payload, request_id)
    SELECT gen_random_uuid(), 'payment', '${ATTEMPT_LOOKUP_EVENT}', p.id,
      jsonb_build_object('originalOperationId', command.operation_id), command.request_id
    FROM booking_payments p
    JOIN bookings b ON b.id = p.booking_id
    JOIN core_outbox_events command ON command.operation_id = p.operation_id
    WHERE p.execution_mode = 'simulated' AND command.target_service = 'payment'
      AND command.event_type = 'payment_attempt.requested'
      AND (p.attempt_status = 'pending' OR (p.attempt_status = 'succeeded'
        AND p.compensation_status = 'none' AND p.payment_id IS DISTINCT FROM b.confirming_payment_id))
    ON CONFLICT DO NOTHING;

    INSERT INTO core_outbox_events (operation_id, target_service, event_type, aggregate_id, payload, request_id)
    SELECT gen_random_uuid(), 'payment', '${REVERSAL_LOOKUP_EVENT}', p.id,
      jsonb_build_object('originalOperationId', command.operation_id), command.request_id
    FROM booking_payments p
    JOIN core_outbox_events command ON command.aggregate_id = p.id
    WHERE p.execution_mode = 'simulated' AND p.compensation_status = 'required'
      AND command.target_service = 'payment' AND command.event_type = 'payment_compensation.required'
      AND command.payload ->> 'kind' = 'reversal'
    ON CONFLICT DO NOTHING;
  `);
}

/** @param {import('knex').Knex} knex */
export async function down(knex) {
  // Keep reconciliation history available when the worker is rolled back.
  await knex.raw("DROP INDEX IF EXISTS uq_core_payment_lookup_job");
}
