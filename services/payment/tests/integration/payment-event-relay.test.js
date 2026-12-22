import { createHash, createHmac, generateKeyPairSync, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { jwtVerify } from "jose";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../../src/db/knex.js";
import { startServer } from "../../src/server.js";

const db = createDb(process.env.PAYMENT_DATABASE_URL);
const keys = generateKeyPairSync("ed25519");
const apiKey = "test-event-relay-api-key-only";
const hmacKey = "test-event-relay-hmac-key-only";
const servers = [];
const peers = [];

/** @param {import('node:http').Server} server */
async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing TCP address");
  return address.port;
}

/** @param {(res: import('node:http').ServerResponse, count: number) => void} reply */
async function peer(reply) {
  const calls = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({ body: Buffer.concat(chunks), headers: req.headers, url: req.url });
    reply(res, calls.length);
  });
  const port = await listen(server);
  peers.push(server);
  return { url: `http://127.0.0.1:${port}`, calls };
}

/** @param {string} coreUrl */
async function start(coreUrl) {
  const probe = createServer();
  const port = await listen(probe);
  await new Promise((done) => probe.close(done));
  const service = startServer({
    NODE_ENV: "test",
    PORT: String(port),
    PAYMENT_DATABASE_URL: process.env.PAYMENT_DATABASE_URL,
    CORE_S2S_ED25519_PUBLIC_KEY: keys.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    CORE_PAYMENT_API_KEY_HASH: createHash("sha256").update("test-inbound-key").digest("hex"),
    CORE_WEBHOOK_URL: coreUrl,
    CORE_PAYMENT_EVENTS_API_KEY: apiKey,
    CORE_WEBHOOK_HMAC_SECRET: hmacKey,
    PAYMENT_EVENTS_SIGNING_KEY: keys.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
    LOG_LEVEL: "silent",
  });
  servers.push(service);
  await once(service.server, "listening");
  return service;
}

async function seed(attempts = 0) {
  const id = randomUUID();
  const payment = await db("payments").insert({
    id,
    operation_id: randomUUID(),
    booking_id: randomUUID(),
    request_id: id,
    expires_at: new Date(Date.now() - 60_000),
    amount_vnd: 90000,
    collected_amount_vnd: 90000,
    success_source: "simulated",
    execution_mode: "simulated",
    attempt_status: "succeeded",
  }).returning("*");
  const eventId = randomUUID();
  await db("payment_outbox_events").insert({
    event_id: eventId,
    payment_id: id,
    event_type: "payment_attempt_result",
    request_id: id,
    payload: {
      type: "payment_attempt_result", eventId, paymentId: id,
      operationId: payment[0].operation_id, bookingId: payment[0].booking_id,
      occurredAt: new Date().toISOString(), outcome: "succeeded",
      amountCollectedVnd: 90000, evidenceSource: "simulated",
    },
    attempts,
  });
  return eventId;
}

/** @param {string} id */
function row(id) {
  return db("payment_outbox_events").where({ event_id: id }).first();
}

beforeAll(async () => { await db.migrate.latest(); });
afterEach(async () => {
  for (const server of peers.splice(0)) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
  for (const service of servers.splice(0)) await service.shutdown();
  await db("payment_outbox_events").delete();
  await db("payments").delete();
});
afterAll(async () => { await db.destroy(); });

