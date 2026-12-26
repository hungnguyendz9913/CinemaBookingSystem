import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import knex from "knex";
import { SignJWT } from "jose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ERROR_CODES,
  NOTIFICATION_TEMPLATE_TYPES,
  S2S_CONTRACTS,
} from "@cinema-booking-system/shared/contracts";
import { createKnexConfig } from "../../knexfile.js";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createSmtpWorker } from "../../src/workers/smtp-worker.js";

const { publicKey: VALID_PUB_KEY, privateKey: VALID_PRIV_KEY } =
  generateKeyPairSync("ed25519");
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
    NOTIFICATION_PAYLOAD_ENCRYPTION_KEY: `notif-k1:${"ef".repeat(32)}`,
    CORE_S2S_ED25519_PUBLIC_KEY: TEST_ED25519_PUBLIC_KEY,
    CORE_S2S_API_KEY_HASH: TEST_API_KEY_HASH,
    SMTP_HOST: "mailpit",
    SMTP_PORT: "1025",
    EMAIL_FROM: "no-reply@cinema.local",
    ...overrides,
  });
}

/**
 * @param {{ issuer?: string, audience?: string, scope?: string }} [options]
 */
async function mintS2sJwt({
  issuer = S2S_CONTRACTS.CORE_SERVICE_ISSUER,
  audience = S2S_CONTRACTS.NOTIFICATION_SERVICE_AUDIENCE,
  scope = S2S_CONTRACTS.NOTIFICATION_WRITE_SCOPE,
} = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ scope })
    .setProtectedHeader({ alg: "EdDSA", kid: "core-s2s-test", typ: "JWT" })
    .setIssuer(issuer)
    .setAudience(audience)
    .setJti(randomUUID())
    .setIssuedAt(now)
    .setExpirationTime(now + 60)
    .sign(VALID_PRIV_KEY);
}

