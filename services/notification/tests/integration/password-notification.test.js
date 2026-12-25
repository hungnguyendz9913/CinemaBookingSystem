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

const schema = "notif_pwd_" + randomUUID().replaceAll("-", "");
const { publicKey: VALID_PUB_KEY, privateKey: VALID_PRIV_KEY } =
  generateKeyPairSync("ed25519");
const TEST_ED25519_PUBLIC_KEY = VALID_PUB_KEY.export({
  type: "spki",
  format: "der",
}).toString("base64");
const TEST_RAW_API_KEY = "core-to-notification-pwd-key-32bytes00";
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

describe("Notification password-management S2S-06 & SMTP integration", () => {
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
      NOTIFICATION_PAYLOAD_ENCRYPTION_KEY: `notif-k1:${"ab".repeat(32)}`,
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

  it("enqueues, delivers, and scrubs ciphertext for credential_change_notice password_changed and password_reset", async () => {
    /** @type {Array<any>} */
    const sentMessages = [];
    const worker = createSmtpWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      mailer: {
        async sendMail(mail) {
          sentMessages.push(mail);
          return { messageId: mail.messageId };
        },
        close() {},
      },
    });

    for (const [change, expectedSubjectPattern, expectedBodyPattern] of [
      ["password_changed", /thay đổi mật khẩu|đổi mật khẩu/i, /mật khẩu.*thay đổi/i],
      ["password_reset", /đặt lại mật khẩu/i, /đặt lại/i],
    ]) {
      const deliveryId = randomUUID();
      const userId = randomUUID();
      const res = await request(app)
        .post("/api/v1/internal/notifications/jobs")
        .set("X-API-Key", TEST_RAW_API_KEY)
        .set("Authorization", `Bearer ${await mintJwt()}`)
        .set("X-Request-Id", `req-${change}`)
        .send({
          deliveryId,
          templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
          recipientEmail: `${change}@example.test`,
          userId,
          sendBefore: new Date(Date.now() + 24 * 3600_000).toISOString(),
          data: {
            change,
            changedAt: "2026-12-25T14:05:00.000Z",
          },
        });
      expect(res.status).toBe(202);
      expect(res.body).toEqual({ deliveryId, status: "queued" });

      const outcome = await worker.processNext();
      expect(outcome).toMatchObject({ processed: true, outcome: "sent" });

      const job = await db("notification_jobs")
        .where({ delivery_id: deliveryId })
        .first();
      expect(job.status).toBe("sent");
      expect(job.payload_ciphertext).toBeNull();
      expect(job.replay_expires_at).toBeNull();

      const delivered = sentMessages.at(-1);
      expect(delivered.to).toBe(`${change}@example.test`);
      expect(delivered.subject).toMatch(expectedSubjectPattern);
      expect(delivered.html).toMatch(expectedBodyPattern);
      expect(delivered.text).toMatch(expectedBodyPattern);
      expect(delivered.html).not.toContain("href=");
    }
  });

  it("enqueues, deduplicates (202/409), validates resetUrl (422), delivers HTML-escaped password_reset, and scrubs ciphertext", async () => {
    /** @type {Array<any>} */
    const sentMessages = [];
    const worker = createSmtpWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      mailer: {
        async sendMail(mail) {
          sentMessages.push(mail);
          return { messageId: mail.messageId };
        },
        close() {},
      },
    });

    const deliveryId = randomUUID();
    const userId = randomUUID();
    const validPayload = {
      deliveryId,
      templateType: NOTIFICATION_TEMPLATE_TYPES.PASSWORD_RESET,
      recipientEmail: "reset.target@example.test",
      userId,
      sendBefore: new Date(Date.now() + 30 * 60_000).toISOString(),
      data: {
        fullName: `Phạm <img src=x onerror="xss"> & An`,
        resetUrl: "http://localhost:3000/reset-password#token=secretProof42",
        expiresInMinutes: 30,
      },
    };

    // 422 on foreign origin or query string
    const badOriginRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt()}`)
      .set("X-Request-Id", "req-reset-bad-origin")
      .send({
        ...validPayload,
        deliveryId: randomUUID(),
        data: {
          ...validPayload.data,
          resetUrl: "https://phishing.example/reset-password#token=abc",
        },
      });
    expect(badOriginRes.status).toBe(422);

    const badQueryRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt()}`)
      .set("X-Request-Id", "req-reset-bad-query")
      .send({
        ...validPayload,
        deliveryId: randomUUID(),
        data: {
          ...validPayload.data,
          resetUrl: "http://localhost:3000/reset-password?token=abc#token=abc",
        },
      });
    expect(badQueryRes.status).toBe(422);

    // 202 initial enqueue
    const enqueueRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt()}`)
      .set("X-Request-Id", "req-reset-ok")
      .send(validPayload);
    expect(enqueueRes.status).toBe(202);
    expect(enqueueRes.body).toEqual({ deliveryId, status: "queued" });

    // 202 idempotent duplicate
    const dupRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt()}`)
      .set("X-Request-Id", "req-reset-dup")
      .send(validPayload);
    expect(dupRes.status).toBe(202);

    // 409 conflicting payload digest on same deliveryId
    const conflictRes = await request(app)
      .post("/api/v1/internal/notifications/jobs")
      .set("X-API-Key", TEST_RAW_API_KEY)
      .set("Authorization", `Bearer ${await mintJwt()}`)
      .set("X-Request-Id", "req-reset-conflict")
      .send({
        ...validPayload,
        data: {
          ...validPayload.data,
          resetUrl: "http://localhost:3000/reset-password#token=differentProof",
        },
      });
    expect(conflictRes.status).toBe(409);

    // Process SMTP delivery and verify ciphertext scrub + escaping
    const outcome = await worker.processNext();
    expect(outcome).toMatchObject({ processed: true, outcome: "sent" });

    const job = await db("notification_jobs")
      .where({ delivery_id: deliveryId })
      .first();
    expect(job.status).toBe("sent");
    expect(job.payload_ciphertext).toBeNull();
    expect(job.replay_expires_at).toBeNull();

    const delivered = sentMessages.at(-1);
    expect(delivered.to).toBe("reset.target@example.test");
    expect(delivered.subject).toMatch(/đặt lại mật khẩu/i);
    expect(delivered.html).not.toContain("<img");
    expect(delivered.html).toContain(
      "Phạm &lt;img src=x onerror=&quot;xss&quot;&gt; &amp; An",
    );
    expect(delivered.html).toContain("30 phút");
    expect(delivered.html).toContain(
      "http://localhost:3000/reset-password#token=secretProof42",
    );
    expect(delivered.text).toContain(
      "http://localhost:3000/reset-password#token=secretProof42",
    );
  });
});
