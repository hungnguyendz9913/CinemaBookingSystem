import { createHash, randomUUID } from "node:crypto";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { compensationResultEventSchema, compensationSchema } from "@cinema-booking-system/shared/schemas";
import { z } from "zod";
import { AppError } from "../errors/app-error.js";

/** @typedef {import("zod").output<typeof import("@cinema-booking-system/shared/schemas").createCompensationSchema>} Command */
/** @typedef {import("knex").Knex} Database */

const missing = () => new AppError({
  statusCode: 404, code: ERROR_CODES.RESOURCE_NOT_FOUND, message: "Payment charge or compensation not found",
});
const conflict = () => new AppError({
  statusCode: 409, code: ERROR_CODES.CONFLICT, message: "Payment compensation conflicts with the ledger",
});

/** @param {Record<string, any>} row */
function compensationView(row) {
  return compensationSchema.parse({
    operationId: row.compensation_operation_id,
    paymentId: row.id,
    bookingId: row.booking_id,
    amountVnd: Number(row.collected_amount_vnd),
    kind: row.compensation_reason,
    reason: row.compensation_command_reason,
    status: row.compensation_status,
    completedAt: row.compensated_at?.toISOString() ?? null,
  });
}

/** @param {Database} db @param {string} sender @param {string} operationId */
export async function readCompensation(db, sender, operationId) {
  const intake = db("payment_inbox_events").select("id")
    .where({ sender_service: sender, operation_id: operationId });
  const row = await db("payments").where({ compensation_operation_id: operationId })
    .whereExists(intake).first();
  if (!row) throw missing();
  return compensationView(row);
}

/** @param {Database} db @param {string} sender @param {Command} command */
export async function createCompensation(db, sender, command) {
  const { kind, reason, amountVnd } = command;
  const operationId = command.operationId.toLowerCase();
  const bookingId = command.bookingId.toLowerCase();
  const paymentId = command.paymentId.toLowerCase();
  const digest = createHash("sha256")
    .update(JSON.stringify(["compensation", operationId, bookingId, paymentId, kind, reason, amountVnd]))
    .digest("hex");
  const scope = { sender_service: sender, operation_id: operationId };

  return db.transaction(async (tx) => {
    const [receipt] = await tx("payment_inbox_events").insert({ ...scope, payload_digest: digest })
      .onConflict(["sender_service", "operation_id"]).ignore().returning("id");
    if (!receipt) {
      const recorded = await tx("payment_inbox_events").where(scope).first("payload_digest");
      if (recorded?.payload_digest !== digest) throw conflict();
      return readCompensation(tx, sender, operationId);
    }

    const charge = await tx("payments").where({ id: paymentId }).forUpdate().first();
    if (!charge) throw missing();
    const expectedKind = reason === "user_cancellation" ? "refund" : "reversal";
    if (charge.booking_id !== bookingId || charge.attempt_status !== "succeeded"
      || Number(charge.collected_amount_vnd) !== amountVnd || kind !== expectedKind
      || charge.compensation_status !== "none" || charge.operation_id === operationId) throw conflict();

    const [accepted] = await tx("payments").where({ id: paymentId }).update({
      compensation_operation_id: operationId,
      compensation_status: "required",
      compensation_reason: kind,
      compensation_command_reason: reason,
      next_compensation_retry_at: tx.raw("clock_timestamp()"),
      updated_at: tx.raw("clock_timestamp()"),
    }).returning("*");
    return compensationView(accepted);
  });
}

const retryDelays = [60, 300, 900, 3600, 21600];
const maxRounds = retryDelays.length + 1;
const maxSubmissions = 3;

/** @typedef {{kind: "applied", amountVnd: number, appliedAt: Date} | {kind: "unknown" | "not_applied"}} Evidence */
/** @typedef {{check: (operationId: string, signal: AbortSignal) => Promise<Evidence>,
 * submit: (operationId: string, amountVnd: number, signal: AbortSignal) => Promise<Evidence>}} CompensationAdapter */
