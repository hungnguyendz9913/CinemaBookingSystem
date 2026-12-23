import { createHash, createHmac, generateKeyPairSync, randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import knex from "knex";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createKnexConfig } from "../../knexfile.js";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";

const schema = `core_payment_events_${randomUUID().replaceAll("-", "")}`;
const db = knex({ ...createKnexConfig(), searchPath: [schema, "public"] });
const coreKey = generateKeyPairSync("ed25519");
const paymentKey = generateKeyPairSync("ed25519");
const apiKey = "test-payment-to-core-api-key";
const signingKey = "cinema-fixture-only";
const fixtureTime = 1797764700;
const fixtureBody = '{"type":"payment_attempt_result","eventId":"00000000-0000-4000-8000-000000000014","occurredAt":"2026-12-20T11:05:00Z","bookingId":"00000000-0000-4000-8000-000000000006","outcome":"succeeded","amountCollectedVnd":90000,"evidenceSource":"simulated","paymentId":"00000000-0000-4000-8000-000000000020","operationId":"00000000-0000-4000-8000-000000000012"}';
const config = parseEnv({
  NODE_ENV: "test",
  CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
  APP_ORIGIN: "http://localhost:3000",
  CORS_ALLOWED_ORIGINS: "http://localhost:3000",
  JWT_ACCESS_SECRET: "1".repeat(48),
  REFRESH_TOKEN_PEPPER: "2".repeat(48),
  RATE_LIMIT_HMAC_KEY: "3".repeat(48),
  OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
  S2S_ED25519_PRIVATE_KEY: coreKey.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
  NOTIFICATION_SERVICE_URL: "http://notification:4002",
  NOTIFICATION_S2S_API_KEY: "4".repeat(32),
  PAYMENT_EVENTS_API_KEY_HASH: createHash("sha256").update(apiKey).digest("hex"),
  PAYMENT_EVENTS_PUBLIC_KEY: paymentKey.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
  PAYMENT_WEBHOOK_HMAC_SECRET: signingKey,
});
const logger = createLogger({ level: "silent" });

beforeAll(async () => {
  await db.schema.createSchema(schema);
  await db.migrate.latest();
  await db.schema.createTable("test_payment_event_effects", (table) => {
    table.uuid("event_id").primary();
  });
});

afterAll(async () => {
  try {
    await db.schema.dropSchemaIfExists(schema, true);
  } finally {
    await db.destroy();
  }
});

function setup() {
  const applyPaymentResult = vi.fn(async (tx, event) => {
    await tx("test_payment_event_effects").insert({ event_id: event.eventId });
  });
  const app = createApp({ config, db, logger, applyPaymentResult, paymentEventClock: () => new Date(fixtureTime * 1000) });
  return { api: request(app), applyPaymentResult };
}

function eventBody(fields = {}) {
  return JSON.stringify({ ...JSON.parse(fixtureBody), eventId: randomUUID(), ...fields });
}

/** @param {ReturnType<typeof request>} api @param {string} body
 * @param {{timestamp?: number, eventId?: string, key?: string, audience?: string,
 * scope?: string, ttl?: number, signature?: string}} overrides */
async function send(api, body, overrides = {}) {
  const headers = {
    timestamp: fixtureTime,
    eventId: JSON.parse(body).eventId,
    key: apiKey,
    audience: "core-service",
    scope: "payment-events:write",
    ttl: 60,
    ...overrides,
  };
  const token = await new SignJWT({ scope: headers.scope })
    .setProtectedHeader({ alg: "EdDSA" })
    .setIssuer("payment-service")
    .setAudience(headers.audience)
    .setIssuedAt(fixtureTime)
    .setExpirationTime(fixtureTime + headers.ttl)
    .sign(paymentKey.privateKey);
  const signature = headers.signature ?? `sha256=${createHmac("sha256", signingKey)
    .update(`${headers.timestamp}\n${headers.eventId}\n`).update(body).digest("hex")}`;
  return api.post("/api/v1/internal/payment-events")
    .set("Content-Type", "application/json")
    .set("X-Request-Id", "core-payment-event-test")
    .set("X-API-Key", headers.key)
    .set("Authorization", `Bearer ${token}`)
    .set("X-Timestamp", String(headers.timestamp))
    .set("X-Event-Id", headers.eventId)
    .set("X-Signature", signature)
    .send(body);
}