describe("Payment result relay", () => {
  it("redelivers a stored compensation result with the exact bytes after a lost ACK", async () => {
    const id = await seed();
    const pending = await row(id);
    const completedAt = new Date().toISOString();
    const { bookingId, paymentId } = pending.payload;
    const payload = { type: "payment_compensation_result", eventId: id, operationId: randomUUID(),
      paymentId, bookingId, kind: "reversal", status: "completed", occurredAt: completedAt, completedAt };
    const wire = Buffer.from(JSON.stringify(payload, null, 2));
    await db("payment_outbox_events").where({ event_id: id }).update({
      event_type: payload.type, payload, wire_body: wire,
    });
    const core = await peer((res, count) => count === 1 ? res.destroy() : res.writeHead(204).end());
    const first = await start(core.url);
    await expect.poll(async () => (await row(id)).attempts, { timeout: 1500 }).toBe(1);
    await first.shutdown();
    await db("payment_outbox_events").where({ event_id: id }).update({ next_retry_at: new Date(0) });
    await start(core.url);
    await expect.poll(async () => (await row(id)).status, { timeout: 1500 }).toBe("delivered");
    expect(core.calls.map((call) => call.body)).toEqual([wire, wire]);
  });
  it("delivers a pre-change success after cutoff with the approved service proof", async () => {
    const id = await seed();
    const core = await peer((res) => res.writeHead(204).end());
    await start(core.url);
    await expect.poll(async () => (await row(id)).status, { timeout: 1500 }).toBe("delivered");
    const [call] = core.calls;
    expect(call.url).toBe("/api/v1/internal/payment-events");
    expect(call.headers["x-event-id"]).toBe(id);
    expect(call.headers["x-api-key"]).toBe(apiKey);
    expect(call.headers["x-signature"]).toBe(`sha256=${createHmac("sha256", hmacKey)
      .update(`${call.headers["x-timestamp"]}\n${id}\n`).update(call.body).digest("hex")}`);
    const verified = await jwtVerify(String(call.headers.authorization).slice(7), keys.publicKey, {
      algorithms: ["EdDSA"], issuer: "payment-service", audience: "core-service",
    });
    expect(verified.payload.scope).toBe("payment-events:write");
  });

  it("retries a lost response after restart with the same body and fresh credentials", async () => {
    const id = await seed();
    const core = await peer((res, count) => count === 1 ? res.destroy() : res.writeHead(204).end());
    const first = await start(core.url);
    await expect.poll(async () => {
      const event = await row(id);
      return [event.status, event.attempts];
    }, { timeout: 1600 }).toEqual(["pending", 1]);
    await first.shutdown();
    await db("payment_outbox_events").where({ event_id: id }).update({ next_retry_at: new Date(0) });
    await start(core.url);
    await expect.poll(async () => (await row(id)).status, { timeout: 1500 }).toBe("delivered");
    expect(core.calls).toHaveLength(2);
    expect(core.calls[1].body).toEqual(core.calls[0].body);
    expect(core.calls[1].headers.authorization).not.toBe(core.calls[0].headers.authorization);
    expect((await row(id)).attempts).toBe(2);
  });

  it("honors a transient Retry-After delay", async () => {
    const id = await seed();
    const core = await peer((res) => res.writeHead(429, { "Retry-After": "120" }).end());
    await start(core.url);
    await expect.poll(async () => {
      const event = await row(id);
      return [event.status, event.attempts];
    }, { timeout: 1500 }).toEqual(["pending", 1]);
    const { rows: [timing] } = await db.raw(
      "SELECT EXTRACT(EPOCH FROM next_retry_at - clock_timestamp()) AS seconds FROM payment_outbox_events WHERE event_id = ?",
      [id],
    );
    expect(Number(timing.seconds)).toBeGreaterThan(118);
  });

  it.each([[409, 0], [503, 5]])("retains a terminal result after HTTP %d on attempt base %d", async (status, attempts) => {
    const id = await seed(attempts);
    const core = await peer((res) => res.writeHead(status).end());
    await start(core.url);
    await expect.poll(async () => (await row(id)).status, { timeout: 1500 }).toBe("failed_terminal");
    expect((await row(id)).attempts).toBe(attempts + 1);
    expect((await row(id)).payload.eventId).toBe(id);
  });

  it("does not let an expired worker overwrite the replacement claim", async () => {
    const id = await seed();
    /** @type {import('node:http').ServerResponse[]} */
    const outstanding = [];
    const core = await peer((res, count) => {
      if (count === 1) outstanding.push(res);
      else res.writeHead(204).end();
    });
    const first = await start(core.url);
    await expect.poll(() => core.calls.length, { timeout: 1500 }).toBe(1);
    await db("payment_outbox_events").where({ event_id: id }).update({ locked_until: new Date(0) });
    await start(core.url);
    await expect.poll(async () => (await row(id)).status, { timeout: 1500 }).toBe("delivered");
    outstanding[0].writeHead(409).end();
    await first.shutdown();
    expect(await row(id)).toMatchObject({ status: "delivered", attempts: 2 });
  });
});