/** @typedef {{id: string, compensation_operation_id: string, compensation_lease_token: string,
 * compensation_attempts: number, compensation_submission_started_at: Date | null,
 * collected_amount_vnd: string, booking_id: string, compensation_reason: string, request_id: string}} Claim */

/** @param {Database} db @returns {CompensationAdapter} */
function simulator(db) {
  /** @param {string} operationId @returns {Promise<Evidence>} */
  async function check(operationId) {
    const row = await db("simulated_compensation_receipts").where({ operation_id: operationId }).first();
    return row
      ? { kind: "applied", amountVnd: Number(row.amount_vnd), appliedAt: row.applied_at }
      : { kind: "not_applied" };
  }
  return {
    check,
    async submit(operationId, amountVnd, signal) {
      signal.throwIfAborted();
      await db("simulated_compensation_receipts").insert({ operation_id: operationId, amount_vnd: amountVnd })
        .onConflict("operation_id").ignore();
      return check(operationId);
    },
  };
}

/** @param {Database} db @param {Claim} claim */
function activeLease(db, claim) {
  return db("payments").where({
    id: claim.id, compensation_status: "required", compensation_lease_token: claim.compensation_lease_token,
  }).whereRaw("compensation_locked_until > clock_timestamp()");
}

/** @param {Database} db @returns {Promise<Claim | undefined>} */
async function claimDueCompensation(db) {
  return db.transaction(async (tx) => {
    const payment = await tx("payments").where({ compensation_status: "required" })
      .where("compensation_attempts", "<", maxRounds)
      .whereRaw("next_compensation_retry_at <= clock_timestamp()")
      .whereRaw("(compensation_locked_until IS NULL OR compensation_locked_until <= clock_timestamp())")
      .orderBy("next_compensation_retry_at").orderBy("id").forUpdate().skipLocked().first();
    if (!payment) return undefined;
    const [claim] = await tx("payments").where({ id: payment.id }).update({
      compensation_lease_token: randomUUID(),
      compensation_locked_until: tx.raw("clock_timestamp() + interval '60 seconds'"),
      compensation_attempts: payment.compensation_attempts + 1,
    }).returning("*");
    return claim;
  });
}

