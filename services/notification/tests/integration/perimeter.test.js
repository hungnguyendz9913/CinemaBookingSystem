import { createHash, generateKeyPairSync } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";

const { publicKey } = generateKeyPairSync("ed25519");
const TEST_ED25519_PUBLIC_KEY = publicKey
  .export({ type: "spki", format: "der" })
  .toString("base64");
const TEST_API_KEY_HASH = createHash("sha256")
  .update("test-s2s-api-key")
  .digest("hex");

function buildTestConfig(overrides = {}) {
  return parseEnv({
    ...process.env,
    NODE_ENV: "test",
    NOTIFICATION_DATABASE_URL: process.env.NOTIFICATION_DATABASE_URL,
    APP_ORIGIN: "http://localhost:3000",
    LOG_LEVEL: "silent",
    JSON_BODY_LIMIT: "1kb",
    NOTIFICATION_PAYLOAD_ENCRYPTION_KEY: `k1:${"cd".repeat(32)}`,
    CORE_S2S_ED25519_PUBLIC_KEY: TEST_ED25519_PUBLIC_KEY,
    CORE_S2S_API_KEY_HASH: TEST_API_KEY_HASH,
    SMTP_HOST: "mailpit",
    SMTP_PORT: "1025",
    EMAIL_FROM: "no-reply@cinema.local",
    ...overrides,
  });
}

describe("Notification API perimeter integration", () => {
  /** @type {import("knex").Knex} */
  let db;
  let app;

  beforeAll(() => {
    const config = buildTestConfig();
    db = createDb(config.NOTIFICATION_DATABASE_URL);
    const logger = createLogger({ level: "silent" });
    app = createApp({
      config,
      db,
      logger,
      extraRoutes(router) {
        router.post("/test/echo", (req, res) => {
          res.status(200).json({ body: req.body });
        });
        router.get("/test/boom", () => {
          throw new Error(
            "SELECT * FROM notification_jobs WHERE payload_ciphertext = 'secret'",
          );
        });
      },
    });
  });

  afterAll(async () => {
    await db.destroy();
  });

  it("Health check reports 200 OK when Notification DB is reachable and exposes no browser CORS", async () => {
    const res = await request(app)
      .get("/health")
      .set("Origin", "http://localhost:3000")
      .set("X-Request-Id", "req-notif-health");

    expect(res.status).toBe(200);
    expect(res.headers["x-request-id"]).toBe("req-notif-health");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    expect(res.body).toMatchObject({
      status: "ok",
      service: "notification",
      db: "up",
    });
  });

  it("Health check reports 503 Service Unavailable without connection strings when DB probe fails", async () => {
    const brokenDb = /** @type {any} */ ({
      raw: async () => {
        throw new Error(
          "connect ECONNREFUSED postgresql://notification_role:secret@postgres:5432/notification_db",
        );
      },
    });
    const brokenApp = createApp({
      config: buildTestConfig(),
      db: brokenDb,
      logger: createLogger({ level: "silent" }),
    });

    const res = await request(brokenApp).get("/health");
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      status: "degraded",
      service: "notification",
      db: "down",
    });
    expect(JSON.stringify(res.body)).not.toContain("postgresql://");
    expect(JSON.stringify(res.body)).not.toContain("secret");
  });

  it("Oversized JSON body is rejected with 413 PAYLOAD_TOO_LARGE", async () => {
    const res = await request(app)
      .post("/test/echo")
      .set("X-Request-Id", "req-notif-413")
      .send({ data: "x".repeat(2048) });

    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      code: "PAYLOAD_TOO_LARGE",
      message: expect.any(String),
      requestId: "req-notif-413",
    });
  });

  it("Unexpected server error returns 500 INTERNAL_ERROR without leaking SQL or stack traces", async () => {
    const res = await request(app)
      .get("/test/boom")
      .set("X-Request-Id", "req-notif-500");

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      code: "INTERNAL_ERROR",
      message: expect.any(String),
      requestId: "req-notif-500",
    });
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain("SELECT");
    expect(raw).not.toContain("payload_ciphertext");
    expect(raw).not.toContain("stack");
  });
});
