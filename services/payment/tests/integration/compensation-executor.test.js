import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createDb } from "../../src/db/knex.js";
import * as executor from "../../src/services/compensations.js";

const db = createDb(process.env.PAYMENT_DATABASE_URL);
const payments = () => db("payments");
const receipts = () => db("simulated_compensation_receipts");
const events = () => db("payment_outbox_events");

beforeAll(async () => { await db.migrate.latest(); });
afterAll(async () => {
  await db("payment_compensation_recovery_audit").delete();
  await events().delete();
  await receipts().delete();
  await payments().delete();
  await db.destroy();
});

it("records the controlled startup identity once and preserves unresolved work", async () => {
  const job = await seed({ compensation_attempts: 6, compensation_submissions: 3,
    compensation_submission_started_at: new Date(), next_compensation_retry_at: null });
  const adapter = { check: vi.fn().mockResolvedValue({ kind: "unknown" }), submit: vi.fn() };
  const command = { operationId: job.compensation_operation_id, reason: "Reconcile after outage", action: "requeue" };
  const context = { commandId: randomUUID(), operatorId: "deployment-operator" };
  expect(executor.runCompensationRecovery).toBeTypeOf("function");
  await expect(executor.runCompensationRecovery(db, { ...command, amountVnd: 1 }, context, adapter)).rejects.toThrow();
  await expect(executor.runCompensationRecovery(db, { ...command, outcome: "completed" }, context, adapter)).rejects.toThrow();
  const results = await Promise.all([
    executor.runCompensationRecovery(db, command, context, adapter),
    executor.runCompensationRecovery(db, command, context, adapter),
  ]);
  expect(results).toContain("required");
  expect(adapter.check).toHaveBeenCalledTimes(1);
  expect(adapter.submit).not.toHaveBeenCalled();
  const audit = await db("payment_compensation_recovery_audit").where({ id: context.commandId }).first();
  expect(audit).toMatchObject({
    operator_id: context.operatorId, operation_id: command.operationId, reason: command.reason, outcome: "required",
  });
  expect(audit.created_at).toBeInstanceOf(Date);
  expect(await executor.processPendingCompensation(db, adapter)).toBe(false);
});

it("does not take over an active automatic lease even for manual inquiry", async () => {
  const job = await seed({
    compensation_lease_token: randomUUID(),
    compensation_locked_until: new Date(Date.now() + 60000), next_compensation_retry_at: null,
  });
  const adapter = { check: vi.fn(), submit: vi.fn() };
  const result = await executor.runCompensationRecovery(db,
    { operationId: job.compensation_operation_id, reason: "Check after restart", action: "check" },
    { commandId: randomUUID(), operatorId: "deployment-operator" }, adapter);
  expect(result).toBe("busy");
  expect(adapter.check).not.toHaveBeenCalled();
});

/** @param {Record<string, unknown>} [fields] */
async function seed(fields = {}) {
  const [row] = await payments().insert({
    booking_id: randomUUID(), operation_id: randomUUID(), request_id: randomUUID(),
    amount_vnd: 90000, collected_amount_vnd: 90000, expires_at: new Date(0),
    execution_mode: "simulated", attempt_status: "succeeded", success_source: "simulated",
    compensation_operation_id: randomUUID(), compensation_status: "required",
    compensation_reason: "reversal", compensation_command_reason: "late_payment",
    next_compensation_retry_at: new Date(0), ...fields,
  }).returning("*");
  return row;
}