/** @param {(signal: AbortSignal) => Promise<Evidence>} run @returns {Promise<Evidence>} */
async function getEvidence(run) {
  const signal = AbortSignal.timeout(10_000);
  /** @type {() => void} */
  let onAbort;
  const deadline = new Promise((resolve) => {
    onAbort = () => resolve({ kind: "unknown" });
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return /** @type {Evidence} */ (await Promise.race([run(signal), deadline]));
  } catch {
    return { kind: "unknown" };
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/** @param {Database} db @param {Claim} claim @param {Extract<Evidence, {kind:"applied"}>} evidence */
async function recordCompletion(db, claim, evidence) {
  return db.transaction(async (tx) => {
    const changed = await activeLease(tx, claim).update({
      compensation_status: "completed", compensated_at: evidence.appliedAt,
      compensation_lease_token: null, compensation_locked_until: null,
      next_compensation_retry_at: null, last_compensation_error: null,
      updated_at: tx.raw("clock_timestamp()"),
    });
    if (!changed) return false;
    const event = compensationResultEventSchema.parse({
      type: "payment_compensation_result", eventId: randomUUID(),
      operationId: claim.compensation_operation_id, paymentId: claim.id,
      bookingId: claim.booking_id, kind: claim.compensation_reason, status: "completed",
      occurredAt: evidence.appliedAt.toISOString(), completedAt: evidence.appliedAt.toISOString(),
    });
    await tx("payment_outbox_events").insert({
      event_id: event.eventId, payment_id: claim.id, event_type: event.type,
      request_id: claim.request_id, payload: event, wire_body: Buffer.from(JSON.stringify(event)),
    });
    return true;
  });
}

/** @param {Database} db @param {CompensationAdapter} [adapter] */
export async function processPendingCompensation(db, adapter = simulator(db)) {
  const claim = await claimDueCompensation(db);
  if (!claim) return false;
  await executeClaim(db, claim, adapter, true, retryDelays[claim.compensation_attempts - 1]);
  return true;
}

/** @param {Database} db @param {Claim} claim @param {CompensationAdapter} adapter
 * @param {boolean} maySubmit @param {number | undefined} delay @param {boolean} [keepSchedule] */
async function executeClaim(db, claim, adapter, maySubmit, delay, keepSchedule = false) {
  const operationId = claim.compensation_operation_id;
  const amount = Number(claim.collected_amount_vnd);
  let evidence = claim.compensation_submission_started_at || !maySubmit
    ? await getEvidence((signal) => adapter.check(operationId, signal))
    : /** @type {Evidence} */ ({ kind: "not_applied" });
  if (evidence.kind === "not_applied" && maySubmit) {
    const reserved = await activeLease(db, claim).where("compensation_submissions", "<", maxSubmissions)
      .update({
        compensation_submissions: db.raw("compensation_submissions + 1"),
        compensation_submission_started_at: db.raw("clock_timestamp()"),
      });
    if (reserved) evidence = await getEvidence((signal) => adapter.submit(operationId, amount, signal));
  }
  if (evidence.kind === "applied" && evidence.amountVnd === amount) {
    return (await recordCompletion(db, claim, evidence)) ? "completed" : "lease_lost";
  }
  const released = await activeLease(db, claim).update({
    compensation_locked_until: null, compensation_lease_token: null,
    last_compensation_error: evidence.kind === "applied" ? "compensation_amount_mismatch" : "compensation_unverified",
    ...(!keepSchedule ? {
      next_compensation_retry_at: delay === undefined ? null : db.raw("clock_timestamp() + make_interval(secs => ?)", [delay]),
    } : {}),
    updated_at: db.raw("clock_timestamp()"),
  });
  return released ? "required" : "lease_lost";
}

const recoveryCommand = z.strictObject({
  operationId: z.uuid(), reason: z.string().trim().min(1).max(500), action: z.enum(["check", "requeue"]),
});
const deploymentContext = z.strictObject({
  commandId: z.uuid(), operatorId: z.string().trim().min(1).max(200),
});

/** @param {Database} db @param {unknown} input @param {unknown} context @param {CompensationAdapter} [adapter] */
export async function runCompensationRecovery(db, input, context, adapter = simulator(db)) {
  const command = recoveryCommand.parse(input);
  const deployment = deploymentContext.parse(context);
  const operationId = command.operationId.toLowerCase();
  const commandId = deployment.commandId.toLowerCase();
  const audit = () => db("payment_compensation_recovery_audit").where({ id: commandId });
  const claim = await db.transaction(async (tx) => {
    const payment = await tx("payments").where({ compensation_operation_id: operationId })
      .select("*", tx.raw("compensation_locked_until > clock_timestamp() AS lease_active"))
      .forUpdate().first();
    if (!payment) throw missing();
    const outcome = payment.compensation_status === "completed" ? "completed" : payment.lease_active ? "busy" : "claimed";
    const [entry] = await tx("payment_compensation_recovery_audit").insert({
      id: commandId, operation_id: operationId, operator_id: deployment.operatorId,
      reason: command.reason, action: command.action, outcome,
    }).onConflict("id").ignore().returning("id");
    if (!entry) return { outcome: "duplicate" };
    if (outcome !== "claimed") return { outcome };
    const [work] = await tx("payments").where({ id: payment.id }).update({
      compensation_lease_token: randomUUID(),
      compensation_locked_until: tx.raw("clock_timestamp() + interval '60 seconds'"),
    }).returning("*");
    return { outcome, work: /** @type {Claim} */ (work) };
  });
  if (!claim.work) return claim.outcome;

  try {
    const outcome = await executeClaim(db, claim.work, adapter, command.action === "requeue", undefined, true);
    await audit().update({ outcome });
    return outcome;
  } catch (error) {
    await audit().update({ outcome: "execution_error" });
    throw error;
  }
}
