import { generateKeyPairSync } from "node:crypto";
import bcrypt from "bcrypt";
import { jwtVerify } from "jose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ERROR_CODES,
  ROLES,
  S2S_CONTRACTS,
} from "@cinema-booking-system/shared/contracts";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { seed } from "../../src/db/seeds/01_roles_and_demo_users.js";
import {
  decryptOutboxSecret,
  parseEncryptionKey,
} from "../../src/services/payload-crypto.js";
import { createOutboxWorker } from "../../src/workers/outbox-worker.js";

const { publicKey: TEST_S2S_PUBLIC_KEY, privateKey: TEST_S2S_PRIVATE_KEY } =
  generateKeyPairSync("ed25519");
const TEST_ED25519_PRIVATE_KEY = TEST_S2S_PRIVATE_KEY.export({
  type: "pkcs8",
  format: "der",
}).toString("base64");

function buildTestConfig(overrides = {}) {
  return parseEnv({
    ...process.env,
    NODE_ENV: "test",
    CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
    APP_ORIGIN: "http://localhost:3000",
    CORS_ALLOWED_ORIGINS: "http://localhost:3000,http://web:3000",
    TRUST_PROXY_HOPS: "1",
    COOKIE_SECURE: "false",
    DEMO_SEED_ENABLED: "true",
    LOG_LEVEL: "silent",
    JWT_ISSUER: "cinema-core",
    JWT_AUDIENCE: "cinema-web",
    JWT_ACCESS_TTL_SECONDS: "900",
    JWT_ACCESS_SECRET: "1".repeat(48),
    REFRESH_TOKEN_PEPPER: "2".repeat(48),
    RATE_LIMIT_HMAC_KEY: "3".repeat(48),
    OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
    S2S_ED25519_KEY_ID: "core-s2s-test",
    S2S_ED25519_PRIVATE_KEY: TEST_ED25519_PRIVATE_KEY,
    NOTIFICATION_SERVICE_URL: "http://notification:4002",
    NOTIFICATION_S2S_API_KEY: "test-notification-s2s-api-key-1234",
    ...overrides,
  });
}

function extractRawTokenFromUrl(verificationUrl) {
  const parsed = new URL(verificationUrl);
  expect(parsed.origin).toBe("http://localhost:3000");
  expect(parsed.pathname).toBe("/verify-email");
  expect(parsed.search).toBe("");
  expect(parsed.hash.startsWith("#token=")).toBe(true);
  return parsed.hash.slice("#token=".length);
}

