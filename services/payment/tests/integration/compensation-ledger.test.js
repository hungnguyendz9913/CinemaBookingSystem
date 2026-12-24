import { randomUUID } from "node:crypto";
import * as schemas from "@cinema-booking-system/shared/schemas";
import knex from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createKnexConfig } from "../../knexfile.js";
import { createDb } from "../../src/db/knex.js";

const command = {
  operationId: randomUUID(), paymentId: randomUUID(), bookingId: randomUUID(),
  kind: "reversal", reason: "late_payment", amountVnd: 90000,
};
const completedAt = "2026-12-22T08:00:00Z";

describe("compensation wire schemas", () => {
  it.each([
    [command, true],
    [{ ...command, kind: "refund", reason: "user_cancellation" }, true],
    [{ ...command, reason: "unknown" }, false],
    [{ ...command, amountVnd: -1 }, false],
    [{ ...command, amountVnd: 10.5 }, false],
    [{ ...command, bookingId: "unknown" }, false],
  ])("validates the compensation command %#", (input, valid) => {
    expect(schemas.createCompensationSchema?.safeParse(input).success).toBe(valid);
  });

  it.each([
    ["required", null, true], ["required", completedAt, false],
    ["completed", null, false], ["completed", completedAt, true],
  ])("validates completion time for %s (%s)", (status, time, valid) => {
    expect(schemas.compensationSchema?.safeParse({ ...command, status, completedAt: time }).success)
      .toBe(valid);
    const { paymentId, bookingId, operationId, kind } = command;
    expect(schemas.compensationResultEventSchema?.safeParse({
      type: "payment_compensation_result", paymentId, bookingId, operationId, kind,
      status, completedAt: time, occurredAt: completedAt, eventId: randomUUID(),
    }).success).toBe(valid);
  });
});

describe("compensation ledger migration", () => {
  const schema = `compensation_${randomUUID().replaceAll("-", "")}`;
  const admin = createDb(process.env.PAYMENT_DATABASE_URL);
  const db = knex({ ...createKnexConfig(), searchPath: [schema] });
  const legacy = {
    operation_id: randomUUID(), booking_id: randomUUID(), request_id: randomUUID(),
    execution_mode: "simulated", expires_at: completedAt, amount_vnd: 90000,
  };
  const row = {
    compensation_operation_id: randomUUID(), compensation_status: "required",
    compensation_reason: "reversal", compensation_command_reason: "late_payment",
  };
  const success = { attempt_status: "succeeded", collected_amount_vnd: 90000, success_source: "simulated" };

  beforeAll(async () => {
    await admin.schema.createSchema(schema);
    await db.migrate.up({ name: "202612220001_create_payments.js" });
    for (const name of ["202612220002_create_payment_inbox.js", "202612220003_create_payment_outbox.js", "202612220004_add_payment_outbox_relay.js"]) {
      await db.migrate.up({ name });
    }
    await db("payments").insert(legacy);
    await db.migrate.latest();
  });

  afterAll(async () => {
    await db.destroy();
    await admin.schema.dropSchemaIfExists(schema, true);
    await admin.destroy();
  });

  it("upgrades existing charges to none", async () => {
    expect(await db("payments").where({ operation_id: legacy.operation_id }).first())
      .toMatchObject({ compensation_status: "none", compensation_operation_id: null });
  });

  it("requires a succeeded charge and a unique compensation operation", async () => {
    await expect(db("payments").where({ operation_id: legacy.operation_id }).update(row))
      .rejects.toMatchObject({ code: "23514" });
    await db("payments").insert({ ...legacy, operation_id: randomUUID(), ...success, ...row });
    await expect(db("payments").insert({ ...legacy, operation_id: randomUUID(), ...success, ...row }))
      .rejects.toMatchObject({ code: "23505" });
  });

  it("refuses rollback while a compensation obligation exists", async () => {
    await expect(db.migrate.down({ name: "202612220005_add_payment_compensation.js" }))
      .rejects.toThrow("Cannot discard compensation evidence");
    await db("payments").where({ compensation_operation_id: row.compensation_operation_id }).delete();
    await db.migrate.down({ name: "202612220005_add_payment_compensation.js" });
    expect(await db.schema.hasColumn("payments", "compensation_status")).toBe(false);
    await db.migrate.latest();
    expect(await db.schema.hasColumn("payments", "compensation_status")).toBe(true);
  });
});
