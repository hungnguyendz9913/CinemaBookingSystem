import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import knex from "knex";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  NOTIFICATION_TEMPLATE_TYPES,
  S2S_CONTRACTS,
} from "@cinema-booking-system/shared/contracts";
import { createKnexConfig } from "../../knexfile.js";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createSmtpWorker } from "../../src/workers/smtp-worker.js";

const schema = "notif_ticket_smtp_" + randomUUID().replaceAll("-", "");
const { publicKey: VALID_PUB_KEY, privateKey: VALID_PRIV_KEY } =
  generateKeyPairSync("ed25519");
const TEST_ED25519_PUBLIC_KEY = VALID_PUB_KEY.export({
  type: "spki",
  format: "der",
}).toString("base64");
const TEST_RAW_API_KEY = "core-to-notification-ticket-smtp-key-32b";
const TEST_API_KEY_HASH = createHash("sha256")
  .update(TEST_RAW_API_KEY, "utf8")
  .digest("hex");

/** @param {string} [scope] */
async function mintJwt(scope = S2S_CONTRACTS.NOTIFICATION_WRITE_SCOPE) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ scope })
    .setProtectedHeader({ alg: "EdDSA", kid: "core-s2s-test", typ: "JWT" })
    .setIssuer(S2S_CONTRACTS.CORE_SERVICE_ISSUER)
    .setAudience(S2S_CONTRACTS.NOTIFICATION_SERVICE_AUDIENCE)
    .setJti(randomUUID())
    .setIssuedAt(now)
    .setExpirationTime(now + 60)
    .sign(VALID_PRIV_KEY);
}

function buildTicketJobPayload(overrides = {}) {
  const deliveryId = overrides.deliveryId ?? randomUUID();
  const sendBefore =
    overrides.sendBefore ?? new Date(Date.now() + 48 * 3600_000).toISOString();
  return {
    deliveryId,
    templateType: NOTIFICATION_TEMPLATE_TYPES.TICKET_E_TICKETS,
    recipientEmail: "ticket-buyer@example.test",
    userId: null,
    sendBefore,
    data: {
      bookingId: randomUUID(),
      bookingCode: "BK-SMTP2026",
      movieTitle: "Dòng Sông Đêm",
      cinemaName: "Riverside Cinema",
      roomName: "Phòng 1",
      scheduledStart: sendBefore,
      tickets: [
        {
          ticketId: randomUUID(),
          seatLabels: ["A1"],
          qrPayload: "tkt_opaqueSingleTokenAAA111",
        },
        {
          ticketId: randomUUID(),
          seatLabels: ["J1", "J2"],
          qrPayload: "tkt_opaqueCoupleTokenBBB222",
        },
      ],
    },
    ...overrides,
  };
}