it("completes once across competing workers and rolls back completion when outbox insertion fails", async () => {
  const job = await seed();
  await db.raw("ALTER TABLE payment_outbox_events ADD CONSTRAINT test_block_compensation CHECK (event_type <> 'payment_compensation_result')");
  try {
    await expect(executor.processPendingCompensation(db)).rejects.toMatchObject({ code: "23514" });
    expect(await payments().where({ id: job.id }).first()).toMatchObject({ compensation_status: "required" });
    expect(await receipts().where({ operation_id: job.compensation_operation_id })).toHaveLength(1);
  } finally {
    await db.raw("ALTER TABLE payment_outbox_events DROP CONSTRAINT test_block_compensation");
  }
  await payments().where({ id: job.id }).update({ compensation_locked_until: new Date(0) });
  const other = createDb(process.env.PAYMENT_DATABASE_URL);
  try {
    await Promise.all([executor.processPendingCompensation(db), executor.processPendingCompensation(other)]);
  } finally {
    await other.destroy();
  }
  const payment = await payments().where({ id: job.id }).first();
  expect(payment).toMatchObject({ compensation_status: "completed", compensation_submissions: 1, attempt_status: "succeeded" });
  const outbox = await events().where({ payment_id: job.id });
  expect(outbox).toHaveLength(1);
  expect(outbox[0].payload).toMatchObject({
    type: "payment_compensation_result", operationId: job.compensation_operation_id,
    completedAt: payment.compensated_at.toISOString(),
  });
});

it("fences a late worker and keeps an inconclusive inquiry required", async () => {
  const job = await seed();
  /** @type {() => void} */
  let started;
  /** @type {(evidence: {kind: "applied", amountVnd: number, appliedAt: Date}) => void} */
  let release = () => { throw new Error("Submission gate was not initialized"); };
  const entered = new Promise((resolve) => { started = () => resolve(undefined); });
  const held = new Promise((resolve) => { release = resolve; });
  const slow = {
    check: vi.fn(),
    submit: vi.fn(async () => { started(); return held; }),
  };
  expect(executor.processPendingCompensation).toBeTypeOf("function");
  const first = executor.processPendingCompensation(db, slow);
  await entered;
  await payments().where({ id: job.id }).update({ compensation_locked_until: new Date(0) });
  const replacement = { check: vi.fn().mockResolvedValue({ kind: "unknown" }), submit: vi.fn() };
  await executor.processPendingCompensation(db, replacement);
  release({ kind: "applied", amountVnd: 90000, appliedAt: new Date() });
  await first;
  expect(replacement.check).toHaveBeenCalledTimes(1);
  expect(replacement.submit).not.toHaveBeenCalled();
  expect(await payments().where({ id: job.id }).first()).toMatchObject({
    compensation_status: "required", compensation_attempts: 2, compensation_submissions: 1,
  });
  expect(await events().where({ payment_id: job.id })).toEqual([]);
  await payments().where({ id: job.id }).update({ next_compensation_retry_at: null });
});

it("honors six rounds, the lifetime cap and the retry schedule", async () => {
  const job = await seed();
  const adapter = {
    check: vi.fn().mockResolvedValue({ kind: "not_applied" }),
    submit: vi.fn().mockResolvedValue({ kind: "unknown" }),
  };
  const expectedDelays = [60, 300, 900, 3600, 21600];
  for (let round = 1; round <= 6; round++) {
    await executor.processPendingCompensation(db, adapter);
    const { rows: [state] } = await db.raw(
      "SELECT *, EXTRACT(EPOCH FROM next_compensation_retry_at - clock_timestamp()) AS delay FROM payments WHERE id = ?",
      [job.id],
    );
    expect(state.compensation_attempts).toBe(round);
    if (round === 6) {
      expect(state.next_compensation_retry_at).toBeNull();
    } else {
      expect(Number(state.delay)).toBeGreaterThan(expectedDelays[round - 1] - 3);
      expect(Number(state.delay)).toBeLessThanOrEqual(expectedDelays[round - 1]);
      await payments().where({ id: job.id }).update({ next_compensation_retry_at: new Date(0) });
    }
  }
  expect(adapter.submit).toHaveBeenCalledTimes(3);
  expect(adapter.check).toHaveBeenCalledTimes(5);
  expect(await executor.processPendingCompensation(db, adapter)).toBe(false);
  expect(await payments().where({ id: job.id }).first()).toMatchObject({ compensation_status: "required" });
});
