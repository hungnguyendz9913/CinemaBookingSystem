import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import knex from "knex";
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

const schema = "notif_s2s_ext_" + randomUUID().replaceAll("-", "");
const { publicKey: VALID_PUB_KEY, privateKey: VALID_PRIV_KEY } =
  generateKeyPairSync("ed25519");
const TEST_ED25519_PUBLIC_KEY = VALID_PUB_KEY.export({
  type: "spki",
  format: "der",
}).toString("base64");
const TEST_RAW_API_KEY = "core-to-notification-s2s-ext-key-32bytes";
const TEST_API_KEY_HASH = createHash("sha256")
  .update(TEST_RAW_API_KEY, "utf8")
  .digest("hex");

/**
 * @param {{
 *   scope?: string,
 *   issuer?: string,
 *   audience?: string,
 *   ttlSeconds?: number,
 * }} [options]
 */
async function mintJwt({
  scope = S2S_CONTRACTS.NOTIFICATION_WRITE_SCOPE,
  issuer = S2S_CONTRACTS.CORE_SERVICE_ISSUER,
  audience = S2S_CONTRACTS.NOTIFICATION_SERVICE_AUDIENCE,
  ttlSeconds = 60,
} = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ scope })
    .setProtectedHeader({ alg: "EdDSA", kid: "core-s2s-test", typ: "JWT" })
    .setIssuer(issuer)
    .setAudience(audience)
    .setJti(randomUUID())
    .setIssuedAt(now)
    .setExpirationTime(now + ttlSeconds)
    .sign(VALID_PRIV_KEY);
}

