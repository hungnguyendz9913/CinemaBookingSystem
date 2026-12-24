import { generateKeyPairSync, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { parseEnv } from "../../src/config/env.js";
import { createPaymentClient } from "../../src/services/payment-client.js";

const config = parseEnv({
  NODE_ENV: "test",
  CORE_DATABASE_URL: "postgresql://postgres:test@localhost/core_test",
  APP_ORIGIN: "http://localhost:3000",
  CORS_ALLOWED_ORIGINS: "http://localhost:3000",
  JWT_ACCESS_SECRET: "1".repeat(48),
  REFRESH_TOKEN_PEPPER: "2".repeat(48),
  RATE_LIMIT_HMAC_KEY: "3".repeat(48),
  OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
  S2S_ED25519_PRIVATE_KEY: generateKeyPairSync("ed25519")
    .privateKey.export({ type: "pkcs8", format: "der" })
    .toString("base64"),
  NOTIFICATION_SERVICE_URL: "http://notification:4002",
  NOTIFICATION_S2S_API_KEY: "4".repeat(32),
  PAYMENT_SERVICE_URL: "http://payment:4001",
  PAYMENT_S2S_API_KEY: "5".repeat(32),
});
const command = {
  operationId: randomUUID(),
  bookingId: randomUUID(),
  amountVnd: 90000,
  mode: /** @type {const} */ ("simulated"),
  expiresAt: "2030-05-01T00:00:00.000Z",
};

it.each([
  [408, "retry"],
  [429, "retry"],
  [503, "retry"],
  [400, "terminal"],
  [401, "terminal"],
  [403, "terminal"],
  [409, "terminal"],
  [422, "terminal"],
])("classifies Payment HTTP %d for initiation as %s", async (status, kind) => {
  const fetchImpl = vi
    .fn()
    .mockResolvedValue(new Response("test", { status: Number(status) }));
  const result = await createPaymentClient(config, fetchImpl).submit(
    command,
    randomUUID(),
  );
  expect(result).toMatchObject({ kind, code: `http_${status}` });
});

it("uses Retry-After for a rejected initiation", async () => {
  const fetchImpl = vi
    .fn()
    .mockResolvedValue(
      new Response(null, { status: 429, headers: { "Retry-After": "20" } }),
    );
  expect(
    await createPaymentClient(config, fetchImpl).submit(command, randomUUID()),
  ).toMatchObject({ kind: "retry", retryAfter: 20 });
});

it("preserves an unknown lookup and rejects an invalid success payload", async () => {
  const fetchImpl = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(
      Response.json({ status: "succeeded" }, { status: 200 }),
    );
  const client = createPaymentClient(config, fetchImpl);
  expect(await client.lookup(command.operationId, randomUUID())).toEqual({
    kind: "missing",
  });
  expect(await client.lookup(command.operationId, randomUUID())).toEqual({
    kind: "retry",
    code: "invalid_execution",
  });
});

it("aborts a slow request without inferring an outcome", async () => {
  const fetchImpl = vi.fn(async (_url, options) => {
    await delay(100, undefined, { signal: options.signal });
    return new Response(null, { status: 500 });
  });
  expect(
    await createPaymentClient(config, fetchImpl, 25).submit(
      command,
      randomUUID(),
    ),
  ).toEqual({ kind: "retry", code: "http_timeout" });
});
