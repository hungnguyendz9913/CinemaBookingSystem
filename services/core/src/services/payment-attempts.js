import { randomUUID } from "node:crypto";
import {
  createPaymentExecutionSchema,
} from "@cinema-booking-system/shared/schemas";
import { AppError } from "../errors/app-error.js";
import { notFoundError, unauthorizedError } from "../errors/auth-errors.js";
import { showtimeSummaries } from "../repositories/showtime-repository.js";
import { reviewEligibility, selectedSeats } from "./checkout-eligibility.js";
import { applyPaymentEvidence, lockPaymentBooking } from "./payment-reconciliation.js";
import { ATTEMPT_LOOKUP_EVENT, enqueuePaymentLookup } from "./payment-reconciliation-jobs.js";
import { PaymentConfirmationUnavailable } from "./payment-disposition.js";

/** @typedef {import("knex").Knex} Db */
/** @typedef {{ userId?: string, guestHash?: string }} Actor */

export const PAYMENT_INITIATION_EVENT = "payment_attempt.requested";

/** @param {string} code */
function conflict(code) {
  return new AppError({
    code,
    statusCode: 409,
    message: "Payment cannot proceed. Review the current booking.",
  });
}

/** @param {Db} db @param {string} id @param {Actor} actor */
async function authorizedBooking(db, id, actor, lock = false) {
  const owner = actor.userId
    ? { user_id: actor.userId }
    : { user_id: null, checkout_token_hash: actor.guestHash };
  const query = db("bookings").where({ id, ...owner });
  const booking = await (lock ? query.forUpdate() : query).first();
  if (!booking) throw notFoundError();
  if (actor.guestHash) {
    const grant = await db("guest_checkout_grants")
      .where({ token_hash: actor.guestHash, booking_id: id })
      .first("booking_id", db.raw("expires_at > clock_timestamp() AS live"));
    if (!grant) throw notFoundError();
    if (!grant.live)
      throw unauthorizedError("Guest checkout grant has expired");
  }
  return booking;
}

/** @param {Db} db @param {any} booking */
export async function paymentEligibility(db, booking, lock = false) {
  const showtime = await showtimeSummaries(db)
    .where("s.id", booking.showtime_id)
    .select(
      "m.is_active as movie_active",
      "r.is_active as room_active",
      "c.is_active as cinema_active",
    )
    .first();
  const holdQuery = db("seat_reservations").where({
    booking_id: booking.id,
    status: "active",
  });
  const hold = await (lock ? holdQuery.forUpdate() : holdQuery).first();
  const { held } = hold
    ? await selectedSeats(db, booking.id, hold, lock)
    : { held: false };
  const {
    rows: [clock],
  } = await db.raw("SELECT clock_timestamp() AS now");
  const { latest, unresolved } = await latestPaymentAttempt(db, booking.id);
  const state = reviewEligibility({
    showtime,
    hold,
    held,
    now: clock.now,
    status: booking.status,
  });
  return {
    latest,
    bookable: state.bookable,
    held: state.eligible,
    eligible: Boolean(booking.is_locked && state.eligible),
    unresolved,
    expiresAt:
      hold && showtime
        ? new Date(
            Math.min(+hold.expires_at, +showtime.scheduled_start),
          ).toISOString()
        : null,
  };
}

/** @param {Db} db @param {string} bookingId */
export async function latestPaymentAttempt(db, bookingId) {
  const latest = await db("booking_payments")
    .where({ booking_id: bookingId })
    .orderBy([
      { column: "created_at", order: "desc" },
      { column: "id", order: "desc" },
    ])
    .first();
  const conflict = latest && await db("payment_result_conflicts as c")
    .join("booking_payments as p", "p.id", "c.attempt_id").where("p.booking_id", bookingId)
    .whereNull("c.resolved_at").first("c.id");
  const unresolved = Boolean(conflict || (latest && (latest.attempt_status === "pending" ||
    (latest.attempt_status === "succeeded" && latest.compensation_status === "none"))));
  return { latest, unresolved };
}

/** @param {any} row @param {any} booking */
export function paymentAttemptSummary(row, booking) {
  const confirmation =
    row.attempt_status === "failed"
      ? "not_applicable"
      : row.attempt_status === "succeeded" &&
          row.payment_id === booking.confirming_payment_id &&
          row.payment_id
        ? "accepted"
        : row.compensation_status !== "none"
          ? "unusable"
          : "pending";
  return {
    id: row.id,
    mode: row.execution_mode === "gateway" ? "vnpay_sandbox" : "simulated",
    status: row.attempt_status,
    amountVnd: Number(row.amount_vnd),
    amountCollectedVnd:
      row.collected_amount_vnd === null
        ? null
        : Number(row.collected_amount_vnd),
    confirmation,
    compensation: row.compensation_status,
  };
}

