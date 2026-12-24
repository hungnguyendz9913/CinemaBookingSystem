import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { processPendingExecution } from "../../src/services/executions.js";

const api = "/api/v1/internal/payment-attempts";
const apiKey = randomUUID();
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const config = {
  CORE_PAYMENT_API_KEY_HASH: createHash("sha256").update(apiKey).digest("hex"),
  CORE_S2S_ED25519_PUBLIC_KEY: publicKey
    .export({ type: "spki", format: "der" })
    .toString("base64"),
  JSON_BODY_LIMIT: "100kb",
};
const logger = createLogger({ level: "silent" });
const command = () => ({
  operationId: randomUUID(),
  bookingId: randomUUID(),
  amountVnd: 90_000,
  mode: "simulated",
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
});

async function proof(
  scope = "payment:write",
  audience = "payment-service",
  ttl = 60,
) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ scope })
    .setProtectedHeader({ alg: "EdDSA" })
    .setIssuer("core-service")
    .setAudience(audience)
    .setIssuedAt(now)
    .setExpirationTime(now + ttl)
    .sign(privateKey);
}

async function headers(
  scope = "payment:write",
  audience = "payment-service",
  ttl = 60,
) {
  return {
    Authorization: `Bearer ${await proof(scope, audience, ttl)}`,
    "X-API-Key": apiKey,
    "X-Request-Id": randomUUID(),
  };
}

