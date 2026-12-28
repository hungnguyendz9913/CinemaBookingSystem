import { randomUUID } from "node:crypto";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";
import { releaseExpiredReservations, showtimeSummaries } from "../repositories/showtime-repository.js";
import { reviewEligibility, selectedSeats } from "./checkout-eligibility.js";
import { enqueuePaymentLookup, REVERSAL_LOOKUP_EVENT } from "./payment-reconciliation-jobs.js";

/** @typedef {import("knex").Knex.Transaction} Tx */
/** @typedef {(tx: Tx, input: { booking: { id: string, showtime_id: string, booking_code?: string, contact_email?: string | null, user_id?: string | null }, selectionIds: string[], requestId: string }) => Promise<void>} WriteTicketIntent */

export class PaymentConfirmationUnavailable extends AppError {
  constructor() {
    super({ statusCode: 503, code: ERROR_CODES.INTERNAL_ERROR, message: "Payment confirmation is temporarily unavailable" });
  }
}

/** @param {Tx} tx @param {any} attempt @param {string} paymentId @param {number} amountVnd @param {string} reason @param {string} requestId */
async function requireReversal(tx, attempt, paymentId, amountVnd, reason, requestId) {
  const operationId = randomUUID();
  await tx("booking_payments").where({ id: attempt.id }).update({
    compensation_status: "required", compensation_reason: reason, updated_at: tx.raw("clock_timestamp()"),
  });
  await tx("core_outbox_events").insert({
    operation_id: operationId, target_service: "payment", event_type: "payment_compensation.required",
    aggregate_id: attempt.id, request_id: requestId,
    payload: { operationId, paymentId, bookingId: attempt.booking_id, kind: "reversal", reason, amountVnd },
  });
  await enqueuePaymentLookup(tx, { eventType: REVERSAL_LOOKUP_EVENT, attemptId: attempt.id, operationId, requestId });
}

/** @param {Tx} tx @param {any} booking @param {any} hold @param {string[]} seatIds */
async function expireBooking(tx, booking, hold, seatIds) {
  const released = await releaseExpiredReservations(tx, [booking.id], hold ? [hold.id] : [], seatIds);
  if (released.length) await tx("showtimes").where({ id: booking.showtime_id }).increment("seat_version");
}

/**
 * Called while holding the showtime and booking locks for this attempt.
 * @param {Tx} tx
 * @param {{booking: any, attempt: any, paymentId: string, amountVnd: number, requestId: string, writeTicketIntent?: WriteTicketIntent}} input
 */
export async function settleSuccessfulPayment(tx, { booking, attempt, paymentId, amountVnd, requestId, writeTicketIntent }) {
  if (booking.confirming_payment_id === paymentId || attempt.compensation_status !== "none") return;
  if (booking.confirming_payment_id || booking.status !== "pending") {
    await requireReversal(tx, attempt, paymentId, amountVnd,
      booking.confirming_payment_id ? "duplicate_payment" : "late_payment", requestId);
    return;
  }

  const command = await tx("core_outbox_events").where({ operation_id: attempt.operation_id }).first("payload");
  if (!command?.payload?.expiresAt) throw new PaymentConfirmationUnavailable();
  const showtime = await showtimeSummaries(tx).where("s.id", booking.showtime_id)
    .first("m.is_active as movie_active", "r.is_active as room_active", "c.is_active as cinema_active");
  const hold = await tx("seat_reservations").where({ booking_id: booking.id, status: "active" }).forUpdate().first();
  const seatIds = hold ? await tx("showtime_seats").where({
    showtime_id: booking.showtime_id, active_reservation_id: hold.id, status: "held",
  }).orderBy("id").forUpdate().pluck("id") : [];
  const selection = hold ? await selectedSeats(tx, booking.id, hold, true) : null;
  const { rows: [{ now }] } = await tx.raw("SELECT clock_timestamp() AS now");
  const ownsSelection = selection?.held && seatIds.length === selection.seats.reduce((count, unit) => count + unit.seatLabels.length, 0);
  const { bookable, eligible } = reviewEligibility({ showtime, hold, held: ownsSelection, status: booking.status, now });
  const cutoff = !bookable || !hold || now >= hold.expires_at || now >= new Date(command.payload.expiresAt);
  if (cutoff) {
    await expireBooking(tx, booking, hold, seatIds);
    await requireReversal(tx, attempt, paymentId, amountVnd, "late_payment", requestId);
    return;
  }
  const amountMatches = amountVnd === Number(booking.total_amount_vnd) && amountVnd === Number(attempt.amount_vnd);
  if (!amountMatches || !eligible || !booking.is_locked) {
    await requireReversal(tx, attempt, paymentId, amountVnd, amountMatches ? "late_payment" : "amount_mismatch", requestId);
    return;
  }

  if (!writeTicketIntent) throw new PaymentConfirmationUnavailable();
  const [confirmed] = await tx("bookings").where({ id: booking.id }).update({
    status: "confirmed", confirming_payment_id: paymentId, confirmed_at: now, updated_at: now,
    booking_version: randomUUID(),
  }).returning("*");
  await tx("seat_reservations").where({ id: hold.id }).update({ status: "consumed", closed_at: now });
  await tx("showtime_seats").whereIn("id", seatIds).update({
    status: "booked", confirmed_booking_id: booking.id, active_reservation_id: null, updated_at: now,
  });
  try {
    await writeTicketIntent(tx, { booking: confirmed, selectionIds: selection.selectionIds, requestId });
  } catch {
    throw new PaymentConfirmationUnavailable();
  }
  // The existing PostgreSQL trigger notifies the seat feed after commit.
  await tx("showtimes").where({ id: booking.showtime_id }).increment("seat_version");
}
