import { createPaymentExecutionSchema, paymentExecutionSchema } from "@cinema-booking-system/shared/schemas";
import { sha256Hex } from "./payload-crypto.js";
import { settleSuccessfulPayment } from "./payment-disposition.js";

/** @typedef {import("knex").Knex.Transaction} Tx */
/** @typedef {{bookingId: string, operationId: string, paymentId: string,
 * status: "pending" | "succeeded" | "failed", amountCollectedVnd: number|null}} Evidence */
/** @typedef {import("./payment-disposition.js").WriteTicketIntent} WriteTicketIntent */

/** @param {Tx} tx @param {string} bookingId */
export async function lockPaymentBooking(tx, bookingId) {
  const target = await tx("bookings").where({ id: bookingId }).first("showtime_id");
  if (!target) return null;
  await tx("showtimes").where({ id: target.showtime_id }).forUpdate().first("id");
  return tx("bookings").where({ id: bookingId }).forUpdate().first();
}

/** @param {Tx} tx @param {string|null} attemptId @param {Evidence} evidence @param {string} reason */
async function recordConflict(tx, attemptId, evidence, reason) {
  const { bookingId, operationId, paymentId, status, amountCollectedVnd } = evidence;
  const snapshot = { bookingId, operationId, paymentId, status, amountCollectedVnd };
  await tx("payment_result_conflicts").insert({
    attempt_id: attemptId,
    reason,
    evidence: snapshot,
    evidence_digest: sha256Hex(JSON.stringify([attemptId, reason, snapshot])),
  }).onConflict("evidence_digest").ignore();
  return false;
}

/** @param {Tx} tx @param {any} attempt @param {Evidence} evidence */
async function recordEvidence(tx, attempt, evidence) {
  if (attempt.booking_id !== evidence.bookingId || attempt.operation_id !== evidence.operationId ||
      (attempt.payment_id && attempt.payment_id !== evidence.paymentId)) {
    return recordConflict(tx, attempt.id, evidence, "association_mismatch");
  }

  // Two bookings can contend for a first association before the UNIQUE index sees it.
  await tx.raw("SELECT pg_advisory_xact_lock(hashtextextended(?::uuid::text, 4205))", [evidence.paymentId]);
  const other = await tx("booking_payments").where({ payment_id: evidence.paymentId })
    .whereNot({ id: attempt.id }).first("id");
  if (other) return recordConflict(tx, attempt.id, evidence, "payment_already_bound");

  if (attempt.attempt_status !== "pending") {
    const collected = attempt.collected_amount_vnd === null ? null : Number(attempt.collected_amount_vnd);
    return evidence.status === "pending" || (attempt.attempt_status === evidence.status && collected === evidence.amountCollectedVnd)
      ? true : recordConflict(tx, attempt.id, evidence, "terminal_evidence_conflict");
  }

  await tx("booking_payments").where({ id: attempt.id }).update({
    payment_id: evidence.paymentId,
    attempt_status: evidence.status,
    collected_amount_vnd: evidence.amountCollectedVnd,
    updated_at: tx.raw("clock_timestamp()"),
  });
  return true;
}

/** @param {Tx} tx @param {any} booking @param {any} attempt @param {Evidence} evidence
 * @param {string} requestId @param {WriteTicketIntent} [writeTicketIntent] */
async function reconcileEvidence(tx, booking, attempt, evidence, requestId, writeTicketIntent) {
  const accepted = await recordEvidence(tx, attempt, evidence);
  if (accepted && evidence.status === "succeeded") {
    await settleSuccessfulPayment(tx, { booking, attempt, paymentId: evidence.paymentId,
      amountVnd: evidence.amountCollectedVnd, requestId, writeTicketIntent });
  }
  return accepted;
}

/** @param {Tx} tx @param {any} booking @param {any} job @param {unknown} value @param {WriteTicketIntent} [writeTicketIntent] */
export async function applyPaymentEvidence(tx, booking, job, value, writeTicketIntent) {
  const parsed = paymentExecutionSchema.safeParse(value);
  if (!parsed.success) return false;
  const evidence = { ...parsed.data, amountCollectedVnd: parsed.data.amountCollectedVnd ?? null };
  const command = createPaymentExecutionSchema.parse(job.payload);
  const attempt = await tx("booking_payments").where({ id: job.aggregate_id, booking_id: command.bookingId,
    operation_id: command.operationId }).forUpdate().first();
  if (!attempt) return false;

  if (evidence.amountVnd !== command.amountVnd || evidence.mode !== command.mode ||
      Date.parse(evidence.expiresAt) !== Date.parse(command.expiresAt) ||
      (evidence.status === "succeeded"
        ? evidence.evidenceSource !== "simulated" || evidence.amountCollectedVnd === null
        : evidence.evidenceSource !== null || evidence.amountCollectedVnd !== null)) {
    return recordConflict(tx, attempt.id, evidence, "execution_contract_mismatch");
  }
  return reconcileEvidence(tx, booking, attempt, evidence, job.request_id, writeTicketIntent);
}

/** @param {Tx} tx @param {import("../routes/payment-events.js").AttemptResult} event
 * @param {string} requestId @param {WriteTicketIntent} [writeTicketIntent] @returns {Promise<void | 409>} */
export async function reconcilePaymentEvent(tx, event, requestId, writeTicketIntent) {
  const evidence = { ...event, status: event.outcome, amountCollectedVnd: event.amountCollectedVnd ?? null };
  const target = await tx("booking_payments").where({ operation_id: event.operationId }).first("id", "booking_id");
  if (!target) {
    await recordConflict(tx, null, evidence, "unknown_operation");
    return 409;
  }

  const booking = await lockPaymentBooking(tx, target.booking_id);
  const attempt = await tx("booking_payments").where({ id: target.id }).forUpdate().first();
  if (!(await reconcileEvidence(tx, booking, attempt, evidence, requestId, writeTicketIntent))) return 409;
}