/** @param {Db} db @param {string} bookingId */
export async function bookingCompensations(db, bookingId) {
  const rows = await db("booking_payments").where({ booking_id: bookingId })
    .whereIn("compensation_status", ["required", "completed"])
    .orderBy(["created_at", "id"]);
  return rows.map((row) => ({
    attemptId: row.id,
    kind: row.compensation_reason === "user_cancellation" ? "refund" : "reversal",
    amountVnd: Number(row.collected_amount_vnd),
    status: row.compensation_status,
    completedAt: row.compensation_completed_at?.toISOString() ?? null,
  }));
}

/**
 * @param {Db} db
 * @param {{id: string, actor: Actor, principal: string, key: string, mode: string, requestId: string}} request
 */
export function createPaymentAttempt(
  db,
  { id, actor, principal, key, mode, requestId },
) {
  return db.transaction(async (tx) => {
    const target = await authorizedBooking(tx, id, actor);
    await tx("showtimes")
      .where({ id: target.showtime_id })
      .forUpdate()
      .first("id");
    const booking = await authorizedBooking(tx, id, actor, true);
    const scope = { booking_id: id, principal, key };
    const replay = await tx("booking_payment_replays")
      .where(scope)
      .first("mode", "response");
    if (replay) {
      if (replay.mode !== mode) throw conflict("IDEMPOTENCY_CONFLICT");
      return replay.response;
    }
    if (booking.status === "expired") throw conflict("HOLD_EXPIRED");
    if (!booking.is_locked || booking.status !== "pending")
      throw conflict("CONFLICT");
    const state = await paymentEligibility(tx, booking, true);
    if (!state.bookable) throw conflict("SHOWTIME_CLOSED");
    if (!state.held) throw conflict("HOLD_EXPIRED");
    if (state.unresolved) throw conflict("PAYMENT_IN_PROGRESS");
    if (mode !== "simulated") throw conflict("PAYMENT_MODE_UNAVAILABLE");
    if (!state.expiresAt) throw conflict("HOLD_EXPIRED");

    const command = createPaymentExecutionSchema.parse({
      operationId: randomUUID(),
      bookingId: id,
      amountVnd: Number(booking.total_amount_vnd),
      mode,
      expiresAt: state.expiresAt,
    });
    const [row] = await tx("booking_payments")
      .insert({
        booking_id: id,
        operation_id: command.operationId,
        amount_vnd: command.amountVnd,
        execution_mode: mode,
        // The booking lock serializes inserts, including when the DB clock moves backwards.
        created_at: tx.raw(
          `
          greatest(clock_timestamp(), (
            select max(created_at) + interval '1 microsecond'
            from booking_payments where booking_id = ?
          ))
        `,
          [id],
        ),
      })
      .returning("*");
    const response = {
      ...paymentAttemptSummary(row, booking),
      bookingId: id,
      expiresAt: command.expiresAt,
      redirectUrl: null,
      canStartNewAttempt: false,
    };
    await tx("core_outbox_events").insert({
      operation_id: command.operationId,
      target_service: "payment",
      event_type: PAYMENT_INITIATION_EVENT,
      aggregate_id: row.id,
      payload: command,
      request_id: requestId,
    });
    await enqueuePaymentLookup(tx, { eventType: ATTEMPT_LOOKUP_EVENT, attemptId: row.id,
      operationId: command.operationId, requestId });
    await tx("booking_payment_replays").insert({
      ...scope,
      mode,
      attempt_id: row.id,
      response,
    });
    return response;
  });
}

/** @param {Db} db @param {{ id: string, actor: Actor, attemptId: string, requestId: string,
 * client?: import("./payment-client.js").PaymentClient, writeTicketIntent?: import("./payment-disposition.js").WriteTicketIntent }} input */
export async function readPaymentAttempt(
  db,
  { id, actor, attemptId, requestId, client, writeTicketIntent },
) {
  let booking = await authorizedBooking(db, id, actor);
  const query = db("booking_payments as p")
    .join("core_outbox_events as o", "o.operation_id", "p.operation_id")
    .where({ "p.id": attemptId, "p.booking_id": id })
    .select("p.*", "o.payload", "o.aggregate_id");
  let row = await query.clone().first();
  if (!row) throw notFoundError();
  if (client && (row.attempt_status === "pending" || (row.attempt_status === "succeeded" &&
      row.compensation_status === "none" && row.payment_id !== booking.confirming_payment_id))) {
    const result = await client.lookup(row.operation_id, requestId);
    if (result.kind === "found") {
      try {
        await db.transaction(async (tx) => {
          const locked = await lockPaymentBooking(tx, id);
          await authorizedBooking(tx, id, actor);
          await applyPaymentEvidence(tx, locked, { ...row, request_id: requestId }, result.value, writeTicketIntent);
        });
      } catch (error) {
        if (!(error instanceof PaymentConfirmationUnavailable)) throw error;
      }
      booking = await authorizedBooking(db, id, actor);
      row = await query.clone().first();
    }
  }
  const state = await paymentEligibility(db, booking);
  return {
    ...paymentAttemptSummary(row, booking),
    bookingId: id,
    expiresAt: row.payload.expiresAt,
    redirectUrl: null,
    canStartNewAttempt: state.eligible && !state.unresolved,
  };
}