describe("Notification S2S-06 multi-template intake & S2S-07 caller-scoped status integration", () => {
  /** @type {import("knex").Knex} */
  let db;
  let config;
  let app;

  beforeAll(async () => {
    db = knex({ ...createKnexConfig(), searchPath: [schema, "public"] });
    await db.schema.createSchema(schema);
    await db.migrate.latest();
    config = parseEnv({
      ...process.env,
      NODE_ENV: "test",
      NOTIFICATION_DATABASE_URL: process.env.NOTIFICATION_DATABASE_URL,
      APP_ORIGIN: "http://localhost:3000",
      LOG_LEVEL: "silent",
      JSON_BODY_LIMIT: "100kb",
      NOTIFICATION_PAYLOAD_ENCRYPTION_KEY: `notif-k1:${"de".repeat(32)}`,
      CORE_S2S_ED25519_PUBLIC_KEY: TEST_ED25519_PUBLIC_KEY,
      CORE_S2S_API_KEY_HASH: TEST_API_KEY_HASH,
      SMTP_HOST: "mailpit",
      SMTP_PORT: "1025",
      EMAIL_FROM: "no-reply@cinema.local",
    });
    app = createApp({ config, db, logger: createLogger({ level: "silent" }) });
  });

  beforeEach(async () => {
    await db("delivery_attempts").del();
    await db("notification_jobs").del();
    await db("notification_inbox_events").del();
  });

  afterAll(async () => {
    try {
      await db.schema.dropSchemaIfExists(schema, true);
    } finally {
      await db.destroy();
    }
  });

  it("accepts ticket_e_tickets, persists booking_id & sender_service, replays idempotently, and rejects digest conflict", async () => {
    const deliveryId = randomUUID();
    const bookingId = randomUUID();
    const payload = {
      deliveryId,
      templateType: NOTIFICATION_TEMPLATE_TYPES.TICKET_E_TICKETS,
      recipientEmail: "Khach@Example.Test",
      userId: null,
      sendBefore: new Date(Date.now() + 3_600_000).toISOString(),
      data: {
        bookingId,
        bookingCode: "BK-QR7788",
        movieTitle: "Dòng Sông Đêm",
        cinemaName: "Riverside Cinema",
        roomName: "Phòng 1",
        scheduledStart: new Date(Date.now() + 3_600_000).toISOString(),
        tickets: [
          {
            ticketId: randomUUID(),
            seatLabels: ["J1", "J2"],
            qrPayload: "tkt_opaque_secret_couple_qr",
          },
        ],
      },
    };

    const res1 = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt()}`)
      .set("X-Request-Id", "req-tkt-1")
      .send(payload);
    expect(res1.status).toBe(202);
    expect(res1.headers["cache-control"]).toBe("no-store");
    expect(res1.body).toEqual({ deliveryId, status: "queued" });

    const job = await db("notification_jobs")
      .where({ delivery_id: deliveryId })
      .first();
    expect(job.booking_id).toBe(bookingId);
    expect(job.sender_service).toBe("core-service");
    expect(job.template_type).toBe("ticket_e_tickets");
    const cipherStr = job.payload_ciphertext.toString("utf8");
    expect(cipherStr).not.toContain("tkt_opaque_secret_couple_qr");
    expect(cipherStr).not.toContain("BK-QR7788");
    expect(cipherStr).not.toContain("khach@example.test");

    // Idempotent replay
    const res2 = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt()}`)
      .set("X-Request-Id", "req-tkt-2")
      .send(payload);
    expect(res2.status).toBe(202);
    expect(res2.body).toEqual({ deliveryId, status: "queued" });

    // Conflicting digest -> 409 CONFLICT
    const conflict = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt()}`)
      .set("X-Request-Id", "req-tkt-3")
      .send({
        ...payload,
        data: { ...payload.data, bookingCode: "BK-MODIFIED" },
      });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe(ERROR_CODES.CONFLICT);
  });

  it("accepts email_change_confirmation and credential_change_notice and rejects invalid confirmationUrl origin/fragment", async () => {
    const validChange = {
      deliveryId: randomUUID(),
      templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
      recipientEmail: "new@example.test",
      userId: randomUUID(),
      sendBefore: new Date(Date.now() + 1_800_000).toISOString(),
      data: {
        confirmationUrl:
          "http://localhost:3000/account/email-change/confirm#opaqueProof99",
        mailbox: "proposed",
      },
    };
    const okChange = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt()}`)
      .set("X-Request-Id", "req-chg-1")
      .send(validChange);
    expect(okChange.status).toBe(202);

    const badOrigin = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt()}`)
      .set("X-Request-Id", "req-chg-bad")
      .send({
        ...validChange,
        deliveryId: randomUUID(),
        data: {
          confirmationUrl:
            "https://phish.example/account/email-change/confirm#opaqueProof99",
          mailbox: "current",
        },
      });
    expect(badOrigin.status).toBe(422);
    expect(badOrigin.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    const noticeRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt()}`)
      .set("X-Request-Id", "req-notice-1")
      .send({
        deliveryId: randomUUID(),
        templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
        recipientEmail: "old@example.test",
        userId: randomUUID(),
        sendBefore: new Date(Date.now() + 86_400_000).toISOString(),
        data: {
          change: "email_changed",
          changedAt: new Date().toISOString(),
        },
      });
    expect(noticeRes.status).toBe(202);
  });

  it("S2S-07 returns allowlisted status with Cache-Control: no-store for owned delivery and enforces scope, auth, and 404 isolation", async () => {
    const deliveryId = randomUUID();
    await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt()}`)
      .set("X-Request-Id", "req-s7-seed")
      .send({
        deliveryId,
        templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
        recipientEmail: "private@example.test",
        userId: randomUUID(),
        sendBefore: new Date(Date.now() + 86_400_000).toISOString(),
        data: { change: "email_changed", changedAt: new Date().toISOString() },
      })
      .expect(202);

    // 1. Valid notification:read token -> 200 queued, sentAt null, no-store
    const readJwt = await mintJwt({
      scope: S2S_CONTRACTS.NOTIFICATION_READ_SCOPE,
    });
    const queuedRes = await request(app)
      .get(`/api/v1/internal/notifications/jobs/${deliveryId}`)
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${readJwt}`)
      .set("X-Request-Id", "req-s7-read-1");
    expect(queuedRes.status).toBe(200);
    expect(queuedRes.headers["cache-control"]).toBe("no-store");
    expect(queuedRes.body).toEqual({
      deliveryId,
      status: "queued",
      sentAt: null,
    });
    expect(JSON.stringify(queuedRes.body)).not.toContain("private@example.test");

    // 2. When sent, returns ISO sentAt
    const sentAt = new Date("2026-12-25T11:22:33.000Z");
    await db("notification_jobs")
      .where({ delivery_id: deliveryId })
      .update({ status: "sent", sent_at: sentAt, payload_ciphertext: null });
    const sentRes = await request(app)
      .get(`/api/v1/internal/notifications/jobs/${deliveryId}`)
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt({ scope: S2S_CONTRACTS.NOTIFICATION_READ_SCOPE })}`)
      .set("X-Request-Id", "req-s7-read-2");
    expect(sentRes.status).toBe(200);
    expect(sentRes.body).toEqual({
      deliveryId,
      status: "sent",
      sentAt: sentAt.toISOString(),
    });

    // 3. Unknown deliveryId -> 404
    const missingRes = await request(app)
      .get(`/api/v1/internal/notifications/jobs/${randomUUID()}`)
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt({ scope: S2S_CONTRACTS.NOTIFICATION_READ_SCOPE })}`)
      .set("X-Request-Id", "req-s7-missing");
    expect(missingRes.status).toBe(404);
    expect(missingRes.body.code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);

    // 4. Foreign sender_service -> identical 404
    const foreignDeliveryId = randomUUID();
    await db("notification_jobs").insert({
      delivery_id: foreignDeliveryId,
      sender_service: "other-service",
      request_id: "req-foreign",
      template_type: "credential_change_notice",
      send_before: new Date(Date.now() + 86_400_000),
      status: "queued",
    });
    const foreignRes = await request(app)
      .get(`/api/v1/internal/notifications/jobs/${foreignDeliveryId}`)
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt({ scope: S2S_CONTRACTS.NOTIFICATION_READ_SCOPE })}`)
      .set("X-Request-Id", "req-s7-foreign");
    expect(foreignRes.status).toBe(404);
    expect(foreignRes.body.code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);

    // 5. Write-only token lacking notification:read -> 403 AUTH_FORBIDDEN
    const wrongScope = await request(app)
      .get(`/api/v1/internal/notifications/jobs/${deliveryId}`)
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt({ scope: S2S_CONTRACTS.NOTIFICATION_WRITE_SCOPE })}`)
      .set("X-Request-Id", "req-s7-403");
    expect(wrongScope.status).toBe(403);
    expect(wrongScope.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);

    // 6. Invalid API key -> 401
    const badKey = await request(app)
      .get(`/api/v1/internal/notifications/jobs/${deliveryId}`)
      .set("X-API-Key", "wrong")
      .set("Authorization", `Bearer ${await mintJwt({ scope: S2S_CONTRACTS.NOTIFICATION_READ_SCOPE })}`)
      .set("X-Request-Id", "req-s7-401");
    expect(badKey.status).toBe(401);

    // 7. Missing X-Request-Id -> 400
    const noReqId = await request(app)
      .get(`/api/v1/internal/notifications/jobs/${deliveryId}`)
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt({ scope: S2S_CONTRACTS.NOTIFICATION_READ_SCOPE })}`);
    expect(noReqId.status).toBe(400);

    // 8. Malformed deliveryId -> 422 VALIDATION_ERROR
    const badUuid = await request(app)
      .get("/api/v1/internal/notifications/jobs/not-a-uuid")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt({ scope: S2S_CONTRACTS.NOTIFICATION_READ_SCOPE })}`)
      .set("X-Request-Id", "req-s7-422");
    expect(badUuid.status).toBe(422);
    expect(badUuid.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
  });
});
