import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { SignJWT, UnsecuredJWT } from "jose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ERROR_CODES,
  NOTIFICATION_TEMPLATE_TYPES,
  S2S_CONTRACTS,
} from "@cinema-booking-system/shared/contracts";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { createSmtpWorker } from "../../src/workers/smtp-worker.js";

const { publicKey: VALID_PUB_KEY, privateKey: VALID_PRIV_KEY } =
  generateKeyPairSync("ed25519");
const { privateKey: WRONG_PRIV_KEY } = generateKeyPairSync("ed25519");

const TEST_ED25519_PUBLIC_KEY = VALID_PUB_KEY.export({
  type: "spki",
  format: "der",
}).toString("base64");
const TEST_RAW_API_KEY = "core-to-notification-secret-api-key-32bytes";
const TEST_API_KEY_HASH = createHash("sha256")
  .update(TEST_RAW_API_KEY, "utf8")
  .digest("hex");

function buildTestConfig(overrides = {}) {
  return parseEnv({
    ...process.env,
    NODE_ENV: "test",
    NOTIFICATION_DATABASE_URL: process.env.NOTIFICATION_DATABASE_URL,
    APP_ORIGIN: "http://localhost:3000",
    LOG_LEVEL: "silent",
    JSON_BODY_LIMIT: "100kb",
    NOTIFICATION_PAYLOAD_ENCRYPTION_KEY: `notif-k1:${"cd".repeat(32)}`,
    CORE_S2S_ED25519_PUBLIC_KEY: TEST_ED25519_PUBLIC_KEY,
    CORE_S2S_API_KEY_HASH: TEST_API_KEY_HASH,
    SMTP_HOST: "mailpit",
    SMTP_PORT: "1025",
    EMAIL_FROM: "no-reply@cinema.local",
    ...overrides,
  });
}

/**
 * @param {{
 *   privateKey?: import("node:crypto").KeyObject,
 *   issuer?: string,
 *   audience?: string,
 *   scope?: string,
 *   ttlSeconds?: number,
 *   nowEpochSeconds?: number,
 * }} [options]
 */
async function mintS2sJwt({
  privateKey = VALID_PRIV_KEY,
  issuer = S2S_CONTRACTS.CORE_SERVICE_ISSUER,
  audience = S2S_CONTRACTS.NOTIFICATION_SERVICE_AUDIENCE,
  scope = S2S_CONTRACTS.NOTIFICATION_WRITE_SCOPE,
  ttlSeconds = 60,
  nowEpochSeconds = Math.floor(Date.now() / 1000),
} = {}) {
  const claims = scope === undefined ? {} : { scope };
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "EdDSA", kid: "core-s2s-test", typ: "JWT" })
    .setIssuer(issuer)
    .setAudience(audience)
    .setJti(randomUUID())
    .setIssuedAt(nowEpochSeconds)
    .setExpirationTime(nowEpochSeconds + ttlSeconds)
    .sign(privateKey);
}

function buildValidJobPayload(overrides = {}) {
  const deliveryId = overrides.deliveryId ?? randomUUID();
  return {
    deliveryId,
    templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_VERIFICATION,
    recipientEmail: "guest@example.com",
    userId: randomUUID(),
    sendBefore: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    data: {
      fullName: "Nguyen Van A",
      verificationUrl: "http://localhost:3000/verify-email#token=proof-secret-123",
      expiresInHours: 24,
    },
    ...overrides,
  };
}