describe("Notification S2S-06 account templates and S2S-07 scoped status lookup", () => {
  const schema = `notif_acc_${randomUUID().replaceAll("-", "")}`;
  /** @type {import("knex").Knex} */
  let db;
  let config;
  let app;

  beforeAll(async () => {
    config = buildTestConfig();
    db = knex({
      ...createKnexConfig(config.NOTIFICATION_DATABASE_URL),
      searchPath: [schema, "public"],
    });
    await db.schema.createSchema(schema);
    await db.migrate.latest();
    app = createApp({ config, db, logger: createLogger({ level: "silent" }) });
  });

  beforeEach(async () => {
    await db("delivery_attempts").delete();
    await db("notification_inbox_events").delete();
    await db("notification_jobs").delete();
  });

  afterAll(async () => {
    if (db) {
      await db.schema.dropSchemaIfExists(schema, true);
      await db.destroy();
    }
  });

  it("enqueues, dispatches, scrubs ciphertext, and reports S2S-07 status for email_change_confirmation and credential_change_notice", async () => {
    const writeJwt = await mintS2sJwt({
      scope: S2S_CONTRACTS.NOTIFICATION_WRITE_SCOPE,
    });
    const readJwt = await mintS2sJwt({
      scope: S2S_CONTRACTS.NOTIFICATION_READ_SCOPE,
    });

    const confirmDeliveryId = randomUUID();
    const confirmPayload = {
      deliveryId: confirmDeliveryId,
      templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
      recipientEmail: "proposed@example.test",
      userId: randomUUID(),
      sendBefore: new Date(Date.now() + 30 * 60_000).toISOString(),
      data: {
        confirmationUrl:
          "http://localhost:3000/account/confirm-email#proof=secretProof001",
        mailbox: "proposed",
      },
    };

    const intakeRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${writeJwt}`)
      .set("X-Request-Id", "req-acc-confirm-1")
      .send(confirmPayload);
    expect(intakeRes.status).toBe(202);
    expect(intakeRes.headers["cache-control"]).toBe("no-store");
    expect(intakeRes.body).toEqual({
      deliveryId: confirmDeliveryId,
      status: "queued",
    });

    // Idempotent replay with same deliveryId & payload returns 202
    const replayRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${writeJwt}`)
      .set("X-Request-Id", "req-acc-confirm-replay")
      .send(confirmPayload);
    expect(replayRes.status).toBe(202);
    expect(replayRes.body).toEqual({
      deliveryId: confirmDeliveryId,
      status: "queued",
    });

    // Reusing deliveryId with different confirmationUrl must return 409 CONFLICT
    const conflictRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${writeJwt}`)
      .set("X-Request-Id", "req-acc-confirm-conflict")
      .send({
        ...confirmPayload,
        data: {
          ...confirmPayload.data,
          confirmationUrl:
            "http://localhost:3000/account/confirm-email#proof=differentProof999",
        },
      });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.code).toBe(ERROR_CODES.CONFLICT);

    // S2S-07 before SMTP dispatch reports queued with sentAt: null and NO recipient/proof leakage
    const statusQueuedRes = await request(app)
      .get(`/api/v1/internal/notifications/jobs/${confirmDeliveryId}`)
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${readJwt}`)
      .set("X-Request-Id", "req-acc-status-1");
    expect(statusQueuedRes.status).toBe(200);
    expect(statusQueuedRes.headers["cache-control"]).toBe("no-store");
    expect(statusQueuedRes.body).toEqual({
      deliveryId: confirmDeliveryId,
      status: "queued",
      sentAt: null,
    });

    const noticeDeliveryId = randomUUID();
    const noticeRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${writeJwt}`)
      .set("X-Request-Id", "req-acc-notice-1")
      .send({
        deliveryId: noticeDeliveryId,
        templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
        recipientEmail: "old@example.test",
        userId: randomUUID(),
        sendBefore: new Date(Date.now() + 24 * 60 * 60_000).toISOString(),
        data: {
          change: "email_changed",
          changedAt: "2026-12-20T12:30:00Z",
        },
      });
    expect(noticeRes.status).toBe(202);

    /** @type {any[]} */
    const sentMails = [];
    const worker = createSmtpWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      mailer: {
        async sendMail(mail) {
          sentMails.push(mail);
          return { messageId: mail.messageId };
        },
      },
    });
    expect(await worker.runBatch(10)).toBe(2);
    expect(sentMails).toHaveLength(2);
    expect(sentMails[0].to).toBe("proposed@example.test");
    expect(sentMails[0].text).toContain("secretProof001");
    expect(sentMails[1].to).toBe("old@example.test");
    expect(sentMails[1].text).toContain("20/12/2026");

    // Ciphertext scrubbed after sent
    const storedJobs = await db("notification_jobs").select(
      "delivery_id",
      "status",
      "payload_ciphertext",
      "sent_at",
    );
    expect(storedJobs.every((j) => j.status === "sent")).toBe(true);
    expect(storedJobs.every((j) => j.payload_ciphertext === null)).toBe(true);

    // S2S-07 after SMTP dispatch reports sent with ISO sentAt
    const statusSentRes = await request(app)
      .get(`/api/v1/internal/notifications/jobs/${confirmDeliveryId}`)
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${readJwt}`)
      .set("X-Request-Id", "req-acc-status-2");
    expect(statusSentRes.status).toBe(200);
    expect(statusSentRes.body.deliveryId).toBe(confirmDeliveryId);
    expect(statusSentRes.body.status).toBe("sent");
    expect(typeof statusSentRes.body.sentAt).toBe("string");
    expect(Object.keys(statusSentRes.body).sort()).toEqual([
      "deliveryId",
      "sentAt",
      "status",
    ]);
  });

  it("rejects untrusted confirmationUrl on S2S-06 with 422 and enforces scope, UUID, and sender isolation on S2S-07", async () => {
    const writeJwt = await mintS2sJwt({
      scope: S2S_CONTRACTS.NOTIFICATION_WRITE_SCOPE,
    });
    const readJwt = await mintS2sJwt({
      scope: S2S_CONTRACTS.NOTIFICATION_READ_SCOPE,
    });

    // Invalid confirmationUrl origin
    const badUrlRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${writeJwt}`)
      .set("X-Request-Id", "req-bad-url")
      .send({
        deliveryId: randomUUID(),
        templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
        recipientEmail: "a@example.test",
        sendBefore: new Date(Date.now() + 1800_000).toISOString(),
        data: {
          confirmationUrl:
            "https://evil.example/account/confirm-email#proof=abc",
          mailbox: "current",
        },
      });
    expect(badUrlRes.status).toBe(422);
    expect(badUrlRes.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // S2S-07 rejects write-only token with 403 AUTH_FORBIDDEN
    const wrongScopeRes = await request(app)
      .get(`/api/v1/internal/notifications/jobs/${randomUUID()}`)
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${writeJwt}`)
      .set("X-Request-Id", "req-wrong-scope");
    expect(wrongScopeRes.status).toBe(403);
    expect(wrongScopeRes.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);

    // S2S-07 rejects malformed UUID with 422
    const badUuidRes = await request(app)
      .get("/api/v1/internal/notifications/jobs/not-a-uuid")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${readJwt}`)
      .set("X-Request-Id", "req-bad-uuid");
    expect(badUuidRes.status).toBe(422);
    expect(badUuidRes.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // S2S-07 returns 404 for unknown ID and for delivery owned by another sender_service
    const foreignDeliveryId = randomUUID();
    await db("notification_inbox_events").insert({
      sender_service: "payment-service",
      delivery_id: foreignDeliveryId,
      payload_digest: "a".repeat(64),
      response_status: 202,
      response_body: { deliveryId: foreignDeliveryId, status: "queued" },
    });
    await db("notification_jobs").insert({
      delivery_id: foreignDeliveryId,
      sender_service: "payment-service",
      request_id: "req-foreign",
      template_type: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
      send_before: new Date(Date.now() + 3600_000),
      status: "queued",
    });

    const foreignRes = await request(app)
      .get(`/api/v1/internal/notifications/jobs/${foreignDeliveryId}`)
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${readJwt}`)
      .set("X-Request-Id", "req-foreign-read");
    expect(foreignRes.status).toBe(404);
    expect(foreignRes.body.code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);
  });
});