describe("S2S-05 signed receipt", () => {
  it("accepts the published raw-wire fixture and records one receipt", async () => {
    const { api, applyPaymentResult } = setup();
    const response = await send(api, fixtureBody, { signature: "sha256=229e7e0652cdfa7c77216e681b01c20b3a7acd861262a6703e936b675f9ad4ef" });
    expect(response.status).toBe(204);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(applyPaymentResult).toHaveBeenCalledTimes(1);
    expect(await db("core_inbox_events").where({ event_id: JSON.parse(fixtureBody).eventId }).first())
      .toMatchObject({ sender_service: "payment-service", response_status: 204 });
  });

  it.each([
    ["wrong API key", { key: "incorrect-test-key" }],
    ["wrong audience", { audience: "payment-service" }],
    ["wrong scope", { scope: "payment:read" }],
    ["oversized token lifetime", { ttl: 61 }],
    ["wrong signature", { signature: `sha256=${"0".repeat(64)}` }],
    ["stale timestamp", { timestamp: fixtureTime - 301 }],
    ["future timestamp", { timestamp: fixtureTime + 301 }],
  ])("rejects %s before processing", async (_name, overrides) => {
    const { api, applyPaymentResult } = setup();
    const response = await send(api, eventBody(), overrides);
    expect(response.status).toBe(401);
    expect(response.body.code).toBe("AUTH_UNAUTHORIZED");
    expect(applyPaymentResult).not.toHaveBeenCalled();
  });

  it.each([
    ["missing collected amount on success", { amountCollectedVnd: null }, {}],
    ["collected amount on failure", { outcome: "failed" }, {}],
    ["header and body event IDs differ", {}, { eventId: randomUUID() }],
  ])("rejects invalid result fields when %s", async (_name, fields, overrides) => {
    const { api, applyPaymentResult } = setup();
    const response = await send(api, eventBody(fields), overrides);
    expect(response.status).toBe(422);
    expect(response.body.code).toBe("VALIDATION_ERROR");
    expect(applyPaymentResult).not.toHaveBeenCalled();
  });

  it("replays a committed receipt after an unobserved acknowledgement and rechecks auth", async () => {
    const { api, applyPaymentResult } = setup();
    const body = eventBody();
    await send(api, body);
    await send(api, body, { timestamp: fixtureTime + 1 }).then((response) => expect(response.status).toBe(204));
    await send(api, body, { key: "wrong-key" }).then((response) => expect(response.status).toBe(401));
    await send(api, `${body}\n`).then((response) => {
      expect(response.status).toBe(409);
      expect(response.body.code).toBe("CONFLICT");
    });
    expect(applyPaymentResult).toHaveBeenCalledTimes(1);
  });

  it("serializes simultaneous receipts for the same authenticated body", async () => {
    const { api, applyPaymentResult } = setup();
    const body = eventBody();
    const responses = await Promise.all([send(api, body), send(api, body)]);
    expect(responses.map((response) => response.status)).toEqual([204, 204]);
    expect(applyPaymentResult).toHaveBeenCalledTimes(1);
  });

  it("retries a receipt after its business transaction rolls back", async () => {
    const { api, applyPaymentResult } = setup();
    const body = eventBody();
    applyPaymentResult.mockImplementationOnce(async (tx, event) => {
      await tx("test_payment_event_effects").insert({ event_id: event.eventId });
      throw new Error("fixture disposition failed");
    });
    expect((await send(api, body)).status).toBe(500);
    expect((await send(api, body)).status).toBe(204);
    expect(applyPaymentResult).toHaveBeenCalledTimes(2);
  });
});