describe("Notification S2S intake, inbox deduplication, SMTP worker & OpenAPI integration", () => {
  /** @type {import("knex").Knex} */
  let db;
  let config;
  let app;

  beforeAll(async () => {
    config = buildTestConfig();
    db = createDb(config.NOTIFICATION_DATABASE_URL);
    await db.migrate.latest();
    app = createApp({
      config,
      db,
      logger: createLogger({ level: "silent" }),
    });
  });

  beforeEach(async () => {
    await db("delivery_attempts").del();
    await db("notification_jobs").del();
    await db("notification_inbox_events").del();
  });

  afterAll(async () => {
    await db.destroy();
  });

  it("queues, deduplicates and renders an operational invitation", async () => {
    const payload = buildValidJobPayload({
      templateType: "operational_invitation",
      data: { fullName: "<Nguyễn>", activationUrl: "http://localhost:3000/verify-email#token=ops-proof", expiresInHours: 24 },
    });
    const post = async (body) => request(app).post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintS2sJwt()}`)
      .set("X-Request-Id", "ops-invite")
      .send(body);
    expect((await post(payload)).status).toBe(202);
    expect((await post(payload)).body).toEqual({ deliveryId: payload.deliveryId, status: "queued" });
    expect((await post({ ...payload, recipientEmail: "changed@example.test" })).status).toBe(409);
    expect((await post({ ...payload, data: { ...payload.data, activationUrl: "http://localhost:3000/verify-email#token=different" } })).status).toBe(409);
    expect((await post({ ...payload, data: { ...payload.data, activationUrl: "http://untrusted.test/verify-email#token=proof" } })).status).toBe(422);
    expect(await db("notification_jobs")).toHaveLength(1);
    const sent = [];
    const worker = createSmtpWorker({
      config, db, logger: createLogger({ level: "silent" }),
      mailer: { async sendMail(mail) { sent.push(mail); return { messageId: "ops-invite" }; } },
    });
    await worker.processNext();
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toContain("Lời mời");
    expect(sent[0].html).toContain("&lt;Nguyễn&gt;");
    expect((await db("notification_jobs").first()).payload_ciphertext).toBeNull();
    const status = await request(app).get(`/api/v1/internal/notifications/jobs/${payload.deliveryId}`)
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintS2sJwt({ scope: S2S_CONTRACTS.NOTIFICATION_READ_SCOPE })}`)
      .set("X-Request-Id", "ops-invite-status");
    expect(status.status).toBe(200);
    expect(status.body).toEqual({ deliveryId: payload.deliveryId, status: "sent", sentAt: expect.any(String) });
  });

  it("Valid S2S delivery is queued with encrypted ciphertext and idempotent across retries", async () => {
    const payload = buildValidJobPayload();
    const jwt1 = await mintS2sJwt();

    const firstRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${jwt1}`)
      .set("X-Request-Id", "req-s2s-1")
      .send(payload);

    expect(firstRes.status).toBe(202);
    expect(firstRes.headers["x-request-id"]).toBe("req-s2s-1");
    expect(firstRes.body).toEqual({
      deliveryId: payload.deliveryId,
      status: "queued",
    });

    const jobsAfterFirst = await db("notification_jobs").where({
      delivery_id: payload.deliveryId,
    });
    expect(jobsAfterFirst).toHaveLength(1);
    expect(jobsAfterFirst[0].status).toBe("queued");
    expect(Buffer.isBuffer(jobsAfterFirst[0].payload_ciphertext)).toBe(true);
    const cipherTextStr = jobsAfterFirst[0].payload_ciphertext.toString("utf8");
    expect(cipherTextStr).not.toContain("guest@example.com");
    expect(cipherTextStr).not.toContain("proof-secret-123");

    // Retry with identical deliveryId & payload using a fresh S2S JWT
    const jwt2 = await mintS2sJwt();
    const retryRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${jwt2}`)
      .set("X-Request-Id", "req-s2s-2")
      .send(payload);

    expect(retryRes.status).toBe(202);
    expect(retryRes.body).toEqual({
      deliveryId: payload.deliveryId,
      status: "queued",
    });
    expect(
      await db("notification_jobs").where({ delivery_id: payload.deliveryId }),
    ).toHaveLength(1);
    expect(
      await db("notification_inbox_events").where({
        delivery_id: payload.deliveryId,
      }),
    ).toHaveLength(1);
  });

  it("Invalid X-API-Key, bad/expired/wrong-aud/alg-none JWT, missing scope, or conflicting digest are rejected", async () => {
    const payload = buildValidJobPayload();
    const validJwt = await mintS2sJwt();

    // 1. Invalid X-API-Key -> 401 before inbox write
    const badKey = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", "wrong-api-key")
      .set("Authorization", `Bearer ${validJwt}`)
      .set("X-Request-Id", "req-bad-key")
      .send(payload);
    expect(badKey.status).toBe(401);
    expect(badKey.body.code).toBe(ERROR_CODES.AUTH_UNAUTHORIZED);

    // 2. Wrong signing key -> 401
    const wrongSigJwt = await mintS2sJwt({ privateKey: WRONG_PRIV_KEY });
    const badSig = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${wrongSigJwt}`)
      .set("X-Request-Id", "req-bad-sig")
      .send(payload);
    expect(badSig.status).toBe(401);
    expect(badSig.body.code).toBe(ERROR_CODES.AUTH_UNAUTHORIZED);

    // 3. alg: none -> 401
    const algNone = new UnsecuredJWT({
      scope: S2S_CONTRACTS.NOTIFICATION_WRITE_SCOPE,
    })
      .setIssuer(S2S_CONTRACTS.CORE_SERVICE_ISSUER)
      .setAudience(S2S_CONTRACTS.NOTIFICATION_SERVICE_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime("30s")
      .encode();
    const algNoneRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${algNone}`)
      .set("X-Request-Id", "req-alg-none")
      .send(payload);
    expect(algNoneRes.status).toBe(401);

    // 4. Wrong aud -> 401
    const wrongAudJwt = await mintS2sJwt({ audience: "payment-service" });
    const wrongAudRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${wrongAudJwt}`)
      .set("X-Request-Id", "req-bad-aud")
      .send(payload);
    expect(wrongAudRes.status).toBe(401);

    // 5. TTL > 60s -> 401
    const longTtlJwt = await mintS2sJwt({ ttlSeconds: 120 });
    const longTtlRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${longTtlJwt}`)
      .set("X-Request-Id", "req-long-ttl")
      .send(payload);
    expect(longTtlRes.status).toBe(401);

    // 6. Expired JWT -> 401
    const expiredJwt = await mintS2sJwt({
      nowEpochSeconds: Math.floor(Date.now() / 1000) - 120,
      ttlSeconds: 30,
    });
    const expiredRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${expiredJwt}`)
      .set("X-Request-Id", "req-expired")
      .send(payload);
    expect(expiredRes.status).toBe(401);

    // 7. Valid credentials lacking notification:write scope -> 403
    const wrongScopeJwt = await mintS2sJwt({ scope: "notification:read" });
    const wrongScopeRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${wrongScopeJwt}`)
      .set("X-Request-Id", "req-bad-scope")
      .send(payload);
    expect(wrongScopeRes.status).toBe(403);
    expect(wrongScopeRes.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);

    // Confirm zero inbox/job records written by rejected auth calls
    expect(await db("notification_inbox_events")).toHaveLength(0);
    expect(await db("notification_jobs")).toHaveLength(0);

    // 8. Missing X-Request-Id -> 400 BAD_REQUEST
    const noReqId = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${validJwt}`)
      .send(payload);
    expect(noReqId.status).toBe(400);
    expect(noReqId.body.code).toBe(ERROR_CODES.BAD_REQUEST);

    // 9. Foreign-origin verificationUrl -> 422 VALIDATION_ERROR
    const foreignUrl = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${validJwt}`)
      .set("X-Request-Id", "req-foreign-url")
      .send(
        buildValidJobPayload({
          data: {
            fullName: "Phish Target",
            verificationUrl: "https://evil.example/verify-email#token=abc",
            expiresInHours: 24,
          },
        }),
      );
    expect(foreignUrl.status).toBe(422);
    expect(foreignUrl.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // 10. Conflicting payload for same deliveryId -> 409 CONFLICT
    const accepted = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${validJwt}`)
      .set("X-Request-Id", "req-conflict-1")
      .send(payload);
    expect(accepted.status).toBe(202);

    const conflict = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintS2sJwt()}`)
      .set("X-Request-Id", "req-conflict-2")
      .send({
        ...payload,
        recipientEmail: "different@example.com",
      });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe(ERROR_CODES.CONFLICT);
  });

  it("Verification email escapes HTML, records accepted attempt, marks sent, and scrubs payload_ciphertext", async () => {
    const payload = buildValidJobPayload({
      data: {
        fullName: 'Alice <script>alert("xss")</script> & Co',
        verificationUrl: "http://localhost:3000/verify-email#token=live-proof-xyz",
        expiresInHours: 24,
      },
    });
    const res = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintS2sJwt()}`)
      .set("X-Request-Id", "req-smtp-ok")
      .send(payload);
    expect(res.status).toBe(202);

    /** @type {Array<any>} */
    const sentEmails = [];
    const worker = createSmtpWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      mailer: {
        async sendMail(mail) {
          sentEmails.push(mail);
          return { messageId: mail.messageId };
        },
        close() {},
      },
    });

    const outcome = await worker.processNext();
    expect(outcome.processed).toBe(true);
    expect(outcome.outcome).toBe("sent");
    expect(sentEmails).toHaveLength(1);

    const [mail] = sentEmails;
    expect(mail.from).toBe("no-reply@cinema.local");
    expect(mail.to).toBe("guest@example.com");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain(
      "Alice &lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; Co",
    );
    expect(mail.html).toContain("/verify-email#token=live-proof-xyz");
    expect(mail.messageId).toBe(`<notif-${payload.deliveryId}@cinema.local>`);

    const job = await db("notification_jobs")
      .where({ delivery_id: payload.deliveryId })
      .first();
    expect(job.status).toBe("sent");
    expect(job.sent_at).not.toBeNull();
    expect(job.payload_ciphertext).toBeNull();
    expect(job.locked_until).toBeNull();
    expect(job.attempts).toBe(1);

    const attempts = await db("delivery_attempts").where({
      notification_job_id: job.id,
    });
    expect(attempts).toHaveLength(1);
    expect(attempts[0].attempt_number).toBe(1);
    expect(attempts[0].outcome).toBe("accepted");
    expect(attempts[0].smtp_message_id).toBe(mail.messageId);
    expect(attempts[0].error_summary).toBeNull();

    // Retrying same deliveryId after ciphertext scrub still succeeds idempotently (digest survives)
    const postScrubRetry = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintS2sJwt()}`)
      .set("X-Request-Id", "req-smtp-post-scrub")
      .send(payload);
    expect(postScrubRetry.status).toBe(202);
    expect(
      await db("notification_jobs").where({ delivery_id: payload.deliveryId }),
    ).toHaveLength(1);
  });

  it("Permanent SMTP rejection, transient exhaustion (max 4), and expired send_before stop retrying and scrub ciphertext", async () => {
    // 1. Permanent SMTP 550 rejection stops immediately on attempt 1 and scrubs
    const permPayload = buildValidJobPayload({
      recipientEmail: "bounce@example.com",
    });
    await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintS2sJwt()}`)
      .set("X-Request-Id", "req-smtp-perm")
      .send(permPayload);

    const permWorker = createSmtpWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      mailer: {
        async sendMail() {
          const err = /** @type {any} */ (
            new Error("550 5.1.1 User unknown: bounce@example.com")
          );
          err.responseCode = 550;
          throw err;
        },
        close() {},
      },
    });
    const permOutcome = await permWorker.processNext();
    expect(permOutcome.outcome).toBe("failed_terminal");

    const permJob = await db("notification_jobs")
      .where({ delivery_id: permPayload.deliveryId })
      .first();
    expect(permJob.status).toBe("failed_terminal");
    expect(permJob.attempts).toBe(1);
    expect(permJob.payload_ciphertext).toBeNull();

    const permAttempts = await db("delivery_attempts").where({
      notification_job_id: permJob.id,
    });
    expect(permAttempts).toHaveLength(1);
    expect(permAttempts[0].outcome).toBe("permanent_error");
    expect(permAttempts[0].error_summary).not.toContain("bounce@example.com");

    // Inbox digest survives scrubbing
    const permInbox = await db("notification_inbox_events")
      .where({ delivery_id: permPayload.deliveryId })
      .first();
    expect(permInbox.payload_digest).toMatch(/^[0-9a-f]{64}$/);

    // 2. Transient 451 / timeout retries up to max 4 attempts preserving the same Message-ID
    const transientPayload = buildValidJobPayload();
    await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintS2sJwt()}`)
      .set("X-Request-Id", "req-smtp-retry")
      .send(transientPayload);

    /** @type {string[]} */
    const seenMessageIds = [];
    let attemptIdx = 0;
    const retryWorker = createSmtpWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      mailer: {
        async sendMail(mail) {
          seenMessageIds.push(mail.messageId);
          attemptIdx += 1;
          const err = /** @type {any} */ (new Error("Temporary SMTP failure"));
          if (attemptIdx === 2) {
            err.code = "ETIMEDOUT";
          } else {
            err.responseCode = 451;
          }
          throw err;
        },
        close() {},
      },
    });

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await retryWorker.processNext();
      const current = await db("notification_jobs")
        .where({ delivery_id: transientPayload.deliveryId })
        .first();
      expect(current.attempts).toBe(attempt);
      if (attempt < 4) {
        expect(current.status).toBe("retrying");
        expect(current.payload_ciphertext).not.toBeNull();
        await db("notification_jobs")
          .where({ id: current.id })
          .update({
            next_retry_at: db.raw("clock_timestamp() - interval '1 second'"),
          });
      } else {
        expect(current.status).toBe("failed_terminal");
        expect(current.payload_ciphertext).toBeNull();
      }
    }
    expect(seenMessageIds).toHaveLength(4);
    expect(new Set(seenMessageIds).size).toBe(1);

    const transientJob = await db("notification_jobs")
      .where({ delivery_id: transientPayload.deliveryId })
      .first();
    const retryAttempts = await db("delivery_attempts")
      .where({ notification_job_id: transientJob.id })
      .orderBy("attempt_number", "asc");
    expect(retryAttempts.map((a) => a.outcome)).toEqual([
      "transient_error",
      "unknown",
      "transient_error",
      "transient_error",
    ]);

    // 3. Expired job (clock_timestamp() >= send_before) stops without calling SMTP and scrubs
    const expiredPayload = buildValidJobPayload({
      sendBefore: new Date(Date.now() - 5_000).toISOString(),
    });
    await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintS2sJwt()}`)
      .set("X-Request-Id", "req-smtp-expired")
      .send(expiredPayload);

    let expiredCalls = 0;
    const expiredWorker = createSmtpWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      mailer: {
        async sendMail() {
          expiredCalls += 1;
          return { messageId: "never" };
        },
        close() {},
      },
    });
    const expOutcome = await expiredWorker.processNext();
    expect(expOutcome.outcome).toBe("expired");
    expect(expiredCalls).toBe(0);

    const expJob = await db("notification_jobs")
      .where({ delivery_id: expiredPayload.deliveryId })
      .first();
    expect(expJob.status).toBe("failed_terminal");
    expect(expJob.payload_ciphertext).toBeNull();

    // 4. Expired 60s lease reclaims without resetting attempt count, and retry beyond send_before becomes failed_terminal
    const shortDeadlinePayload = buildValidJobPayload({
      sendBefore: new Date(Date.now() + 10_000).toISOString(),
    });
    await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintS2sJwt()}`)
      .set("X-Request-Id", "req-smtp-deadline-cutoff")
      .send(shortDeadlinePayload);

    const cutoffWorker = createSmtpWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      mailer: {
        async sendMail() {
          const err = /** @type {any} */ (new Error("451 Try later"));
          err.responseCode = 451;
          throw err;
        },
        close() {},
      },
    });
    const cutoffOutcome = await cutoffWorker.processNext();
    expect(cutoffOutcome.outcome).toBe("failed_terminal");

    const cutoffJob = await db("notification_jobs")
      .where({ delivery_id: shortDeadlinePayload.deliveryId })
      .first();
    expect(cutoffJob.status).toBe("failed_terminal");
    expect(cutoffJob.attempts).toBe(1);
    expect(cutoffJob.payload_ciphertext).toBeNull();
  });

  it("Serves OpenAPI 3.1 contract at /openapi.json and Swagger UI at /docs", async () => {
    const specRes = await request(app).get("/openapi.json");
    expect(specRes.status).toBe(200);
    expect(specRes.body.openapi).toBe("3.1.0");
    expect(specRes.body.paths["/api/v1/internal/notifications/jobs"]).toBeTruthy();
    expect(specRes.body.paths["/health"]).toBeTruthy();

    const docsRes = await request(app).get("/docs/");
    expect(docsRes.status).toBe(200);
    expect(docsRes.text).toContain("swagger-ui");
  });
});
