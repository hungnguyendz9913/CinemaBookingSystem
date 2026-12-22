import { randomUUID } from "node:crypto";
import knex from "knex";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createKnexConfig } from "../../knexfile.js";
import { createLogger } from "../../src/config/logger.js";
import * as workers from "../../src/workers/payment-worker.js";

const schema = `core_compensation_${randomUUID().replaceAll("-", "")}`;
const db = knex({ ...createKnexConfig(), searchPath: [schema, "public"] });
const logger = createLogger({ level: "silent" });
const table = () => db("core_outbox_events");

beforeAll(async () => {
  await db.schema.createSchema(schema);
  await db.migrate.latest();
});
afterAll(async () => {
  await db.schema.dropSchemaIfExists(schema, true);
  await db.destroy();
});

/** @param {"refund" | "reversal"} kind @param {Record<string, unknown>} [fields] */
async function fixture(kind, fields = {}) {
  const payload = {
    operationId: randomUUID(), paymentId: randomUUID(), bookingId: randomUUID(),
    kind, reason: kind === "refund" ? "user_cancellation" : "late_payment", amountVnd: 90000,
  };
  const [job] = await table().insert({
    operation_id: payload.operationId, event_type: "payment_compensation.required",
    target_service: "payment", aggregate_id: randomUUID(), request_id: randomUUID(), payload,
    ...fields,
  }).returning("*");
  return job;
}

it.each(["refund", "reversal"])("acknowledges an existing %s after a lost POST response without resubmitting", async (kind) => {
  const job = await fixture(kind === "refund" ? "refund" : "reversal");
  const client = {
    submitCompensation: vi.fn().mockResolvedValue({ kind: "retry", code: "http_timeout" }),
    lookupCompensation: vi.fn().mockResolvedValue({ kind: "found", value: {
      ...job.payload, status: "completed", completedAt: "2026-12-22T08:00:00Z",
    } }),
  };
  expect(workers.createCompensationDispatcher).toBeTypeOf("function");
  await workers.createCompensationDispatcher({db, logger, client}).processNext();
  expect(await table().where({ id: job.id }).first()).toMatchObject({ status: "pending", attempts: 1 });
  await table().where({ id: job.id }).update({ next_retry_at: new Date(0) });
  await workers.createCompensationDispatcher({db, logger, client}).processNext();
  expect(client.submitCompensation).toHaveBeenCalledTimes(1);
  expect(client.lookupCompensation).toHaveBeenCalledWith(job.payload.operationId, job.request_id);
  expect(await table().where({ id: job.id }).first()).toMatchObject({ status: "delivered", payload: job.payload });
});

it("reclaims expired work and retries the same command after a missing lookup", async () => {
  const job = await fixture("reversal", { attempts: 1, status: "processing", locked_until: new Date(0) });
  const client = {
    lookupCompensation: vi.fn().mockResolvedValue({ kind: "missing" }),
    submitCompensation: vi.fn().mockResolvedValue({ kind: "found", value: {
      ...job.payload, status: "required", completedAt: null,
    } }),
  };
  await workers.createCompensationDispatcher({db, logger, client}).processNext();
  expect(client.submitCompensation).toHaveBeenCalledWith(job.payload, job.request_id);
  expect(await table().where({ id: job.id }).first()).toMatchObject({ status: "delivered", attempts: 2 });
});

it.each(["conflict", "outage"])("leaves the obligation intact on %s after its retry budget", async (scenario) => {
  const job = await fixture("reversal", { attempts: 5 });
  const client = {
    lookupCompensation: vi.fn().mockResolvedValue(scenario === "conflict"
      ? { kind: "found", value: { ...job.payload, paymentId: randomUUID() } }
      : { kind: "retry", code: "http_503" }),
    submitCompensation: vi.fn(),
  };
  await workers.createCompensationDispatcher({db, logger, client}).processNext();
  expect(client.submitCompensation).not.toHaveBeenCalled();
  expect(await table().where({ id: job.id }).first()).toMatchObject({ status: "failed_terminal", payload: job.payload });
});
