import { createPaymentExecutionSchema } from "@cinema-booking-system/shared/schemas";
import {
  paymentEligibility,
  PAYMENT_INITIATION_EVENT,
} from "../services/payment-attempts.js";
import { applyPaymentEvidence, lockPaymentBooking } from "../services/payment-reconciliation.js";
import { PaymentConfirmationUnavailable } from "../services/payment-disposition.js";
import { CORE_OUTBOX_RETRY_DELAYS_SECONDS } from "./outbox-worker.js";

const MAX_ATTEMPTS = CORE_OUTBOX_RETRY_DELAYS_SECONDS.length + 1;

/** @param {{ db: import("knex").Knex, logger: import("pino").Logger, client: import("../services/payment-client.js").PaymentClient,
 * writeTicketIntent?: import("../services/payment-disposition.js").WriteTicketIntent }} deps */
export function createPaymentWorker({ db, logger, client, writeTicketIntent }) {
  /** @param {import("knex").Knex} tx @param {any} job */
  const claimed = (tx, job) =>
    tx("core_outbox_events")
      .where({
        id: job.id,
        status: "processing",
        locked_until: job.locked_until,
      })
      .whereRaw("locked_until > clock_timestamp()");

  async function claim() {
    return db.transaction(async (tx) => {
      const job = await tx("core_outbox_events")
        .where({
          target_service: "payment",
          event_type: PAYMENT_INITIATION_EVENT,
        })
        .where((due) =>
          due
            .where((pending) =>
              pending
                .where("status", "pending")
                .whereRaw("next_retry_at <= clock_timestamp()"),
            )
            .orWhere((expired) =>
              expired
                .where("status", "processing")
                .whereRaw("locked_until <= clock_timestamp()"),
            ),
        )
        .orderBy([
          { column: "next_retry_at" },
          { column: "created_at" },
          { column: "id" },
        ])
        .forUpdate()
        .skipLocked()
        .first();
      if (!job) return null;
      const [row] = await tx("core_outbox_events")
        .where({ id: job.id })
        .update({
          status: "processing",
          locked_until: tx.raw(
            "date_trunc('milliseconds', clock_timestamp()) + interval '60 second'",
          ),
          updated_at: tx.raw("clock_timestamp()"),
        })
        .returning("*");
      return row;
    });
  }

  /** @param {any} job @param {string} code @param {number} attempts @param {number} [retryAfter] */
  async function retry(job, code, attempts, retryAfter = 0) {
    const index = Math.max(
      0,
      Math.min(attempts - 1, CORE_OUTBOX_RETRY_DELAYS_SECONDS.length - 1),
    );
    const delay = Math.max(CORE_OUTBOX_RETRY_DELAYS_SECONDS[index], retryAfter);
    const {
      rows: [state],
    } = await db.raw(
      "SELECT clock_timestamp() + make_interval(secs => ?) < ?::timestamptz AS eligible",
      [Math.min(delay, 86400), job.payload.expiresAt],
    );
    const allowed = attempts < MAX_ATTEMPTS && delay <= 86400 && state.eligible;
    await claimed(db, job).update({
      status: allowed ? "pending" : "failed_terminal",
      last_error: code,
      locked_until: null,
      updated_at: db.raw("clock_timestamp()"),
      ...(allowed
        ? {
            next_retry_at: db.raw(
              "clock_timestamp() + make_interval(secs => ?)",
              [delay],
            ),
          }
        : {}),
    });
  }

  /** @param {any} job @param {unknown} value */
  async function acknowledge(job, value) {
    try {
      return await db.transaction(async (tx) => {
        const booking = await lockPaymentBooking(tx, job.payload.bookingId);
        if (!(await claimed(tx, job).forUpdate().first("id"))) return true;
        if (!(await applyPaymentEvidence(tx, booking, job, value, writeTicketIntent))) return false;
        const updated = await claimed(tx, job).update({
          status: "delivered",
          locked_until: null,
          last_error: null,
          updated_at: tx.raw("clock_timestamp()"),
        });
        if (!updated)
          throw new Error("Payment delivery lease expired during update");
        return true;
      });
    } catch (error) {
      if (error instanceof PaymentConfirmationUnavailable) return false;
      throw error;
    }
  }

  /** @param {any} job */
  async function reserveSubmission(job) {
    return db.transaction(async (tx) => {
      const target = await tx("bookings")
        .where({ id: job.payload.bookingId })
        .first("showtime_id");
      if (!target) return false;
      await tx("showtimes")
        .where({ id: target.showtime_id })
        .forUpdate()
        .first("id");
      const booking = await tx("bookings")
        .where({ id: job.payload.bookingId })
        .forUpdate()
        .first();
      const state = await paymentEligibility(tx, booking, true);
      if (
        !state.eligible ||
        state.latest?.id !== job.aggregate_id ||
        state.latest.attempt_status !== "pending"
      )
        return false;
      return Boolean(
        await claimed(tx, job)
          .where("attempts", "<", MAX_ATTEMPTS)
          .whereRaw("clock_timestamp() < ?::timestamptz", [
            job.payload.expiresAt,
          ])
          .increment("attempts", 1),
      );
    });
  }

  async function processNext() {
    const job = await claim();
    if (!job) return false;
    const command = createPaymentExecutionSchema.parse(job.payload);
    if (job.attempts > 0) {
      const lookup = await client.lookup(command.operationId, job.request_id);
      if (lookup.kind === "found") {
        if (!(await acknowledge(job, lookup.value)))
          await retry(job, "execution_mismatch", job.attempts);
        return true;
      }
      if (lookup.kind === "retry") {
        await retry(job, lookup.code, job.attempts, lookup.retryAfter);
        return true;
      }
      if (lookup.kind === "terminal") {
        await claimed(db, job).update({
          status: "failed_terminal",
          locked_until: null,
          last_error: lookup.code,
        });
        return true;
      }
    }
    if (!(await reserveSubmission(job))) {
      await claimed(db, job).update({
        status: "failed_terminal",
        locked_until: null,
        last_error: "initiation_no_longer_eligible",
      });
      return true;
    }
    const response = await client.submit(command, job.request_id);
    if (response.kind === "found" && (await acknowledge(job, response.value)))
      return true;
    if (response.kind === "terminal") {
      await claimed(db, job).update({
        status: "failed_terminal",
        locked_until: null,
        last_error: response.code,
      });
      return true;
    }
    await retry(
      job,
      response.kind === "retry" ? response.code : "execution_unresolved",
      job.attempts + 1,
      response.kind === "retry" ? response.retryAfter : undefined,
    );
    return true;
  }

  /** @type {ReturnType<typeof setInterval> | undefined} */
  let interval;
  /** @type {Promise<unknown> | undefined} */
  let running;
  function start() {
    if (interval) return;
    interval = setInterval(() => {
      if (running) return;
      running = processNext()
        .catch(() => logger.error("Core Payment worker tick failed"))
        .finally(() => {
          running = undefined;
        });
    }, 1000);
    interval.unref();
  }
  async function stop() {
    clearInterval(interval);
    interval = undefined;
    await running;
  }
  return { processNext, start, stop };
}