describe("Payment Service", () => {
  /** @type {ReturnType<typeof createDb>} */
  let db;
  /** @type {ReturnType<typeof createApp>} */
  let app;
  beforeAll(async () => {
    db = createDb(process.env.PAYMENT_DATABASE_URL);
    await db.migrate.latest();
    app = createApp({ db, config, logger });
  });
  afterAll(async () => {
    await db?.destroy();
  });
  afterEach(async () => {
    await db("payment_outbox_events").delete();
    await db("payment_inbox_events").delete();
    await db("payments").delete();
  });

  it("reports its own DB readiness and installs the three Payment tables", async () => {
    await request(app).get("/health").expect(200);
    for (const table of [
      "payments",
      "payment_inbox_events",
      "payment_outbox_events",
    ])
      expect(await db.schema.hasTable(table)).toBe(true);
  });

  it.each([["refund", "user_cancellation"], ["reversal", "late_payment"]])(
    "accepts a single %s and reconciles replay by operation",
    async (kind, reason) => {
      const attempt = command();
      const auth = await headers();
      const read = await headers("payment:read");
      const { body: charge } = await request(app).post(api).set(auth).send(attempt).expect(202);
      const path = "/api/v1/internal/payment-compensations";
      const input = {
        operationId: randomUUID(), bookingId: attempt.bookingId, paymentId: charge.paymentId,
        amountVnd: attempt.amountVnd, kind, reason,
      };
      /** @param {typeof input} [payload] @param {Record<string, string>} [credentials] */
      const post = (payload = input, credentials = auth) => request(app).post(path).set(credentials).send(payload);
      const get = (operationId = input.operationId, credentials = read) => request(app).get(`${path}/${operationId}`).set(credentials);
      await post().expect(409);
      await processPendingExecution(db);
      /** @type {[typeof input, number][]} */
      const invalidCommands = [
        [{ ...input, amountVnd: -1 }, 422],
        [{ ...input, paymentId: randomUUID() }, 404],
        [{ ...input, bookingId: randomUUID() }, 409],
        [{ ...input, amountVnd: 1 }, 409],
        [{ ...input, kind: kind === "refund" ? "reversal" : "refund" }, 409],
        [{ ...input, operationId: attempt.operationId }, 409],
      ];
      for (const [payload, status] of invalidCommands) await post(payload).expect(status);
      await post(input, {}).expect(401);
      await post(input, read).expect(403);
      await request(app).post(path).set(auth).type("json").send("{").expect(400);
      const expected = { ...input, status: "required", completedAt: null };
      const results = await Promise.all([post(), post(), post({ ...input, operationId: randomUUID() })]);
      expect(results.filter((result) => result.status === 202).length).toBeGreaterThan(0);
      expect(results.filter((result) => result.status === 409).length).toBeGreaterThan(0);
      const accepted = results.find((result) => result.status === 202).body;
      expect(accepted).toEqual({ ...expected, operationId: accepted.operationId });
      await post(accepted.operationId === input.operationId ? input : { ...input, operationId: accepted.operationId })
        .expect(202, accepted);
      await post({ ...input, operationId: accepted.operationId, amountVnd: 1 }).expect(409);
      await get(accepted.operationId).expect(200, accepted);
      await get(accepted.operationId, auth).expect(403);
      await get(randomUUID()).expect(404);
      const { body: documentation } = await request(app).get("/openapi.json").expect(200);
      expect(documentation.paths[path].post.operationId).toBe("S2S-03");
      expect(documentation.paths[`${path}/{operationId}`].get.operationId).toBe("S2S-04");
    },
  );

  it("reports 503 without database credentials when the database is unavailable", async () => {
    const unreachable = /** @type {typeof db} */ (
      /** @type {unknown} */ ({
        raw: async () => {
          throw Error("private-db");
        },
      })
    );
    const result = await request(createApp({ db: unreachable, config, logger }))
      .get("/health")
      .expect(503);
    expect(result.text).not.toContain("private-db");
  });

  it("stays unready until the full Payment schema is installed", async () => {
    const trx = await db.transaction();
    try {
      await trx.schema.dropTable("payment_outbox_events");
      await request(createApp({ db: trx, config, logger }))
        .get("/health")
        .expect(503);
    } finally {
      await trx.rollback();
    }
  });

  it("enforces money, execution state and scoped replay constraints in PostgreSQL", async () => {
    const attempt = {
      operation_id: randomUUID(),
      booking_id: randomUUID(),
      request_id: randomUUID(),
      expires_at: command().expiresAt,
      amount_vnd: 90_000,
      execution_mode: "simulated",
    };
    for (const fields of [
      { amount_vnd: -1 },
      { attempt_status: "unknown" },
      {
        attempt_status: "succeeded",
        collected_amount_vnd: 1,
        success_source: "simulated",
      },
    ]) {
      await expect(
        db("payments").insert({ ...attempt, ...fields }),
      ).rejects.toMatchObject({ code: "23514" });
    }
    const inbox = {
      sender_service: "core-service",
      operation_id: attempt.operation_id,
      payload_digest: "test-digest",
    };
    await db("payment_inbox_events").insert(inbox);
    await expect(
      db("payment_inbox_events").insert(inbox),
    ).rejects.toMatchObject({ code: "23505" });
  });

  it.each([
    ["payment:write", "core-service", 60, 401],
    ["payment:write", "payment-service", 61, 401],
    ["payment:write", "payment-service", -1, 401],
    ["payment:read", "payment-service", 60, 403],
  ])(
    "rejects inadequate service authorization",
    async (scope, audience, ttl, status) => {
      await request(app)
        .post(api)
        .set(await headers(String(scope), String(audience), Number(ttl)))
        .send(command())
        .expect(Number(status));
    },
  );

  it("reports invalid amounts and unsupported mode without an execution", async () => {
    for (const fields of [
      { amountVnd: 1.5 },
      { amountVnd: -1 },
      { amountVnd: Number.MAX_SAFE_INTEGER + 1 },
      { mode: "vnpay_sandbox" },
      { bookingId: undefined },
    ]) {
      const input = { ...command(), ...fields };
      const { body } = await request(app)
        .post(api)
        .set(await headers())
        .send(input)
        .expect(422);
      expect(body.code).toBe("VALIDATION_ERROR");
      expect(
        await db("payments").where({ operation_id: input.operationId }),
      ).toEqual([]);
    }
  });

  it("rejects a missing request ID, invalid credentials or malformed JSON with the documented envelope", async () => {
    const input = command();
    const credentials = await headers();
    const { "X-Request-Id": requestId, ...withoutRequestId } = credentials;
    const missing = await request(app)
      .post(api)
      .set(withoutRequestId)
      .send(input)
      .expect(400);
    expect(missing.body.code).toBe("BAD_REQUEST");
    expect(missing.headers["x-request-id"]).toBe(missing.body.requestId);
    const invalid = await request(app)
      .post(api)
      .set({ ...credentials, "X-API-Key": "invalid-test-key" })
      .send(input)
      .expect(401);
    expect(invalid.headers["www-authenticate"]).toBe("Bearer");
    expect(invalid.text).not.toContain("invalid-test-key");
    const malformed = await request(app)
      .post(api)
      .set(credentials)
      .type("json")
      .send("{")
      .expect(400);
    expect(malformed.body.requestId).toBe(requestId);
    expect(malformed.headers["cache-control"]).toBe("no-store");
  });

  it("returns one durable execution on concurrent retry, changed input and a fresh app lookup", async () => {
    const input = command();
    /** @param {Record<string, unknown>} [payload] */
    const submit = async (payload = input) =>
      request(app)
        .post(api)
        .set(await headers())
        .send(payload);
    const results = await Promise.all([submit(), submit()]);
    for (const result of results) expect(result.status).toBe(202);
    const expected = {
      ...input,
      paymentId: results[0].body.paymentId,
      status: "pending",
      redirectUrl: null,
      amountCollectedVnd: null,
      evidenceSource: null,
    };
    expect(results[0].body).toEqual(expected);
    expect(results[1].body).toEqual(expected);
    expect(
      await db("payments").where({ operation_id: input.operationId }),
    ).toHaveLength(1);
    const equivalent = {
      ...input,
      operationId: input.operationId.toUpperCase(),
      expiresAt: input.expiresAt.replace("Z", "+00:00"),
    };
    expect((await submit(equivalent)).body).toEqual(expected);
    expect((await submit({ ...input, amountVnd: 1 })).status).toBe(409);
    await request(app)
      .post(api)
      .set(await headers("payment:read"))
      .send(input)
      .expect(403);
    const restarted = createApp({ db, config, logger });
    await request(restarted)
      .get(`${api}/by-operation/${input.operationId}`)
      .set(await headers())
      .expect(403);
    const lookup = await request(restarted)
      .get(`${api}/by-operation/${input.operationId}`)
      .set(await headers("payment:read"))
      .expect(200);
    expect(lookup.body).toEqual(expected);
    await request(restarted)
      .get(`${api}/by-operation/${randomUUID()}`)
      .set(await headers("payment:read"))
      .expect(404);
    await db("payment_inbox_events")
      .where({ operation_id: input.operationId })
      .update({ sender_service: "unrelated-test-service" });
    await request(restarted)
      .get(`${api}/by-operation/${input.operationId}`)
      .set(await headers("payment:read"))
      .expect(404);
  });

  it("rejects an expired fresh command and retains the recorded attempt on an expired replay", async () => {
    const expired = { ...command(), expiresAt: "2000-01-01T00:00:00.000Z" };
    await request(app)
      .post(api)
      .set(await headers())
      .send(expired)
      .expect(422);
    expect(
      await db("payment_inbox_events").where({
        operation_id: expired.operationId,
      }),
    ).toEqual([]);
    expect(
      await db("payments").where({ operation_id: expired.operationId }),
    ).toEqual([]);
    const input = command();
    const first = await request(app)
      .post(api)
      .set(await headers())
      .send(input)
      .expect(202);
    // Advance the service clock while keeping the command and its digest unchanged.
    const futureApp = createApp({
      db,
      config,
      logger,
      clock: () => new Date(input.expiresAt),
    });
    await request(futureApp)
      .post(api)
      .set(await headers())
      .send({ ...input, operationId: randomUUID() })
      .expect(422);
    const replay = await request(futureApp)
      .post(api)
      .set(await headers())
      .send(input)
      .expect(202);
    expect(replay.body).toEqual(first.body);
    await processPendingExecution(db, {
      clock: () => new Date(input.expiresAt),
    });
    const finalReplay = await request(futureApp)
      .post(api)
      .set(await headers())
      .send(input)
      .expect(202);
    expect(finalReplay.body).toEqual({ ...first.body, status: "failed" });
  });

  it.each(["succeeded", "failed", "expired"])(
    "records one durable result and event for %s",
    async (scenario) => {
      const input = command();
      const { body: accepted } = await request(app)
        .post(api)
        .set(await headers())
        .send(input)
        .expect(202);
      const expired = scenario === "expired";
      /** @type {"succeeded" | "failed"} */
      const expected = scenario === "succeeded" ? "succeeded" : "failed";
      const clock = expired ? () => new Date(input.expiresAt) : undefined;
      const simulate = () =>
        expired ? /** @type {const} */ ("succeeded") : expected;

      await Promise.all([
        processPendingExecution(db, { simulate, clock }),
        processPendingExecution(db, { simulate, clock }),
      ]);

      const restarted = createApp({ db, config, logger });
      const { body } = await request(restarted)
        .get(`${api}/by-operation/${input.operationId}`)
        .set(await headers("payment:read"))
        .expect(200);
      const amountCollectedVnd =
        expected === "succeeded" ? input.amountVnd : null;
      expect(body).toMatchObject({
        paymentId: accepted.paymentId,
        status: expected,
        amountCollectedVnd,
      });
      const events = await db("payment_outbox_events").where({
        payment_id: accepted.paymentId,
      });
      expect(events).toHaveLength(1);
      expect(events[0].payload).toMatchObject({
        type: "payment_attempt_result",
        outcome: expected,
        evidenceSource: "simulated",
        amountCollectedVnd,
        eventId: events[0].event_id,
        bookingId: input.bookingId,
        operationId: input.operationId,
        paymentId: accepted.paymentId,
      });
    },
  );

  it("rolls back the outcome if the event cannot be persisted and recovers on retry", async () => {
    const { body } = await request(app)
      .post(api)
      .set(await headers())
      .send(command())
      .expect(202);
    await db.raw(
      "ALTER TABLE payment_outbox_events ADD CONSTRAINT reject_test_event CHECK (false)",
    );
    try {
      await expect(processPendingExecution(db)).rejects.toMatchObject({
        code: "23514",
      });
      expect(
        (await db("payments").where({ id: body.paymentId }).first())
          .attempt_status,
      ).toBe("pending");
    } finally {
      await db.raw(
        "ALTER TABLE payment_outbox_events DROP CONSTRAINT reject_test_event",
      );
    }
    await processPendingExecution(db);
    expect(
      (await db("payments").where({ id: body.paymentId }).first())
        .attempt_status,
    ).toBe("succeeded");
    expect(
      await db("payment_outbox_events").where({ payment_id: body.paymentId }),
    ).toHaveLength(1);
  });

  it("publishes OpenAPI with both private routes and both authentication schemes", async () => {
    const input = command();
    const { body } = await request(app).get("/openapi.json").expect(200);
    expect(body.openapi).toMatch(/^3\.1\./);
    const post = body.paths[api].post;
    const get = body.paths[`${api}/by-operation/{operationId}`].get;
    for (const [operation, operationId, status] of [
      [post, "S2S-01", 202],
      [get, "S2S-02", 200],
    ]) {
      expect(operation.operationId).toBe(operationId);
      expect(operation.security).toEqual([
        { ApiKeyAuth: [], ServiceBearerAuth: [] },
      ]);
      expect(operation.parameters).toContainEqual(
        expect.objectContaining({
          name: "X-Request-Id",
          in: "header",
          required: true,
        }),
      );
      const fields = body.components.schemas.PaymentExecution.required;
      const example =
        operation.responses[status].content["application/json"].example;
      expect(Object.keys(example).sort()).toEqual([...fields].sort());
    }
    expect(get.parameters).toContainEqual(
      expect.objectContaining({
        name: "operationId",
        in: "path",
        required: true,
      }),
    );
    await request(app)
      .post(api)
      .set(await headers())
      .send(input)
      .expect(202);
    const conflict = await request(app)
      .post(api)
      .set(await headers())
      .send({ ...input, amountVnd: 1 })
      .expect(409);
    const missing = await request(app)
      .get(`${api}/by-operation/${randomUUID()}`)
      .set(await headers("payment:read"))
      .expect(404);
    for (const [status, actual, operation] of [
      [409, conflict.body, post],
      [404, missing.body, get],
    ]) {
      const example =
        operation.responses[status].content["application/json"].example;
      expect(actual).toEqual({ ...example, requestId: expect.any(String) });
    }
  });
});