describe("Notification QR ticket & account-security SMTP delivery + DEC-10 replay retention integration", () => {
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
      NOTIFICATION_PAYLOAD_ENCRYPTION_KEY: `notif-k1:${"bc".repeat(32)}`,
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

  async function enqueue(payload) {
    await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt()}`)
      .set("X-Request-Id", `req-${randomUUID()}`)
      .send(payload)
      .expect(202);
  }

  it("queues one booking lookup OTP across retries and suppresses expired delivery", async () => {
    const payload = {
      deliveryId: randomUUID(), templateType: "booking_lookup_otp",
      recipientEmail: "lookup@example.test", sendBefore: new Date(Date.now() + 60_000).toISOString(),
      data: { challengeId: randomUUID(), otp: "012345" },
    };
    await request(app).post("/api/v1/internal/notifications/jobs").send(payload).expect(401);
    await request(app).post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY).set("Authorization", `Bearer ${await mintJwt()}`)
      .set("X-Request-Id", randomUUID()).send({ ...payload, data: { ...payload.data, otp: 12345 } }).expect(422);
    await enqueue(payload);
    await enqueue(payload);
    expect(await db("notification_jobs").where({ delivery_id: payload.deliveryId })).toHaveLength(1);
    const sent = [];
    const worker = createSmtpWorker({ db, config, logger: createLogger({ level: "silent" }), mailer: {
      async sendMail(mail) { sent.push(mail); return { messageId: mail.messageId }; },
      close() {},
    } });
    expect((await worker.processNext()).outcome).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(payload.recipientEmail);
    expect(sent[0].text).toContain(payload.data.otp);

    const expiredId = randomUUID();
    await enqueue({ ...payload, deliveryId: expiredId });
    await db("notification_jobs").where({ delivery_id: expiredId }).update({ send_before: new Date(0) });
    expect((await worker.processNext()).outcome).toBe("expired");
    expect(sent).toHaveLength(1);
  });

  it("delivers ticket_e_tickets with inline QR PNG attachments, scrubs ciphertext, and reports sent via S2S-07", async () => {
    const payload = buildTicketJobPayload();
    await enqueue(payload);

    /** @type {Array<any>} */
    const sent = [];
    const worker = createSmtpWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      mailer: {
        async sendMail(mail) {
          sent.push(mail);
          return { messageId: mail.messageId };
        },
        close() {},
      },
    });

    const outcome = await worker.processNext();
    expect(outcome.outcome).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0].attachments).toHaveLength(2);
    expect(sent[0].html).toContain("BK-SMTP2026");
    expect(sent[0].html).toContain("cid:ticket-qr-0@cinema.local");
    expect(sent[0].html).toContain("cid:ticket-qr-1@cinema.local");
    expect(sent[0].html).toContain("J1, J2");

    const job = await db("notification_jobs")
      .where({ delivery_id: payload.deliveryId })
      .first();
    expect(job.status).toBe("sent");
    expect(job.sent_at).not.toBeNull();
    expect(job.payload_ciphertext).toBeNull();
    expect(job.replay_expires_at).toBeNull();

    const statusRes = await request(app)
      .get(`/api/v1/internal/notifications/jobs/${payload.deliveryId}`)
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set(
        "Authorization",
        `Bearer ${await mintJwt(S2S_CONTRACTS.NOTIFICATION_READ_SCOPE)}`,
      )
      .set("X-Request-Id", "req-check-sent")
      .expect(200);
    expect(statusRes.body).toEqual({
      deliveryId: payload.deliveryId,
      status: "sent",
      sentAt: new Date(job.sent_at).toISOString(),
    });
  });

  it("retries transient SMTP failure preserving delivery_id, Message-ID, and ticket identities, then delivers", async () => {
    const payload = buildTicketJobPayload();
    await enqueue(payload);

    /** @type {Array<any>} */
    const attemptsSeen = [];
    const worker = createSmtpWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      mailer: {
        async sendMail(mail) {
          attemptsSeen.push(mail);
          if (attemptsSeen.length === 1) {
            const err = /** @type {any} */ (
              new Error("451 Busy processing tkt_opaqueSingleTokenAAA111")
            );
            err.responseCode = 451;
            throw err;
          }
          return { messageId: mail.messageId };
        },
        close() {},
      },
    });

    expect((await worker.processNext()).outcome).toBe("retrying");
    const afterFirst = await db("notification_jobs")
      .where({ delivery_id: payload.deliveryId })
      .first();
    expect(afterFirst.status).toBe("retrying");
    expect(afterFirst.payload_ciphertext).not.toBeNull();

    const firstAttemptRow = await db("delivery_attempts")
      .where({ notification_job_id: afterFirst.id, attempt_number: 1 })
      .first();
    expect(firstAttemptRow.error_summary).not.toContain(
      "tkt_opaqueSingleTokenAAA111",
    );

    await db("notification_jobs")
      .where({ id: afterFirst.id })
      .update({
        next_retry_at: db.raw("clock_timestamp() - interval '1 second'"),
      });

    expect((await worker.processNext()).outcome).toBe("sent");
    expect(attemptsSeen).toHaveLength(2);
    expect(attemptsSeen[0].messageId).toBe(attemptsSeen[1].messageId);
    expect(attemptsSeen[0].html).toBe(attemptsSeen[1].html);
    expect(
      await db("notification_jobs").where({ delivery_id: payload.deliveryId }),
    ).toHaveLength(1);
  });

  it("retains encrypted ticket_e_tickets ciphertext until min(24h, send_before) on failed_terminal and scrubs once expired", async () => {
    const farSendBefore = new Date(Date.now() + 72 * 3600_000);
    const ticketPayload = buildTicketJobPayload({
      sendBefore: farSendBefore.toISOString(),
    });
    await enqueue(ticketPayload);

    const permFailWorker = createSmtpWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      mailer: {
        async sendMail() {
          const err = /** @type {any} */ (
            new Error(
              "550 Mailbox rejected for ticket-buyer@example.test token tkt_opaqueSingleTokenAAA111",
            )
          );
          err.responseCode = 550;
          throw err;
        },
        close() {},
      },
    });

    expect((await permFailWorker.processNext()).outcome).toBe("failed_terminal");

    const failedJob = await db("notification_jobs")
      .where({ delivery_id: ticketPayload.deliveryId })
      .first();
    expect(failedJob.status).toBe("failed_terminal");
    // DEC-10: failed ticket_e_tickets retains encrypted ciphertext up to min(now + 24h, send_before)
    expect(failedJob.payload_ciphertext).not.toBeNull();
    expect(failedJob.replay_expires_at).not.toBeNull();
    const diffHours =
      (new Date(failedJob.replay_expires_at).getTime() - Date.now()) /
      3600_000;
    expect(diffHours).toBeGreaterThan(23.5);
    expect(diffHours).toBeLessThanOrEqual(24.1);

    // Non-ticket proof/notice templates scrub immediately on failed_terminal
    const changeDeliveryId = randomUUID();
    await enqueue({
      deliveryId: changeDeliveryId,
      templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
      recipientEmail: "owner@example.test",
      userId: randomUUID(),
      sendBefore: new Date(Date.now() + 2 * 3600_000).toISOString(),
      data: {
        confirmationUrl:
          "http://localhost:3000/account/confirm-email#proof=oneTimeProof",
        mailbox: "current",
      },
    });
    expect((await permFailWorker.processNext()).outcome).toBe("failed_terminal");
    const failedChangeJob = await db("notification_jobs")
      .where({ delivery_id: changeDeliveryId })
      .first();
    expect(failedChangeJob.payload_ciphertext).toBeNull();
    expect(failedChangeJob.replay_expires_at).toBeNull();

    // Once replay_expires_at elapses, worker cleanup scrubs retained ticket ciphertext
    await db("notification_jobs")
      .where({ id: failedJob.id })
      .update({
        replay_expires_at: db.raw("clock_timestamp() - interval '1 second'"),
      });
    await permFailWorker.processNext();
    const scrubbedJob = await db("notification_jobs")
      .where({ id: failedJob.id })
      .first();
    expect(scrubbedJob.status).toBe("failed_terminal");
    expect(scrubbedJob.payload_ciphertext).toBeNull();
    expect(scrubbedJob.replay_expires_at).toBeNull();
  });

  it("delivers email_change_confirmation and credential_change_notice and scrubs ciphertext on sent", async () => {
    const d1 = randomUUID();
    const d2 = randomUUID();
    await enqueue({
      deliveryId: d1,
      templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
      recipientEmail: "new-mail@example.test",
      userId: randomUUID(),
      sendBefore: new Date(Date.now() + 3600_000).toISOString(),
      data: {
        confirmationUrl:
          "http://localhost:3000/account/confirm-email#proof=proofXYZ",
        mailbox: "proposed",
      },
    });
    await enqueue({
      deliveryId: d2,
      templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
      recipientEmail: "old-mail@example.test",
      userId: randomUUID(),
      sendBefore: new Date(Date.now() + 86_400_000).toISOString(),
      data: {
        change: "email_changed",
        changedAt: "2026-12-25T14:05:00.000Z",
      },
    });

    /** @type {Array<any>} */
    const sent = [];
    const worker = createSmtpWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      mailer: {
        async sendMail(mail) {
          sent.push(mail);
          return { messageId: mail.messageId };
        },
        close() {},
      },
    });

    expect(await worker.runBatch(10)).toBe(2);
    expect(sent).toHaveLength(2);
    expect(sent.some((m) => m.html.includes("#proof=proofXYZ"))).toBe(true);
    expect(sent.some((m) => m.html.includes("21:05"))).toBe(true);

    const rows = await db("notification_jobs").whereIn("delivery_id", [d1, d2]);
    expect(rows.every((r) => r.status === "sent" && r.payload_ciphertext === null)).toBe(
      true,
    );
  });
});
