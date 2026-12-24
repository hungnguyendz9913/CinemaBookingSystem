import { createHash, randomUUID } from "node:crypto";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import {
  paymentExecutionSchema,
  simulatedPaymentResultEventSchema,
} from "@cinema-booking-system/shared/schemas";
import { AppError } from "../errors/app-error.js";

/** @typedef {import('zod').output<typeof import('@cinema-booking-system/shared/schemas').createPaymentExecutionSchema>} Command */

/** @param {import('knex').Knex} db @param {(() => Date) | undefined} clock */
export async function paymentNow(db, clock) {
  if (clock) return clock();
  const {
    rows: [row],
  } = await db.raw("SELECT clock_timestamp() AS now");
  return /** @type {Date} */ (row.now);
}

/** @param {import('knex').Knex} db @param {string} sender @param {string} operationId */
export async function readExecution(db, sender, operationId) {
  const intake = db("payment_inbox_events")
    .select("id")
    .where({ sender_service: sender, operation_id: operationId });
  const row = await db("payments")
    .where({ operation_id: operationId })
    .whereExists(intake)
    .first();
  if (!row) {
    throw new AppError({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: "Payment execution not found",
    });
  }
  return paymentExecutionSchema.parse({
    paymentId: row.id,
    operationId: row.operation_id,
    bookingId: row.booking_id,
    expiresAt: row.expires_at.toISOString(),
    mode: row.execution_mode,
    status: row.attempt_status,
    amountVnd: Number(row.amount_vnd),
    amountCollectedVnd:
      row.collected_amount_vnd === null
        ? null
        : Number(row.collected_amount_vnd),
    evidenceSource: row.success_source,
    redirectUrl: null,
  });
}

/**
 * @param {import('knex').Knex} db @param {string} sender @param {string} requestId
 * @param {Command} command @param {(() => Date) | undefined} clock
 */
export async function createExecution(db, sender, requestId, command, clock) {
  const operationId = command.operationId.toLowerCase();
  const bookingId = command.bookingId.toLowerCase();
  const expiresAt = new Date(command.expiresAt);
  const payloadDigest = createHash("sha256")
    .update(
      JSON.stringify([
        operationId,
        bookingId,
        command.amountVnd,
        command.mode,
        expiresAt.toISOString(),
      ]),
    )
    .digest("hex");
  const scope = { sender_service: sender, operation_id: operationId };

  return db.transaction(async (trx) => {
    const [intake] = await trx("payment_inbox_events")
      .insert({ ...scope, payload_digest: payloadDigest })
      .onConflict(["sender_service", "operation_id"])
      .ignore()
      .returning("id");
    if (!intake) {
      const previous = await trx("payment_inbox_events")
        .where(scope)
        .first("payload_digest");
      if (previous.payload_digest !== payloadDigest) {
        throw new AppError({
          statusCode: 409,
          code: ERROR_CODES.CONFLICT,
          message: "Payment operation has different input",
        });
      }
      return readExecution(trx, sender, operationId);
    }
    if (expiresAt <= (await paymentNow(trx, clock))) {
      throw new AppError({
        statusCode: 422,
        code: ERROR_CODES.VALIDATION_ERROR,
        message: "Payment attempt has expired",
      });
    }
    await trx("payments").insert({
      operation_id: operationId,
      booking_id: bookingId,
      request_id: requestId,
      amount_vnd: command.amountVnd,
      execution_mode: command.mode,
      expires_at: expiresAt,
    });
    return readExecution(trx, sender, operationId);
  });
}

/**
 * Process one local simulation and record its event in the same transaction.
 * @param {import('knex').Knex} db
 * @param {{simulate?: () => 'succeeded' | 'failed', clock?: () => Date}} [options]
 */
export function processPendingExecution(
  db,
  { simulate = () => "succeeded", clock } = {},
) {
  return db.transaction(async (trx) => {
    const payment = await trx("payments")
      .where({ attempt_status: "pending" })
      .orderBy(["created_at", "id"])
      .forUpdate()
      .skipLocked()
      .first();
    if (!payment) return false;

    const now = await paymentNow(trx, clock);
    const outcome = now >= payment.expires_at ? "failed" : simulate();
    const amount = outcome === "succeeded" ? Number(payment.amount_vnd) : null;
    const event = simulatedPaymentResultEventSchema.parse({
      type: "payment_attempt_result",
      eventId: randomUUID(),
      occurredAt: now.toISOString(),
      paymentId: payment.id,
      operationId: payment.operation_id,
      bookingId: payment.booking_id,
      outcome,
      amountCollectedVnd: amount,
      evidenceSource: "simulated",
    });
    await trx("payments")
      .where({ id: payment.id })
      .update({
        attempt_status: outcome,
        collected_amount_vnd: amount,
        success_source: outcome === "succeeded" ? "simulated" : null,
        updated_at: now,
      });
    await trx("payment_outbox_events").insert({
      event_id: event.eventId,
      payment_id: payment.id,
      event_type: event.type,
      payload: event,
      wire_body: Buffer.from(JSON.stringify(event), "utf8"),
      request_id: payment.request_id,
    });
    return true;
  });
}
