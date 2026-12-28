import { safeErrorCode } from "@cinema-booking-system/shared/error-log";
import { createCompensationSchema, createPaymentExecutionSchema } from "@cinema-booking-system/shared/schemas";
import {
  paymentEligibility,
  PAYMENT_INITIATION_EVENT,
} from "../services/payment-attempts.js";
import { applyPaymentEvidence, lockPaymentBooking, reconcileCompensationEvent } from "../services/payment-reconciliation.js";
import { ATTEMPT_LOOKUP_EVENT, REVERSAL_LOOKUP_EVENT } from "../services/payment-reconciliation-jobs.js";
import { PaymentConfirmationUnavailable } from "../services/payment-disposition.js";
import { CORE_OUTBOX_RETRY_DELAYS_SECONDS } from "./outbox-worker.js";

const MAX_ATTEMPTS = CORE_OUTBOX_RETRY_DELAYS_SECONDS.length + 1;
class ReconciliationLeaseExpired extends Error {}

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
      if (job.attempts >= MAX_ATTEMPTS) {
        await tx("core_outbox_events").where({ id: job.id }).update({
          status: "failed_terminal",
          locked_until: null,
          last_error: "delivery_budget_exhausted",
          updated_at: tx.raw("clock_timestamp()"),
        });
        return null;
      }
      const [row] = await tx("core_outbox_events")
        .where({ id: job.id })
        .update({
          status: "processing",
          attempts: job.attempts + 1,
          locked_until: tx.raw(
            "date_trunc('milliseconds', clock_timestamp()) + interval '60 second'",
          ),
          updated_at: tx.raw("clock_timestamp()"),
        })
        .returning("*");
      return row;
    });
  }

  /** @param {any} job @param {string} code @param {number} [retryAfter] */
  async function retry(job, code, retryAfter = 0) {
    const index = Math.min(job.attempts - 1, CORE_OUTBOX_RETRY_DELAYS_SECONDS.length - 1);
    const delay = Math.max(CORE_OUTBOX_RETRY_DELAYS_SECONDS[index], retryAfter);
    const {
      rows: [state],
    } = await db.raw(
      "SELECT clock_timestamp() + make_interval(secs => ?) < ?::timestamptz AS eligible",
      [Math.min(delay, 86400), job.payload.expiresAt],
    );
    const allowed = job.attempts < MAX_ATTEMPTS && delay <= 86400 && state.eligible;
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
  async function canSubmit(job) {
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
          .whereRaw("clock_timestamp() < ?::timestamptz", [
            job.payload.expiresAt,
          ])
          .forUpdate()
          .first("id"),
      );
    });
  }

  async function processNext() {
    const job = await claim();
    if (!job) return false;
    const command = createPaymentExecutionSchema.parse(job.payload);
    if (job.attempts > 1) {
      const lookup = await client.lookup(command.operationId, job.request_id);
      if (lookup.kind === "found") {
        if (!(await acknowledge(job, lookup.value)))
          await retry(job, "execution_mismatch");
        return true;
      }
      if (lookup.kind === "retry") {
        await retry(job, lookup.code, lookup.retryAfter);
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
    if (!(await canSubmit(job))) {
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
      response.kind === "retry" ? response.retryAfter : undefined,
    );
    return true;
  }

  return runPeriodically(processNext, logger);
}

/** @param {{ db: import("knex").Knex, logger: import("pino").Logger,
 * client: import("../services/payment-client.js").CompensationClient }} deps */
export function createCompensationDispatcher({ db, logger, client }) {
  const jobs = () => db("core_outbox_events");

  async function claim() {
    return db.transaction(async (tx) => {
      const job = await tx("core_outbox_events")
        .where({ target_service: "payment", event_type: "payment_compensation.required" })
        .whereRaw(`((status = 'pending' AND next_retry_at <= clock_timestamp())
          OR (status = 'processing' AND locked_until <= clock_timestamp()))`)
        .orderBy("next_retry_at").orderBy("id").forUpdate().skipLocked().first();
      if (!job) return null;
      if (job.attempts >= MAX_ATTEMPTS) {
        await tx("core_outbox_events").where({ id: job.id }).update({
          status: "failed_terminal", locked_until: null, last_error: "delivery_budget_exhausted",
          updated_at: tx.raw("clock_timestamp()"),
        });
        return null;
      }
      const [claimed] = await tx("core_outbox_events").where({ id: job.id }).update({
        status: "processing", attempts: job.attempts + 1,
        locked_until: tx.raw("date_trunc('milliseconds', clock_timestamp()) + interval '60 seconds'"),
        updated_at: tx.raw("clock_timestamp()"),
      }).returning("*");
      return claimed;
    });
  }

  async function processNext() {
    const job = await claim();
    if (!job) return false;
    const command = createCompensationSchema.safeParse(job.payload);
    let result = /** @type {import("../services/payment-client.js").CompensationResult} */ ({
      kind: "terminal", code: "invalid_compensation_command",
    });
    if (command.success && command.data.operationId === job.operation_id) {
      result = job.attempts === 1
        ? { kind: "missing" }
        : await client.lookupCompensation(command.data.operationId, job.request_id);
      if (result.kind === "missing") result = await client.submitCompensation(command.data, job.request_id);
      if (result.kind === "found") {
        const response = result.value;
        if (response.operationId !== command.data.operationId || response.bookingId !== command.data.bookingId
          || response.paymentId !== command.data.paymentId || response.kind !== command.data.kind
          || response.reason !== command.data.reason || response.amountVnd !== command.data.amountVnd) {
          result = { kind: "terminal", code: "compensation_association_mismatch" };
        }
      }
    }
    const retry = result.kind === "retry" && job.attempts < MAX_ATTEMPTS;
    const delay = retry && result.kind === "retry"
      ? Math.max(CORE_OUTBOX_RETRY_DELAYS_SECONDS[job.attempts - 1], result.retryAfter ?? 0)
      : 0;
    await jobs().where({ id: job.id, status: "processing", locked_until: job.locked_until })
      .whereRaw("locked_until > clock_timestamp()")
      .update({
        status: result.kind === "found" ? "delivered" : retry ? "pending" : "failed_terminal",
        locked_until: null,
        last_error: result.kind === "retry" || result.kind === "terminal" ? result.code : null,
        updated_at: db.raw("clock_timestamp()"),
        ...(retry ? { next_retry_at: db.raw("clock_timestamp() + make_interval(secs => ?)", [delay]) } : {}),
      });
    return true;
  }
  return runPeriodically(processNext, logger);
}

/** @param {() => Promise<unknown>} processNext @param {import("pino").Logger} logger */
function runPeriodically(processNext, logger) {
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let interval;
  /** @type {Promise<unknown> | undefined} */
  let running;
  function start() {
    if (interval) return;
    interval = setInterval(() => {
      if (running) return;
      running = processNext()
        .catch((error) => logger.error({ errorCode: safeErrorCode(error) }, "Core Payment worker tick failed"))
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

/** @param {{ db: import('knex').Knex, logger: import('pino').Logger,
 * client: Pick<import('../services/payment-client.js').PaymentClient, 'lookup'> &
 * Pick<import('../services/payment-client.js').CompensationClient, 'lookupCompensation'>,
 * writeTicketIntent?: import('../services/payment-disposition.js').WriteTicketIntent }} deps */
export function createPaymentReconciliationWorker({ db, logger, client, writeTicketIntent }) {
  /** @param {import('knex').Knex | import('knex').Knex.Transaction} connection @param {any} job */
  const owned = (connection, job) => connection("core_outbox_events")
    .where({ id: job.id, status: "processing", locked_until: job.locked_until })
    .whereRaw("locked_until > clock_timestamp()");

  async function claim() {
    return db.transaction(async (tx) => {
      const job = await tx("core_outbox_events as lookup")
        .where("lookup.target_service", "payment")
        .whereIn("lookup.event_type", [ATTEMPT_LOOKUP_EVENT, REVERSAL_LOOKUP_EVENT])
        .whereRaw(`((lookup.status = 'pending' AND lookup.next_retry_at <= clock_timestamp())
          OR (lookup.status = 'processing' AND lookup.locked_until <= clock_timestamp()))`)
        .whereExists(tx("core_outbox_events as command").select(tx.raw("1"))
          .whereRaw("command.operation_id::text = lookup.payload ->> 'originalOperationId'")
          .whereRaw("command.aggregate_id = lookup.aggregate_id")
          .whereRaw("(command.attempts > 0 OR command.status = 'delivered')"))
        .orderBy("lookup.next_retry_at").orderBy("lookup.id").forUpdate().skipLocked().first("lookup.*");
      if (!job) return null;
      if (job.attempts >= MAX_ATTEMPTS) {
        await tx("core_outbox_events").where({ id: job.id }).update({
          status: "failed_terminal", locked_until: null, last_error: "reconciliation_budget_exhausted",
          updated_at: tx.raw("clock_timestamp()"),
        });
        return null;
      }
      const [claimed] = await tx("core_outbox_events").where({ id: job.id }).update({
        status: "processing", attempts: job.attempts + 1,
        locked_until: tx.raw("date_trunc('milliseconds', clock_timestamp()) + interval '60 seconds'"),
        updated_at: tx.raw("clock_timestamp()"),
      }).returning("*");
      return claimed;
    });
  }

  /** @param {import('knex').Knex | import('knex').Knex.Transaction} connection @param {any} job
   * @param {'resolved' | 'retry' | 'terminal'} outcome @param {string | null} code @param {number} [retryAfter] */
  function finish(connection, job, outcome, code, retryAfter = 0) {
    const retry = outcome === "retry" && job.attempts < MAX_ATTEMPTS && retryAfter <= 3600;
    const delay = retry ? Math.max(CORE_OUTBOX_RETRY_DELAYS_SECONDS[job.attempts - 1], retryAfter) : 0;
    return owned(connection, job).update({
      status: outcome === "resolved" ? "delivered" : retry ? "pending" : "failed_terminal",
      locked_until: null,
      last_error: outcome === "retry" && !retry ? "reconciliation_budget_exhausted" : code,
      updated_at: connection.raw("clock_timestamp()"),
      ...(retry && { next_retry_at: connection.raw("clock_timestamp() + make_interval(secs => ?)", [delay]) }),
    });
  }

  async function processNext() {
    const job = await claim();
    if (!job) return false;
    const reversal = job.event_type === REVERSAL_LOOKUP_EVENT;
    const command = await db("core_outbox_events").where({ operation_id: job.payload.originalOperationId,
      aggregate_id: job.aggregate_id, target_service: "payment",
      event_type: reversal ? "payment_compensation.required" : PAYMENT_INITIATION_EVENT }).first();
    if (!command || (reversal && command.payload.kind !== "reversal")) {
      await finish(db, job, "terminal", "reconciliation_command_mismatch");
      return true;
    }

    // Read from Payment without holding checkout or outbox row locks.
    const result = reversal
      ? await client.lookupCompensation(command.operation_id, job.request_id)
      : await client.lookup(command.operation_id, job.request_id);
    try {
      await db.transaction(async (tx) => {
        const booking = await lockPaymentBooking(tx, command.payload.bookingId);
        if (!(await owned(tx, job).forUpdate().first("id"))) return;
        /** @param {'resolved' | 'retry' | 'terminal'} outcome @param {string | null} code @param {number} [retryAfter] */
        const settle = async (outcome, code, retryAfter) => {
          if (!(await finish(tx, job, outcome, code, retryAfter))) throw new ReconciliationLeaseExpired();
        };
        const attempt = await tx("booking_payments").where({ id: job.aggregate_id }).first();
        if (!booking || !attempt) {
          await settle("terminal", "reconciliation_subject_missing");
          return;
        }
        const settled = reversal ? attempt.compensation_status === "completed"
          : attempt.attempt_status === "failed" || (attempt.attempt_status === "succeeded"
            && (attempt.payment_id === booking.confirming_payment_id || attempt.compensation_status !== "none"));
        if (result.kind !== "found") {
          if (settled) await settle("resolved", null);
          else if (result.kind === "missing") await settle("retry", "reconciliation_unknown");
          else await settle(result.kind, result.code, result.retryAfter);
          return;
        }

        const { value } = result;
        let accepted;
        if (reversal && "kind" in value) {
          accepted = value.reason === command.payload.reason && value.amountVnd === command.payload.amountVnd
            && value.operationId === command.operation_id && value.bookingId === command.payload.bookingId
            && value.paymentId === command.payload.paymentId && value.kind === command.payload.kind
            && (await reconcileCompensationEvent(tx, value)) !== 409;
        } else {
          accepted = !reversal && await applyPaymentEvidence(tx, booking, command, value, writeTicketIntent);
        }
        const pending = value.status === "pending" || value.status === "required";
        if (!accepted) await settle("terminal", "reconciliation_evidence_mismatch");
        else if (pending && !settled) await settle("retry", "reconciliation_pending");
        else await settle("resolved", null);
      });
    } catch (error) {
      if (error instanceof ReconciliationLeaseExpired) return true;
      if (!(error instanceof PaymentConfirmationUnavailable)) throw error;
      await finish(db, job, "retry", "payment_confirmation_unavailable");
    }
    return true;
  }

  return runPeriodically(processNext, logger);
}
