import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createCompensationSchema } from "@cinema-booking-system/shared/schemas";
import { AppError } from "../errors/app-error.js";
import { notFoundError } from "../errors/auth-errors.js";
import { requireBookingOtpGrant } from "./booking-otp.js";
import { sha256Hex } from "./payload-crypto.js";
import { lockPaymentBooking } from "./payment-reconciliation.js";

export const cancelBookingInput = z.strictObject({ confirm: z.literal(true) });

/** @typedef {import('knex').Knex.Transaction} Tx */
/** @typedef {{source: 'customer_owner', userId: string} | {source: 'booking_code', userId: null} | {source: 'admin', userId: string, reason: string}} CancellationAudit */
/** @typedef {{id: string, showtime_id: string, status: string, confirming_payment_id: string | null, refund_status: string, total_amount_vnd: string | number}} BookingForCancellation */

function cancellationConflict() {
  return new AppError({ statusCode: 409, code: "CONFLICT", message: "Booking cannot be cancelled" });
}

/** Used inside the cancellation transaction after locking the showtime and booking and authorizing the actor.
 * @param {Tx} tx
 * @param {{ booking: BookingForCancellation, audit: CancellationAudit, requestId: string, recheckAuthority?: () => Promise<void> }} input */
export async function cancelLockedBooking(tx, { booking, audit, requestId, recheckAuthority }) {
  if (booking.status !== "confirmed" || !booking.confirming_payment_id || booking.refund_status !== "none") {
    throw cancellationConflict();
  }
  const payment = await tx("booking_payments").where({
    booking_id: booking.id, payment_id: booking.confirming_payment_id,
  }).forUpdate().first();
  const amountVnd = Number(payment?.collected_amount_vnd);
  if (!payment || payment.attempt_status !== "succeeded" || payment.compensation_status !== "none" ||
      payment.collected_amount_vnd === null || !Number.isSafeInteger(amountVnd) || amountVnd < 0 ||
      amountVnd !== Number(booking.total_amount_vnd) || amountVnd !== Number(payment.amount_vnd)) {
    throw cancellationConflict();
  }

  const seats = await tx("showtime_seats").where({
    showtime_id: booking.showtime_id, confirmed_booking_id: booking.id, status: "booked",
  }).orderBy("id").forUpdate().pluck("id");
  const tickets = await tx("tickets").where({ booking_id: booking.id }).orderBy("id").forUpdate().select("id", "status");
  if (recheckAuthority) await recheckAuthority();
  const showtime = await tx("showtimes").where({ id: booking.showtime_id }).first(
    "status", tx.raw("clock_timestamp() as now"), tx.raw("clock_timestamp() < scheduled_start as before_start"),
  );
  if (showtime.status !== "on_sale" || !showtime.before_start) {
    throw new AppError({ statusCode: 409, code: "SHOWTIME_CLOSED", message: "Showtime is closed for cancellation" });
  }
  if (tickets.some((ticket) => ticket.status === "checked_in")) throw cancellationConflict();

  const now = showtime.now;
  const command = createCompensationSchema.parse({
    operationId: randomUUID(), paymentId: payment.payment_id, bookingId: booking.id,
    kind: "refund", reason: "user_cancellation", amountVnd,
  });
  await tx("bookings").where({ id: booking.id }).update({
    status: "cancelled", cancelled_at: now, updated_at: now, booking_version: randomUUID(),
    refund_status: "required", cancellation_source: audit.source,
    cancelled_by_user_id: audit.userId, cancellation_reason: audit.source === "admin" ? audit.reason : null,
  });
  await tx("tickets").where({ booking_id: booking.id, status: "valid" }).update({ status: "cancelled", cancelled_at: now });
  if (seats.length) {
    await tx("showtime_seats").whereIn("id", seats).update({ status: "available", confirmed_booking_id: null, updated_at: now });
    await tx("showtimes").where({ id: booking.showtime_id }).increment("seat_version");
  }
  await tx("booking_payments").where({ id: payment.id }).update({
    compensation_status: "required", compensation_reason: command.reason, updated_at: now,
  });
  await tx("core_outbox_events").insert({
    operation_id: command.operationId, target_service: "payment", event_type: "payment_compensation.required",
    aggregate_id: payment.id, request_id: requestId, payload: command,
  });
  return { bookingId: booking.id, status: "cancelled", cancelledAt: now, refundStatus: "required" };
}

/** @param {import('knex').Knex} db
 * @param {{bookingId: string, actor: {userId?: string, otpGrant?: string}, key: string, body: unknown, requestId: string}} input */
export function cancelBooking(db, { bookingId, actor, key, body, requestId }) {
  return db.transaction(async (tx) => {
    const booking = await lockPaymentBooking(tx, bookingId);
    if (!booking) throw notFoundError();
    const verifyOtp = actor.otpGrant ? () => requireBookingOtpGrant(tx, bookingId, actor.otpGrant) : null;
    if (actor.userId) {
      if (booking.user_id !== actor.userId) throw notFoundError();
    } else {
      if (!verifyOtp) throw notFoundError();
      await verifyOtp();
    }
    const identity = {
      booking_id: bookingId,
      principal: actor.userId ? `customer:${actor.userId}` : "booking_code",
      key,
    };
    const binding = await tx("booking_cancellation_replays").where(identity).first("request_digest");
    const intent = cancelBookingInput.safeParse(body);
    const digest = intent.success ? sha256Hex(JSON.stringify(intent.data)) : null;
    if (binding && binding.request_digest !== digest) {
      throw new AppError({ statusCode: 409, code: "IDEMPOTENCY_CONFLICT", message: "Cancellation key was used with a different request" });
    }
    if (digest === null) throw intent.error;
    if (!binding) await tx("booking_cancellation_replays").insert({ ...identity, request_digest: digest });

    if (booking.status === "cancelled") {
      if (verifyOtp) await verifyOtp();
      if (!booking.cancelled_at || !["required", "completed"].includes(booking.refund_status)) throw cancellationConflict();
      return { bookingId, status: "cancelled", cancelledAt: booking.cancelled_at, refundStatus: booking.refund_status };
    }
    return cancelLockedBooking(tx, {
      booking, requestId, recheckAuthority: verifyOtp,
      audit: actor.userId ? { source: "customer_owner", userId: actor.userId } : { source: "booking_code", userId: null },
    });
  });
}