describe("Core registration, resend rate limits, email verification & outbox integration", () => {
  /** @type {import("knex").Knex} */
  let db;
  let config;
  let app;

  beforeAll(async () => {
    config = buildTestConfig();
    db = createDb(config.CORE_DATABASE_URL);
    await db.migrate.latest();
    process.env.DEMO_SEED_ENABLED = "true";
    await seed(db);
  });

  beforeEach(async () => {
    await db("core_outbox_events").del();
    await db("account_tokens").del();
    await db("refresh_tokens").del();
    await db("users")
      .whereNotIn("email", [
        "customer@cinema.local",
        "staff.q1@cinema.local",
        "manager.q1@cinema.local",
        "admin@cinema.local",
      ])
      .del();

    config = buildTestConfig();
    app = createApp({
      config,
      db,
      logger: createLogger({ level: "silent" }),
    });
  });

  afterAll(async () => {
    await db.destroy();
  });

  async function decryptLatestOutboxForUser(userId, cfg = config) {
    const row = await db("core_outbox_events")
      .where({
        aggregate_id: userId,
        event_type: S2S_CONTRACTS.EMAIL_VERIFICATION_EVENT_TYPE,
      })
      .orderBy("created_at", "desc")
      .first();
    expect(row).toBeTruthy();
    const keySpec = parseEncryptionKey(cfg.OUTBOX_ENCRYPTION_KEY);
    const aad = `${row.event_type}:${row.operation_id}`;
    return {
      row,
      secret: decryptOutboxSecret(row.payload.encrypted, keySpec, aad),
    };
  }

  it("Unknown email creates unverified Customer, 24-hour proof digest, and encrypted outbox job", async () => {
    const res = await request(app)
      .post("/api/v1/auth/register")
      .set("X-Request-Id", "req-reg-1")
      .set("X-Forwarded-For", "203.0.113.10")
      .send({
        fullName: "  Nguyen Minh Anh  ",
        email: "  New.Customer@Example.COM ",
      });

    expect(res.status).toBe(202);
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.body).toEqual({ message: expect.any(String) });

    const user = await db("users")
      .where({ email: "new.customer@example.com" })
      .first();
    expect(user).toBeTruthy();
    expect(user.full_name).toBe("Nguyen Minh Anh");
    expect(user.role_code).toBe(ROLES.CUSTOMER);
    expect(user.password_hash).toBeNull();
    expect(user.email_verified_at).toBeNull();
    expect(user.cinema_cluster_id).toBeNull();

    const tokens = await db("account_tokens").where({ user_id: user.id });
    expect(tokens).toHaveLength(1);
    expect(tokens[0].token_type).toBe("email_verification");
    expect(tokens[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokens[0].consumed_at).toBeNull();
    expect(tokens[0].revoked_at).toBeNull();

    const lifetimeMs =
      new Date(tokens[0].expires_at).getTime() -
      new Date(tokens[0].created_at).getTime();
    expect(lifetimeMs).toBeGreaterThanOrEqual(23.9 * 3600 * 1000);
    expect(lifetimeMs).toBeLessThanOrEqual(24.1 * 3600 * 1000);

    const { row: outbox, secret } = await decryptLatestOutboxForUser(user.id);
    expect(outbox.status).toBe("pending");
    expect(outbox.target_service).toBe("notification");
    expect(outbox.request_id).toBe("req-reg-1");
    expect(JSON.stringify(outbox.payload)).not.toContain(
      "new.customer@example.com",
    );
    expect(JSON.stringify(outbox.payload)).not.toContain("Nguyen Minh Anh");
    expect(secret.recipientEmail).toBe("new.customer@example.com");
    expect(secret.fullName).toBe("Nguyen Minh Anh");
    expect(extractRawTokenFromUrl(secret.verificationUrl).length).toBeGreaterThanOrEqual(40);
  });

  it("Existing unverified Customer reissues proof without overwriting name and supersedes prior pending outbox job", async () => {
    const firstRes = await request(app)
      .post("/api/v1/auth/register")
      .set("X-Forwarded-For", "203.0.113.11")
      .send({
        fullName: "Original Name",
        email: "unverified@example.com",
      });
    expect(firstRes.status).toBe(202);

    const userBefore = await db("users")
      .where({ email: "unverified@example.com" })
      .first();
    const firstToken = await db("account_tokens")
      .where({ user_id: userBefore.id })
      .first();
    const firstOutbox = await db("core_outbox_events")
      .where({ aggregate_id: userBefore.id })
      .first();

    // Simulate elapsed 60s cooldown in DB and fresh in-memory app instance
    await db("account_tokens")
      .where({ id: firstToken.id })
      .update({ created_at: db.raw("clock_timestamp() - interval '65 seconds'") });
    const appAfterCooldown = createApp({
      config,
      db,
      logger: createLogger({ level: "silent" }),
    });

    const secondRes = await request(appAfterCooldown)
      .post("/api/v1/auth/register")
      .set("X-Forwarded-For", "203.0.113.11")
      .send({
        fullName: "Attacker Overwrite Name",
        email: "UNVERIFIED@example.com",
      });

    expect(secondRes.status).toBe(202);
    expect(secondRes.body).toEqual(firstRes.body);

    const userAfter = await db("users").where({ id: userBefore.id }).first();
    expect(userAfter.full_name).toBe("Original Name");

    const tokens = await db("account_tokens")
      .where({ user_id: userBefore.id })
      .orderBy("created_at", "asc");
    expect(tokens).toHaveLength(2);
    expect(tokens[0].revoked_at).not.toBeNull();
    expect(tokens[1].revoked_at).toBeNull();

    const oldOutbox = await db("core_outbox_events")
      .where({ id: firstOutbox.id })
      .first();
    expect(oldOutbox.status).toBe("failed_terminal");
    expect(oldOutbox.last_error).toBe("superseded");
    expect(oldOutbox.payload.encrypted).toBeNull();
    expect(oldOutbox.payload.payloadDigest).toBe(firstOutbox.payload.payloadDigest);

    const newOutboxRows = await db("core_outbox_events").where({
      aggregate_id: userBefore.id,
      status: "pending",
    });
    expect(newOutboxRows).toHaveLength(1);
    const keySpec = parseEncryptionKey(config.OUTBOX_ENCRYPTION_KEY);
    const newSecret = decryptOutboxSecret(
      newOutboxRows[0].payload.encrypted,
      keySpec,
      `${newOutboxRows[0].event_type}:${newOutboxRows[0].operation_id}`,
    );
    expect(newSecret.fullName).toBe("Original Name");
  });

  it("Verified or operational email produces no new proof or disclosure", async () => {
    const newRes = await request(app)
      .post("/api/v1/auth/register")
      .set("X-Forwarded-For", "203.0.113.12")
      .send({ fullName: "Baseline Guest", email: "baseline@example.com" });

    const verifiedRes = await request(app)
      .post("/api/v1/auth/register")
      .set("X-Forwarded-For", "203.0.113.12")
      .send({ fullName: "Someone Else", email: "customer@cinema.local" });
    expect(verifiedRes.status).toBe(202);
    expect(verifiedRes.body).toEqual(newRes.body);

    const staffRes = await request(app)
      .post("/api/v1/auth/register")
      .set("X-Forwarded-For", "203.0.113.12")
      .send({ fullName: "Staff Spoof", email: "staff.q1@cinema.local" });
    expect(staffRes.status).toBe(202);
    expect(staffRes.body).toEqual(newRes.body);

    const verifiedUser = await db("users")
      .where({ email: "customer@cinema.local" })
      .first();
    const staffUser = await db("users")
      .where({ email: "staff.q1@cinema.local" })
      .first();

    expect(
      await db("account_tokens").whereIn("user_id", [
        verifiedUser.id,
        staffUser.id,
      ]),
    ).toHaveLength(0);
    expect(
      await db("core_outbox_events").whereIn("aggregate_id", [
        verifiedUser.id,
        staffUser.id,
      ]),
    ).toHaveLength(0);
  });

  it("Invalid registration payload, extra password field, non-JSON content-type, or malformed JSON returns 400/422", async () => {
    const malformed = await request(app)
      .post("/api/v1/auth/register")
      .set("Content-Type", "application/json")
      .send("{not-valid-json");
    expect(malformed.status).toBe(400);
    expect(malformed.body.code).toBe(ERROR_CODES.BAD_REQUEST);

    const badContentType = await request(app)
      .post("/api/v1/auth/register")
      .set("Content-Type", "text/plain")
      .send("fullName=Alice&email=a@b.com");
    expect(badContentType.status).toBe(400);
    expect(badContentType.body.code).toBe(ERROR_CODES.BAD_REQUEST);

    const invalidFields = await request(app)
      .post("/api/v1/auth/register")
      .send({ fullName: "A", email: "not-an-email" });
    expect(invalidFields.status).toBe(422);
    expect(invalidFields.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect(Array.isArray(invalidFields.body.details)).toBe(true);
    expect(invalidFields.body.details.length).toBeGreaterThanOrEqual(2);

    const withPassword = await request(app)
      .post("/api/v1/auth/register")
      .send({
        fullName: "Valid Name",
        email: "nopass@example.com",
        password: "ForbiddenPassword123",
      });
    expect(withPassword.status).toBe(422);
    expect(withPassword.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
  });

  it("Eligible resend replaces unused verification proof and cancels prior pending outbox job", async () => {
    await request(app)
      .post("/api/v1/auth/register")
      .set("X-Forwarded-For", "203.0.113.13")
      .send({ fullName: "Resend User", email: "resend@example.com" });

    const user = await db("users")
      .where({ email: "resend@example.com" })
      .first();
    const firstToken = await db("account_tokens")
      .where({ user_id: user.id })
      .first();
    const firstOutbox = await db("core_outbox_events")
      .where({ aggregate_id: user.id })
      .first();

    await db("account_tokens")
      .where({ id: firstToken.id })
      .update({ created_at: db.raw("clock_timestamp() - interval '65 seconds'") });
    const appAfterCooldown = createApp({
      config,
      db,
      logger: createLogger({ level: "silent" }),
    });

    const resendRes = await request(appAfterCooldown)
      .post("/api/v1/auth/resend-verification")
      .set("X-Forwarded-For", "203.0.113.13")
      .send({ email: "RESEND@example.com" });

    expect(resendRes.status).toBe(202);
    expect(resendRes.body).toEqual({ message: expect.any(String) });

    const oldToken = await db("account_tokens")
      .where({ id: firstToken.id })
      .first();
    expect(oldToken.revoked_at).not.toBeNull();

    const oldOutbox = await db("core_outbox_events")
      .where({ id: firstOutbox.id })
      .first();
    expect(oldOutbox.status).toBe("failed_terminal");
    expect(oldOutbox.last_error).toBe("superseded");
    expect(oldOutbox.payload.encrypted).toBeNull();

    const activeTokens = await db("account_tokens")
      .where({ user_id: user.id })
      .whereNull("revoked_at")
      .whereNull("consumed_at");
    expect(activeTokens).toHaveLength(1);
    expect(activeTokens[0].id).not.toBe(firstToken.id);
  });

  it("Cooldown, hourly threshold across register+resend, durable DB guard, and IP budget return 429 with Retry-After", async () => {
    // 1. Cross-endpoint 60s cooldown: /register then /resend-verification for same email
    const r1 = await request(app)
      .post("/api/v1/auth/register")
      .set("X-Forwarded-For", "203.0.113.20")
      .send({ fullName: "Cooldown User", email: "cooldown@example.com" });
    expect(r1.status).toBe(202);

    const r2 = await request(app)
      .post("/api/v1/auth/resend-verification")
      .set("X-Forwarded-For", "203.0.113.21") // different IP, same email
      .send({ email: "COOLDOWN@example.com" });
    expect(r2.status).toBe(429);
    expect(r2.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(Number(r2.headers["retry-after"])).toBeGreaterThan(0);

    // 2. Durable PostgreSQL account_tokens.created_at guard survives memory reset (fresh createApp)
    const restartedApp = createApp({
      config,
      db,
      logger: createLogger({ level: "silent" }),
    });
    const rDurable = await request(restartedApp)
      .post("/api/v1/auth/resend-verification")
      .set("X-Forwarded-For", "203.0.113.22")
      .send({ email: "cooldown@example.com" });
    expect(rDurable.status).toBe(429);
    expect(rDurable.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(Number(rDurable.headers["retry-after"])).toBeGreaterThan(0);

    // 3. Hourly threshold shared across /register + /resend-verification
    const fastHourlyCfg = buildTestConfig({
      RATE_LIMIT_EMAIL_COOLDOWN_SECONDS: "1",
      RATE_LIMIT_EMAIL_HOURLY_MAX: "2",
    });
    const fastHourlyApp = createApp({
      config: fastHourlyCfg,
      db,
      logger: createLogger({ level: "silent" }),
    });

    const h1 = await request(fastHourlyApp)
      .post("/api/v1/auth/register")
      .set("X-Forwarded-For", "203.0.113.30")
      .send({ fullName: "Hourly User", email: "hourly@example.com" });
    expect(h1.status).toBe(202);

    await new Promise((resolve) => setTimeout(resolve, 1100));

    const h2 = await request(fastHourlyApp)
      .post("/api/v1/auth/resend-verification")
      .set("X-Forwarded-For", "203.0.113.31")
      .send({ email: "hourly@example.com" });
    expect(h2.status).toBe(202);

    await new Promise((resolve) => setTimeout(resolve, 1100));

    const h3 = await request(fastHourlyApp)
      .post("/api/v1/auth/register")
      .set("X-Forwarded-For", "203.0.113.32")
      .send({ fullName: "Hourly User", email: "hourly@example.com" });
    expect(h3.status).toBe(429);
    expect(h3.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(Number(h3.headers["retry-after"])).toBeGreaterThan(0);

    // 4. Per-IP threshold on /register
    const ipLimitCfg = buildTestConfig({ RATE_LIMIT_REGISTER_IP_MAX: "2" });
    const ipApp = createApp({
      config: ipLimitCfg,
      db,
      logger: createLogger({ level: "silent" }),
    });
    expect(
      (
        await request(ipApp)
          .post("/api/v1/auth/register")
          .set("X-Forwarded-For", "203.0.113.40")
          .send({ fullName: "User One", email: "ip1@example.com" })
      ).status,
    ).toBe(202);
    expect(
      (
        await request(ipApp)
          .post("/api/v1/auth/register")
          .set("X-Forwarded-For", "203.0.113.40")
          .send({ fullName: "User Two", email: "ip2@example.com" })
      ).status,
    ).toBe(202);
    const ipBlocked = await request(ipApp)
      .post("/api/v1/auth/register")
      .set("X-Forwarded-For", "203.0.113.40")
      .send({ fullName: "User Three", email: "ip3@example.com" });
    expect(ipBlocked.status).toBe(429);
    expect(ipBlocked.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(Number(ipBlocked.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("Unknown and verified emails hit identical rate-limit outcomes without issuing proofs", async () => {
    const unknown1 = await request(app)
      .post("/api/v1/auth/resend-verification")
      .set("X-Forwarded-For", "203.0.113.50")
      .send({ email: "ghost@example.com" });
    expect(unknown1.status).toBe(202);

    const unknown2 = await request(app)
      .post("/api/v1/auth/resend-verification")
      .set("X-Forwarded-For", "203.0.113.50")
      .send({ email: "ghost@example.com" });
    expect(unknown2.status).toBe(429);
    expect(unknown2.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(Number(unknown2.headers["retry-after"])).toBeGreaterThan(0);

    const verified1 = await request(app)
      .post("/api/v1/auth/resend-verification")
      .set("X-Forwarded-For", "203.0.113.51")
      .send({ email: "customer@cinema.local" });
    expect(verified1.status).toBe(202);
    expect(verified1.body).toEqual(unknown1.body);

    const verified2 = await request(app)
      .post("/api/v1/auth/resend-verification")
      .set("X-Forwarded-For", "203.0.113.51")
      .send({ email: "customer@cinema.local" });
    expect(verified2.status).toBe(429);
    expect(verified2.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);

    expect(await db("account_tokens")).toHaveLength(0);
    expect(await db("core_outbox_events")).toHaveLength(0);
  });

  it("GET/page visit preserves proof, valid proof + compliant password activates without signing in, and replay fails", async () => {
    await request(app)
      .post("/api/v1/auth/register")
      .set("X-Forwarded-For", "203.0.113.60")
      .send({ fullName: "Activate Me", email: "activate@example.com" });

    const user = await db("users")
      .where({ email: "activate@example.com" })
      .first();
    const { secret } = await decryptLatestOutboxForUser(user.id);
    const rawToken = extractRawTokenFromUrl(secret.verificationUrl);

    // GET alone does not mutate or consume the proof
    const getRes = await request(app).get(
      `/api/v1/auth/verify-email?token=${encodeURIComponent(rawToken)}`,
    );
    expect(getRes.status).toBe(404);
    const tokenAfterGet = await db("account_tokens")
      .where({ user_id: user.id })
      .first();
    expect(tokenAfterGet.consumed_at).toBeNull();

    // Untrimmed password with leading/trailing spaces is preserved as-is
    const rawPassword = "  Valid Pass 2026!  ";
    const verifyRes = await request(app)
      .post("/api/v1/auth/verify-email")
      .set("X-Forwarded-For", "203.0.113.60")
      .send({ token: rawToken, password: rawPassword });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.headers["cache-control"]).toContain("no-store");
    expect(verifyRes.headers["set-cookie"]).toBeUndefined();
    expect(verifyRes.body).toEqual({ message: expect.any(String) });
    expect(verifyRes.body.accessToken).toBeUndefined();

    const verifiedUser = await db("users").where({ id: user.id }).first();
    expect(verifiedUser.email_verified_at).not.toBeNull();
    expect(verifiedUser.password_hash).toBeTruthy();
    expect(await bcrypt.compare(rawPassword, verifiedUser.password_hash)).toBe(
      true,
    );
    expect(
      await bcrypt.compare(rawPassword.trim(), verifiedUser.password_hash),
    ).toBe(false);

    const consumedToken = await db("account_tokens")
      .where({ id: tokenAfterGet.id })
      .first();
    expect(consumedToken.consumed_at).not.toBeNull();

    // Replaying the consumed proof fails with 400 AUTH_VERIFICATION_INVALID
    const replayRes = await request(app)
      .post("/api/v1/auth/verify-email")
      .set("X-Forwarded-For", "203.0.113.60")
      .send({ token: rawToken, password: "AnotherStrongPassword!" });
    expect(replayRes.status).toBe(400);
    expect(replayRes.body.code).toBe(ERROR_CODES.AUTH_VERIFICATION_INVALID);
  });

  it("Expired, revoked, or invalid proof fails with uniform 400 AUTH_VERIFICATION_INVALID without changing account state", async () => {
    const unknownRes = await request(app)
      .post("/api/v1/auth/verify-email")
      .set("X-Forwarded-For", "203.0.113.70")
      .send({ token: "non-existent-proof-token", password: "ValidPassword123!" });
    expect(unknownRes.status).toBe(400);
    expect(unknownRes.body.code).toBe(ERROR_CODES.AUTH_VERIFICATION_INVALID);

    // Expired proof (>= 24h)
    await request(app)
      .post("/api/v1/auth/register")
      .set("X-Forwarded-For", "203.0.113.70")
      .send({ fullName: "Expired User", email: "expired@example.com" });
    const expiredUser = await db("users")
      .where({ email: "expired@example.com" })
      .first();
    const { secret: expiredSecret } = await decryptLatestOutboxForUser(
      expiredUser.id,
    );
    await db("account_tokens")
      .where({ user_id: expiredUser.id })
      .update({ expires_at: db.raw("clock_timestamp() - interval '1 second'") });

    const expiredRes = await request(app)
      .post("/api/v1/auth/verify-email")
      .set("X-Forwarded-For", "203.0.113.70")
      .send({
        token: extractRawTokenFromUrl(expiredSecret.verificationUrl),
        password: "ValidPassword123!",
      });
    expect(expiredRes.status).toBe(400);
    expect(expiredRes.body.code).toBe(ERROR_CODES.AUTH_VERIFICATION_INVALID);
    expect(expiredRes.body.message).toBe(unknownRes.body.message);

    // Superseded/revoked proof
    await request(app)
      .post("/api/v1/auth/register")
      .set("X-Forwarded-For", "203.0.113.71")
      .send({ fullName: "Revoked User", email: "revoked@example.com" });
    const revokedUser = await db("users")
      .where({ email: "revoked@example.com" })
      .first();
    const { secret: firstSecret } = await decryptLatestOutboxForUser(
      revokedUser.id,
    );
    await db("account_tokens")
      .where({ user_id: revokedUser.id })
      .update({ created_at: db.raw("clock_timestamp() - interval '65 seconds'") });
    const freshApp = createApp({
      config,
      db,
      logger: createLogger({ level: "silent" }),
    });
    await request(freshApp)
      .post("/api/v1/auth/resend-verification")
      .set("X-Forwarded-For", "203.0.113.71")
      .send({ email: "revoked@example.com" });

    const revokedRes = await request(freshApp)
      .post("/api/v1/auth/verify-email")
      .set("X-Forwarded-For", "203.0.113.71")
      .send({
        token: extractRawTokenFromUrl(firstSecret.verificationUrl),
        password: "ValidPassword123!",
      });
    expect(revokedRes.status).toBe(400);
    expect(revokedRes.body.code).toBe(ERROR_CODES.AUTH_VERIFICATION_INVALID);
    expect(revokedRes.body.message).toBe(unknownRes.body.message);

    const stillUnverified = await db("users")
      .whereIn("id", [expiredUser.id, revokedUser.id]);
    for (const u of stillUnverified) {
      expect(u.email_verified_at).toBeNull();
      expect(u.password_hash).toBeNull();
    }
  });

  it("Non-compliant password (<8 bytes, >72 UTF-8 bytes, equals email or fullName) returns 422 and preserves unconsumed proof", async () => {
    await request(app)
      .post("/api/v1/auth/register")
      .set("X-Forwarded-For", "203.0.113.80")
      .send({ fullName: "Tran Van Bao", email: "bao.tran@example.com" });

    const user = await db("users")
      .where({ email: "bao.tran@example.com" })
      .first();
    const { secret } = await decryptLatestOutboxForUser(user.id);
    const rawToken = extractRawTokenFromUrl(secret.verificationUrl);

    const tooShort = await request(app)
      .post("/api/v1/auth/verify-email")
      .send({ token: rawToken, password: "short7!" });
    expect(tooShort.status).toBe(422);
    expect(tooShort.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // 25 Vietnamese 3-byte chars = 75 UTF-8 bytes (> 72 bytes)
    const tooLong = await request(app)
      .post("/api/v1/auth/verify-email")
      .send({ token: rawToken, password: "ệ".repeat(25) });
    expect(tooLong.status).toBe(422);
    expect(tooLong.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    const matchesEmail = await request(app)
      .post("/api/v1/auth/verify-email")
      .send({ token: rawToken, password: "BAO.TRAN@example.com" });
    expect(matchesEmail.status).toBe(422);
    expect(matchesEmail.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    const matchesName = await request(app)
      .post("/api/v1/auth/verify-email")
      .send({ token: rawToken, password: "tran van bao" });
    expect(matchesName.status).toBe(422);
    expect(matchesName.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // Proof must still be unconsumed and succeed with a valid password
    const tokenBeforeRetry = await db("account_tokens")
      .where({ user_id: user.id })
      .first();
    expect(tokenBeforeRetry.consumed_at).toBeNull();

    const successRetry = await request(app)
      .post("/api/v1/auth/verify-email")
      .send({ token: rawToken, password: "SafeCinemaPassword2026!" });
    expect(successRetry.status).toBe(200);
  });

  it("Core outbox worker relays verification job with valid S2S credentials and scrubs payload on 202 delivered", async () => {
    await request(app)
      .post("/api/v1/auth/register")
      .set("X-Request-Id", "req-outbox-ok")
      .send({ fullName: "Outbox User", email: "outbox.ok@example.com" });

    const user = await db("users")
      .where({ email: "outbox.ok@example.com" })
      .first();

    /** @type {Array<{ url: string, init: any }>} */
    const capturedCalls = [];
    const worker = createOutboxWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      fetchImpl: async (url, init) => {
        capturedCalls.push({ url: String(url), init });
        return new Response(
          JSON.stringify({ deliveryId: "ok", status: "queued" }),
          { status: 202, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    const result = await worker.processNext();
    expect(result.processed).toBe(true);
    expect(result.outcome).toBe("delivered");
    expect(capturedCalls).toHaveLength(1);

    const [{ url, init }] = capturedCalls;
    expect(url).toBe("http://notification:4002/api/v1/internal/notifications/jobs");
    expect(init.method).toBe("POST");
    expect(init.headers["X-API-Key"]).toBe(config.NOTIFICATION_S2S_API_KEY);
    expect(init.headers["X-Request-Id"]).toBe("req-outbox-ok");

    const bearer = String(init.headers.Authorization).replace(/^Bearer /, "");
    const verified = await jwtVerify(bearer, TEST_S2S_PUBLIC_KEY, {
      algorithms: ["EdDSA"],
      issuer: S2S_CONTRACTS.CORE_SERVICE_ISSUER,
      audience: S2S_CONTRACTS.NOTIFICATION_SERVICE_AUDIENCE,
    });
    expect(verified.payload.scope).toBe(S2S_CONTRACTS.NOTIFICATION_WRITE_SCOPE);
    expect((verified.payload.exp ?? 0) - (verified.payload.iat ?? 0)).toBeLessThanOrEqual(60);

    const body = JSON.parse(init.body);
    expect(body.templateType).toBe("email_verification");
    expect(body.recipientEmail).toBe("outbox.ok@example.com");
    expect(body.userId).toBe(user.id);
    expect(body.data.fullName).toBe("Outbox User");
    expect(body.data.expiresInHours).toBe(24);
    expect(extractRawTokenFromUrl(body.data.verificationUrl).length).toBeGreaterThanOrEqual(40);

    const deliveredRow = await db("core_outbox_events")
      .where({ aggregate_id: user.id })
      .first();
    expect(deliveredRow.status).toBe("delivered");
    expect(deliveredRow.attempts).toBe(1);
    expect(deliveredRow.locked_until).toBeNull();
    expect(deliveredRow.payload.encrypted).toBeNull();
    expect(deliveredRow.payload.payloadDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("Transient notification outages retry up to 6 attempts with backoff and scrub on terminal 4xx or expiry", async () => {
    // 1. Transient 503 retries up to 6 attempts then marks failed_terminal and scrubs
    await request(app)
      .post("/api/v1/auth/register")
      .send({ fullName: "Retry User", email: "retry.outbox@example.com" });
    const retryUser = await db("users")
      .where({ email: "retry.outbox@example.com" })
      .first();

    let callCount = 0;
    const transientWorker = createOutboxWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      fetchImpl: async () => {
        callCount += 1;
        return new Response(JSON.stringify({ code: "INTERNAL_ERROR" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const res = await transientWorker.processNext();
      expect(res.processed).toBe(true);
      const row = await db("core_outbox_events")
        .where({ aggregate_id: retryUser.id })
        .first();
      expect(row.attempts).toBe(attempt);
      if (attempt < 6) {
        expect(row.status).toBe("pending");
        expect(row.payload.encrypted).not.toBeNull();
        // Advance eligibility for next deterministic attempt
        await db("core_outbox_events")
          .where({ id: row.id })
          .update({ next_retry_at: db.raw("clock_timestamp() - interval '1 second'") });
      } else {
        expect(row.status).toBe("failed_terminal");
        expect(row.payload.encrypted).toBeNull();
      }
    }
    expect(callCount).toBe(6);

    // 2. Terminal 409 stops immediately on attempt 1 and scrubs
    await request(app)
      .post("/api/v1/auth/register")
      .send({ fullName: "Conflict User", email: "conflict.outbox@example.com" });
    const conflictUser = await db("users")
      .where({ email: "conflict.outbox@example.com" })
      .first();

    const conflictWorker = createOutboxWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      fetchImpl: async () =>
        new Response(JSON.stringify({ code: "CONFLICT" }), { status: 409 }),
    });
    const conflictResult = await conflictWorker.processNext();
    expect(conflictResult.outcome).toBe("failed_terminal");

    const conflictRow = await db("core_outbox_events")
      .where({ aggregate_id: conflictUser.id })
      .first();
    expect(conflictRow.status).toBe("failed_terminal");
    expect(conflictRow.attempts).toBe(1);
    expect(conflictRow.payload.encrypted).toBeNull();

    // 3. Proof expired before delivery -> stops without calling Notification and scrubs
    await request(app)
      .post("/api/v1/auth/register")
      .send({ fullName: "Expired Outbox", email: "expired.outbox@example.com" });
    const expUser = await db("users")
      .where({ email: "expired.outbox@example.com" })
      .first();
    const expRowBefore = await db("core_outbox_events")
      .where({ aggregate_id: expUser.id })
      .first();
    await db("core_outbox_events")
      .where({ id: expRowBefore.id })
      .update({
        payload: {
          ...expRowBefore.payload,
          sendBefore: new Date(Date.now() - 10_000).toISOString(),
        },
      });

    let expiredCalls = 0;
    const expiredWorker = createOutboxWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      fetchImpl: async () => {
        expiredCalls += 1;
        return new Response("{}", { status: 202 });
      },
    });
    const expResult = await expiredWorker.processNext();
    expect(expResult.outcome).toBe("expired");
    expect(expiredCalls).toBe(0);

    const expRowAfter = await db("core_outbox_events")
      .where({ id: expRowBefore.id })
      .first();
    expect(expRowAfter.status).toBe("failed_terminal");
    expect(expRowAfter.payload.encrypted).toBeNull();

    // 4. TimeoutError retries and expired 60s lease reclaims without resetting attempt counter
    await request(app)
      .post("/api/v1/auth/register")
      .send({ fullName: "Timeout Lease", email: "timeout.lease@example.com" });
    const leaseUser = await db("users")
      .where({ email: "timeout.lease@example.com" })
      .first();

    const timeoutWorker = createOutboxWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      fetchImpl: async () => {
        const err = new Error("Request timed out");
        err.name = "TimeoutError";
        throw err;
      },
    });
    const tRes = await timeoutWorker.processNext();
    expect(tRes.outcome).toBe("retrying");

    const afterTimeout = await db("core_outbox_events")
      .where({ aggregate_id: leaseUser.id })
      .first();
    expect(afterTimeout.attempts).toBe(1);
    expect(afterTimeout.last_error).toBe("http_timeout");

    // Simulate a crashed worker leaving status='processing' with an expired 60s lease
    await db("core_outbox_events")
      .where({ id: afterTimeout.id })
      .update({
        status: "processing",
        locked_until: db.raw("clock_timestamp() - interval '5 seconds'"),
      });

    const reclaimWorker = createOutboxWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      fetchImpl: async () =>
        new Response(JSON.stringify({ deliveryId: "ok", status: "queued" }), {
          status: 202,
        }),
    });
    const reclaimRes = await reclaimWorker.processNext();
    expect(reclaimRes.outcome).toBe("delivered");

    const reclaimedRow = await db("core_outbox_events")
      .where({ id: afterTimeout.id })
      .first();
    expect(reclaimedRow.status).toBe("delivered");
    expect(reclaimedRow.attempts).toBe(2);
    expect(reclaimedRow.payload.encrypted).toBeNull();
  });
});
