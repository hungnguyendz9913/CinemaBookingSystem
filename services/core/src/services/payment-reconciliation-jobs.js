import { randomUUID } from "node:crypto";

export const ATTEMPT_LOOKUP_EVENT = "payment_attempt.reconciliation_required";
export const REVERSAL_LOOKUP_EVENT = "payment_reversal.reconciliation_required";

/** @param {import('knex').Knex.Transaction} tx @param {{eventType: string, attemptId: string, operationId: string, requestId: string}} job */
export function enqueuePaymentLookup(tx, { eventType, attemptId, operationId, requestId }) {
  return tx("core_outbox_events").insert({
    operation_id: randomUUID(),
    target_service: "payment",
    event_type: eventType,
    aggregate_id: attemptId,
    payload: { originalOperationId: operationId },
    request_id: requestId,
  });
}
