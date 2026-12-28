import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createPaymentExecutionSchema,
  paymentExecutionSchema,
  simulatedPaymentResultEventSchema,
} from "@cinema-booking-system/shared/schemas";
import { parseEnv } from "../../src/config/env.js";

const command = {
  bookingId: randomUUID(),
  operationId: randomUUID(),
  amountVnd: 90000,
  expiresAt: "2026-12-22T02:00:00+07:00",
  mode: "simulated",
};
const config = {
  PAYMENT_DATABASE_URL: "postgresql://payment_role:test@localhost/payment_db",
  CORE_S2S_ED25519_PUBLIC_KEY: "test-public-key",
  CORE_PAYMENT_API_KEY_HASH: "a".repeat(64),
};

describe("Payment wire contracts", () => {
  it.each([0, 90_000, Number.MAX_SAFE_INTEGER])(
    "accepts exact integer VND %d",
    (amountVnd) => {
      expect(
        createPaymentExecutionSchema.safeParse({ ...command, amountVnd })
          .success,
      ).toBe(true);
    },
  );
  it.each([-1, 1.25, "90000", NaN, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid integer VND %s",
    (amountVnd) => {
      expect(
        createPaymentExecutionSchema.safeParse({ ...command, amountVnd })
          .success,
      ).toBe(false);
    },
  );
  it.each([
    {},
    { ...command, operationId: "invalid" },
    { ...command, expiresAt: "2026-12-22" },
    { ...command, mode: "vnpay_sandbox" },
    { ...command, outcome: "failed" },
  ])("rejects an invalid command", (value) => {
    expect(createPaymentExecutionSchema.safeParse(value).success).toBe(false);
  });
  it("accepts a pending execution and the simulated failure event", () => {
    const paymentId = randomUUID();
    expect(
      paymentExecutionSchema.safeParse({
        ...command,
        paymentId,
        status: "pending",
        amountCollectedVnd: null,
        evidenceSource: null,
        redirectUrl: null,
      }).success,
    ).toBe(true);
    expect(
      simulatedPaymentResultEventSchema.safeParse({
        type: "payment_attempt_result",
        outcome: "failed",
        evidenceSource: "simulated",
        amountCollectedVnd: null,
        eventId: randomUUID(),
        paymentId,
        bookingId: command.bookingId,
        operationId: command.operationId,
        occurredAt: command.expiresAt,
      }).success,
    ).toBe(true);
  });

  it.each([["succeeded", null], ["failed", 90000]])(
    "rejects %s event with inconsistent collected amount %s",
    (outcome, amountCollectedVnd) => {
      expect(simulatedPaymentResultEventSchema.safeParse({
        type: "payment_attempt_result",
        eventId: randomUUID(),
        occurredAt: command.expiresAt,
        paymentId: randomUUID(),
        operationId: command.operationId,
        bookingId: command.bookingId,
        outcome,
        amountCollectedVnd,
        evidenceSource: "simulated",
      }).success).toBe(false);
    },
  );
});

describe("Payment runtime configuration", () => {
  const relayOrigin = { CORE_WEBHOOK_URL: "http://core:4000" };
  const relayCredentials = {
    CORE_PAYMENT_EVENTS_API_KEY: "test-only-events-key",
    CORE_WEBHOOK_HMAC_SECRET: "test-only-hmac-secret",
    PAYMENT_EVENTS_SIGNING_KEY: "test-signing-key",
  };

  it("supports the default Compose origin with the relay credentials disabled", () => {
    const env = parseEnv({ ...config, ...relayOrigin, CORE_PAYMENT_EVENTS_API_KEY: "",
      CORE_WEBHOOK_HMAC_SECRET: "", PAYMENT_EVENTS_SIGNING_KEY: "" });
    expect(env.CORE_WEBHOOK_URL).toBe(relayOrigin.CORE_WEBHOOK_URL);
    expect(env.CORE_PAYMENT_EVENTS_API_KEY).toBeUndefined();
    expect(env.CORE_WEBHOOK_HMAC_SECRET).toBeUndefined();
    expect(env.PAYMENT_EVENTS_SIGNING_KEY).toBeUndefined();
  });

  it("requires a service origin and a complete credential set when enabling the relay", () => {
    expect(parseEnv({ ...config, ...relayOrigin, ...relayCredentials })).toMatchObject(relayCredentials);
    expect(() => parseEnv({ ...config, ...relayOrigin,
      CORE_PAYMENT_EVENTS_API_KEY: relayCredentials.CORE_PAYMENT_EVENTS_API_KEY })).toThrow(/CORE_WEBHOOK_URL/);
    expect(() => parseEnv({ ...config, ...relayCredentials })).toThrow(/CORE_WEBHOOK_URL/);
  });

  it("defaults to the internal Payment port", () => {
    expect(parseEnv(config)).toMatchObject({
      PORT: 4001,
      LOG_LEVEL: "info",
      NODE_ENV: "development",
    });
  });
  it.each([
    { PAYMENT_DATABASE_URL: "https://internal.example" },
    { CORE_S2S_ED25519_PUBLIC_KEY: "" },
    { CORE_PAYMENT_API_KEY_HASH: "not-a-hash" },
    { NODE_ENV: "staging" },
    { PORT: "0" },
    { JSON_BODY_LIMIT: "-1" },
    { LOG_LEVEL: "debugging" },
  ])("rejects invalid configuration", (change) => {
    expect(() => parseEnv({ ...config, ...change })).toThrow(
      "Invalid Payment configuration",
    );
  });
});
