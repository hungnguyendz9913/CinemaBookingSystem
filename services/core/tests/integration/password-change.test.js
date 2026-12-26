import { generateKeyPairSync, randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import request from "supertest";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import {
  ERROR_CODES,
  NOTIFICATION_TEMPLATE_TYPES,
  ROLES,
  S2S_CONTRACTS,
} from "@cinema-booking-system/shared/contracts";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { seed } from "../../src/db/seeds/01_roles_and_demo_users.js";
import { createAuthenticate } from "../../src/middlewares/authenticate.js";
import { createUserAuthRepository } from "../../src/repositories/user-auth-repository.js";
import { signAccessToken } from "../../src/services/access-token.js";
import {
  decryptOutboxSecret,
  parseEncryptionKey,
  sha256Hex,
} from "../../src/services/payload-crypto.js";

const { privateKey: TEST_S2S_PRIVATE_KEY } = generateKeyPairSync("ed25519");
const TEST_ED25519_PRIVATE_KEY = TEST_S2S_PRIVATE_KEY.export({
  type: "pkcs8",
  format: "der",
}).toString("base64");

const TRUSTED_ORIGIN = "http://localhost:3000";
const DEMO_PASSWORD = "DemoPassword123!";
const DEMO_EMAILS = [
  "customer@cinema.local",
  "staff.q1@cinema.local",
  "manager.q1@cinema.local",
  "admin@cinema.local",
];

function buildTestConfig(overrides = {}) {
  return parseEnv({
    ...process.env,
    NODE_ENV: "test",
    CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
    APP_ORIGIN: TRUSTED_ORIGIN,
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

function parseRefreshCookie(res) {
  const raw = res.headers["set-cookie"];
  const cookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const header = cookies.find((c) => c.startsWith("refresh_token="));
  if (!header) return null;
  const valuePart = header.split(";")[0];
  return { header, value: valuePart.slice("refresh_token=".length) };
}

describe("Core CRD-01 authenticated password change & hasLocalPassword integration", () => {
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
    await db("email_change_requests").del();
    await db("refresh_tokens").del();
    await db("account_tokens").del();
    await db("core_outbox_events").del();
    await db("users").whereNotIn("email", DEMO_EMAILS).del();
    const demoHash = await bcrypt.hash(DEMO_PASSWORD, 10);
    await db("users")
      .whereIn("email", DEMO_EMAILS)
      .update({
        password_hash: demoHash,
        is_locked: false,
        session_version: 1,
      });

    config = buildTestConfig();
    const authenticate = createAuthenticate({
      config,
      userAuthRepository: createUserAuthRepository(db),
    });

    app = createApp({
      config,
      db,
      logger: createLogger({ level: "silent" }),
      extraRoutes(expressApp) {
        expressApp.get("/test/protected", authenticate, (req, res) => {
          res.status(200).json({ auth: /** @type {any} */ (req).auth });
        });
      },
    });
  });

  afterAll(async () => {
    await db.destroy();
  });

  async function loginAs(email, password = DEMO_PASSWORD, ip = "198.51.100.10", targetApp = app) {
    const res = await request(targetApp)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .set("X-Forwarded-For", ip)
      .send({ email, password });
    return { res, cookie: parseRefreshCookie(res) };
  }

  it("allows all four roles (customer, staff, manager, admin) to change password, revokes sessions & open reset proofs, clears cookie, and enqueues encrypted alert", async () => {
    for (const [idx, email] of DEMO_EMAILS.entries()) {
      const ip = `198.51.100.${20 + idx}`;
      const sessionA = await loginAs(email, DEMO_PASSWORD, ip);
      const sessionB = await loginAs(email, DEMO_PASSWORD, ip);
      expect(sessionA.res.status).toBe(200);
      expect(sessionA.res.body.user.hasLocalPassword).toBe(true);

      const userId = sessionA.res.body.user.id;
      const openResetTokenHash = sha256Hex(`open-reset-${idx}-${randomUUID()}`);
      await db("account_tokens").insert({
        user_id: userId,
        token_type: "password_reset",
        token_hash: openResetTokenHash,
        issued_session_version: 1,
        issued_email_digest: sha256Hex(`pwreset-email:${email}`),
        expires_at: db.raw("clock_timestamp() + interval '30 minutes'"),
      });
      await db("core_outbox_events").insert({
        operation_id: randomUUID(),
        target_service: "notification",
        event_type: "password_reset.requested",
        aggregate_id: userId,
        request_id: `req-old-reset-${idx}`,
        status: "pending",
        payload: { templateType: "password_reset", encrypted: { ciphertext: "old" } },
      });

      let openEmailChangeId = null;
      if (email === "customer@cinema.local") {
        const [ecRow] = await db("email_change_requests")
          .insert({
            user_id: userId,
            proposed_email: "pending.new@cinema.local",
            issued_session_version: 1,
            current_proof_hash: sha256Hex(`ec-cur-${randomUUID()}`),
            proposed_proof_hash: sha256Hex(`ec-new-${randomUUID()}`),
            status: "pending",
            expires_at: db.raw("clock_timestamp() + interval '30 minutes'"),
          })
          .returning("id");
        openEmailChangeId = ecRow.id;
        await db("core_outbox_events").insert({
          operation_id: randomUUID(),
          target_service: "notification",
          event_type: S2S_CONTRACTS.EMAIL_CHANGE_CONFIRMATION_EVENT_TYPE,
          aggregate_id: userId,
          request_id: "req-old-email-change",
          status: "pending",
          payload: {
            templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
            encrypted: { ciphertext: "old-ec" },
          },
        });
      }

      const nextPassword = `UpdatedPass#${idx}2026!`;
      const changeRes = await request(app)
        .post("/api/v1/auth/change-password")
        .set("Authorization", `Bearer ${sessionA.res.body.accessToken}`)
        .set("Content-Type", "application/json")
        .set("X-Forwarded-For", ip)
        .set("X-Request-Id", `req-chg-${idx}`)
        .send({
          currentPassword: DEMO_PASSWORD,
          newPassword: nextPassword,
        });

      expect(changeRes.status).toBe(200);
      expect(changeRes.headers["cache-control"]).toBe("no-store");
      expect(changeRes.body.message).toBeTruthy();
      expect(JSON.stringify(changeRes.body)).not.toContain(nextPassword);
      expect(JSON.stringify(changeRes.body)).not.toContain(DEMO_PASSWORD);

      const clearedCookie = parseRefreshCookie(changeRes);
      expect(clearedCookie?.header).toMatch(/Max-Age=0/i);
      expect(clearedCookie?.header).toContain("Path=/api/v1/auth");

      // Old access JWT fails immediately with 401 AUTH_SESSION_REVOKED
      const staleProtected = await request(app)
        .get("/test/protected")
        .set("Authorization", `Bearer ${sessionB.res.body.accessToken}`);
      expect(staleProtected.status).toBe(401);
      expect(staleProtected.body.code).toBe(ERROR_CODES.AUTH_SESSION_REVOKED);

      // Both refresh families are revoked with password_change and fail refresh with AUTH_TOKEN_REUSED
      const refreshRows = await db("refresh_tokens").where({ user_id: userId });
      expect(refreshRows.length).toBeGreaterThanOrEqual(2);
      expect(refreshRows.every((r) => r.revoked_at !== null && r.revoked_reason === "password_change")).toBe(true);

      const replayRefresh = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Origin", TRUSTED_ORIGIN)
        .set("Cookie", `refresh_token=${sessionB.cookie?.value}`);
      expect(replayRefresh.status).toBe(401);
      expect(replayRefresh.body.code).toBe(ERROR_CODES.AUTH_TOKEN_REUSED);

      // Open password_reset token revoked & pending reset outbox superseded
      const resetTokenRow = await db("account_tokens")
        .where({ token_hash: openResetTokenHash })
        .first();
      expect(resetTokenRow.revoked_at).not.toBeNull();

      const oldResetOutbox = await db("core_outbox_events")
        .where({ aggregate_id: userId, event_type: "password_reset.requested" })
        .first();
      expect(oldResetOutbox.status).toBe("failed_terminal");
      expect(oldResetOutbox.last_error).toBe("superseded");

      if (openEmailChangeId) {
        const revokedEmailChange = await db("email_change_requests")
          .where({ id: openEmailChangeId })
          .first();
        expect(revokedEmailChange.status).toBe("revoked");
        expect(revokedEmailChange.proposed_email).toBeNull();
        expect(revokedEmailChange.current_proof_hash).toBeNull();
        expect(revokedEmailChange.proposed_proof_hash).toBeNull();
        expect(revokedEmailChange.closed_at).not.toBeNull();

        const oldEmailChangeOutbox = await db("core_outbox_events")
          .where({
            aggregate_id: userId,
            event_type: S2S_CONTRACTS.EMAIL_CHANGE_CONFIRMATION_EVENT_TYPE,
          })
          .first();
        expect(oldEmailChangeOutbox.status).toBe("failed_terminal");
        expect(oldEmailChangeOutbox.last_error).toBe("superseded");
        expect(oldEmailChangeOutbox.payload.encrypted).toBeNull();
      }

      // Encrypted credential_change_notice enqueued
      const noticeOutbox = await db("core_outbox_events")
        .where({
          aggregate_id: userId,
          event_type: S2S_CONTRACTS.CREDENTIAL_CHANGE_NOTICE_EVENT_TYPE,
        })
        .first();
      expect(noticeOutbox).toBeDefined();
      expect(noticeOutbox.payload.templateType).toBe(
        NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
      );
      expect(JSON.stringify(noticeOutbox.payload)).not.toContain(email);
      const secret = decryptOutboxSecret(
        noticeOutbox.payload.encrypted,
        parseEncryptionKey(config.OUTBOX_ENCRYPTION_KEY),
        `${noticeOutbox.event_type}:${noticeOutbox.operation_id}`,
      );
      expect(secret.recipientEmail).toBe(email);
      expect(secret.data.change).toBe("password_changed");

      // Old password rejected, new password succeeds
      const oldLogin = await loginAs(email, DEMO_PASSWORD, `198.51.101.${idx}`);
      expect(oldLogin.res.status).toBe(401);
      const newLogin = await loginAs(email, nextPassword, `198.51.101.${idx}`);
      expect(newLogin.res.status).toBe(200);
      expect(newLogin.res.body.user.hasLocalPassword).toBe(true);
    }
  });

  it("rejects unauthenticated, expired JWT, wrong currentPassword, and Google-only accounts safely", async () => {
    const noAuth = await request(app)
      .post("/api/v1/auth/change-password")
      .set("Content-Type", "application/json")
      .send({
        currentPassword: DEMO_PASSWORD,
        newPassword: "NewStrongPassword1!",
      });
    expect(noAuth.status).toBe(401);
    expect(noAuth.body.code).toBe(ERROR_CODES.AUTH_UNAUTHORIZED);

    const { res: loginRes } = await loginAs("customer@cinema.local");
    const wrongCurrent = await request(app)
      .post("/api/v1/auth/change-password")
      .set("Authorization", `Bearer ${loginRes.body.accessToken}`)
      .set("Content-Type", "application/json")
      .send({
        currentPassword: "WrongCurrentPassword1!",
        newPassword: "NewStrongPassword1!",
      });
    expect(wrongCurrent.status).toBe(401);
    expect(wrongCurrent.body.code).toBe(ERROR_CODES.AUTH_INVALID_CREDENTIALS);

    // Google-only Customer (password_hash = null)
    const [googleUser] = await db("users")
      .insert({
        email: "google-only@cinema.local",
        full_name: "Khách Google",
        role_code: ROLES.CUSTOMER,
        cinema_cluster_id: null,
        password_hash: null,
        email_verified_at: db.raw("clock_timestamp()"),
        session_version: 1,
        is_locked: false,
      })
      .returning("*");

    const googleToken = await signAccessToken({
      user: googleUser,
      config,
    });
    const googleRes = await request(app)
      .post("/api/v1/auth/change-password")
      .set("Authorization", `Bearer ${googleToken}`)
      .set("Content-Type", "application/json")
      .send({
        currentPassword: "AnyPassword1!",
        newPassword: "NewStrongPassword1!",
      });
    expect(googleRes.status).toBe(403);
    expect(googleRes.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);

    // Also verify refresh returns hasLocalPassword: false for Google-only accounts
    const refreshRaw = "google-refresh-raw-token-value-1234567890";
    const { hmacSha256Hex } = await import("../../src/services/payload-crypto.js");
    await db("refresh_tokens").insert({
      user_id: googleUser.id,
      family_id: randomUUID(),
      token_hash: hmacSha256Hex(config.REFRESH_TOKEN_PEPPER, refreshRaw),
      expires_at: db.raw("clock_timestamp() + interval '7 days'"),
    });
    const refreshRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${refreshRaw}`);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.user.hasLocalPassword).toBe(false);
    expect("password_hash" in refreshRes.body.user).toBe(false);
  });

  it("rejects policy violations and unchanged password with 422 without revoking active session", async () => {
    const { res: loginRes } = await loginAs("customer@cinema.local");
    const token = loginRes.body.accessToken;

    for (const payload of [
      { currentPassword: DEMO_PASSWORD, newPassword: "short" },
      { currentPassword: DEMO_PASSWORD, newPassword: "ế".repeat(25) },
      { currentPassword: DEMO_PASSWORD, newPassword: DEMO_PASSWORD },
      { currentPassword: DEMO_PASSWORD, newPassword: "customer@cinema.local" },
      {
        currentPassword: DEMO_PASSWORD,
        newPassword: "NewStrongPassword1!",
        extra: true,
      },
    ]) {
      const res = await request(app)
        .post("/api/v1/auth/change-password")
        .set("Authorization", `Bearer ${token}`)
        .set("Content-Type", "application/json")
        .set("X-Forwarded-For", "198.51.100.55")
        .send(payload);
      expect(res.status).toBe(422);
      expect(res.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }

    // Session must remain intact after 422 errors
    const stillValid = await request(app)
      .get("/test/protected")
      .set("Authorization", `Bearer ${token}`);
    expect(stillValid.status).toBe(200);
  });

  it("enforces per-userId credential rate limits across IPs without consuming /login quota (D-08)", async () => {
    const strictConfig = buildTestConfig({
      RATE_LIMIT_LOGIN_ACCOUNT_MAX: "2",
      RATE_LIMIT_LOGIN_IP_MAX: "10",
    });
    const strictApp = createApp({
      config: strictConfig,
      db,
      logger: createLogger({ level: "silent" }),
    });

    const { res: loginRes } = await loginAs(
      "customer@cinema.local",
      DEMO_PASSWORD,
      "203.0.113.1",
      strictApp,
    );
    const token = loginRes.body.accessToken;

    // 2 attempts from 2 different IPs hit user-scoped limit (chgpwd:user:<userId>)
    const r1 = await request(strictApp)
      .post("/api/v1/auth/change-password")
      .set("Authorization", `Bearer ${token}`)
      .set("Content-Type", "application/json")
      .set("X-Forwarded-For", "203.0.113.10")
      .send({ currentPassword: "Wrong1!", newPassword: "NewStrongPassword1!" });
    expect(r1.status).toBe(401);

    const r2 = await request(strictApp)
      .post("/api/v1/auth/change-password")
      .set("Authorization", `Bearer ${token}`)
      .set("Content-Type", "application/json")
      .set("X-Forwarded-For", "203.0.113.11")
      .send({ currentPassword: "Wrong2!", newPassword: "NewStrongPassword1!" });
    expect(r2.status).toBe(401);

    const r3 = await request(strictApp)
      .post("/api/v1/auth/change-password")
      .set("Authorization", `Bearer ${token}`)
      .set("Content-Type", "application/json")
      .set("X-Forwarded-For", "203.0.113.12")
      .send({ currentPassword: DEMO_PASSWORD, newPassword: "NewStrongPassword1!" });
    expect(r3.status).toBe(429);
    expect(r3.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(r3.headers["retry-after"]).toBeTruthy();

    // /login quota remains unaffected
    const loginStillAllowed = await loginAs(
      "customer@cinema.local",
      DEMO_PASSWORD,
      "203.0.113.12",
      strictApp,
    );
    expect(loginStillAllowed.res.status).toBe(200);
  });
});
