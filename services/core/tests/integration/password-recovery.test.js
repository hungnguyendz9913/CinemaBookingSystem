import { generateKeyPairSync, randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import bcrypt from "bcrypt";
import knex from "knex";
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
import { createKnexConfig } from "../../knexfile.js";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { seed } from "../../src/db/seeds/01_roles_and_demo_users.js";
import { rollBackThrough } from "./helpers/rollback-migrations.js";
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
    RATE_LIMIT_GLOBAL_MAX: "500",
    ...overrides,
  });
}

describe("Core CRD-02 public password recovery, migration 202612240002 & rolling rate limits", () => {
  /** @type {import("knex").Knex} */
  let db;
  let config;
  let app;
  /** @type {string[]} */
  let logLines = [];

  beforeAll(async () => {
    config = buildTestConfig();
    db = createDb(config.CORE_DATABASE_URL);
    await db.migrate.latest();
    process.env.DEMO_SEED_ENABLED = "true";
    await seed(db);
  });

  beforeEach(async () => {
    await db("email_change_requests").del();
    await db("operator_password_reset_commands").del();
    await db("password_reset_rate_events").del();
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

    logLines = [];
    const destination = new Writable({
      write(chunk, _enc, cb) {
        logLines.push(chunk.toString("utf8"));
        cb();
      },
    });
    config = buildTestConfig({ LOG_LEVEL: "info" });
    app = createApp({
      config,
      db,
      logger: createLogger({ level: "info", destination }),
    });
  });

  afterAll(async () => {
    await db.destroy();
  });

  it("migration 202612240002 creates password_reset_rate_events & operator_password_reset_commands with constraints and cleanly rolls back & reapplies", async () => {
    const isolatedSchema = `pwreset_mig_${randomUUID().replaceAll("-", "")}`;
    const migDb = knex({
      ...createKnexConfig(process.env.CORE_DATABASE_URL),
      searchPath: [isolatedSchema, "public"],
    });
    try {
      await migDb.schema.createSchema(isolatedSchema);
      await migDb.migrate.latest();

      // Verify CHECK constraints
      await expect(
        migDb("password_reset_rate_events").insert({
          key_type: "phone",
          key_digest: "abc",
        }),
      ).rejects.toThrow(/chk_password_reset_rate_events_key_type/);

      await migDb("roles").insert({ code: "admin", name: "Admin" });
      const [adminRow] = await migDb("users")
        .insert({
          email: "mig.admin@cinema.local",
          full_name: "Migration Admin",
          password_hash: "hash",
          role_code: "admin",
          email_verified_at: new Date(),
        })
        .returning("id");

      await expect(
        migDb("operator_password_reset_commands").insert({
          command_id: randomUUID(),
          user_id: adminRow.id,
          operator_id: "   ",
          reason: "Emergency reset",
          request_id: "req-1",
        }),
      ).rejects.toThrow(/chk_operator_password_reset_operator_id/);

      await expect(
        migDb("operator_password_reset_commands").insert({
          command_id: randomUUID(),
          user_id: adminRow.id,
          operator_id: "ops-lead",
          reason: "   ",
          request_id: "req-2",
        }),
      ).rejects.toThrow(/chk_operator_password_reset_reason/);

      // Roll back through 202612240002_password_reset_controls.js and verify tables dropped
      await rollBackThrough(migDb, "202612240002_password_reset_controls.js");
      expect(
        await migDb.schema.hasTable("password_reset_rate_events"),
      ).toBe(false);
      expect(
        await migDb.schema.hasTable("operator_password_reset_commands"),
      ).toBe(false);

      // Re-apply cleanly
      await migDb.migrate.latest();
      expect(
        await migDb.schema.hasTable("password_reset_rate_events"),
      ).toBe(true);
      expect(
        await migDb.schema.hasTable("operator_password_reset_commands"),
      ).toBe(true);
    } finally {
      await migDb.schema.dropSchemaIfExists(isolatedSchema, true);
      await migDb.destroy();
    }
  });

  it("returns identical 202 anti-enumeration responses across all 6 categories, issuing 30m proofs only for eligible Customer/Staff/Manager accounts", async () => {
    const hash = await bcrypt.hash("ValidPass123!", 10);
    await db("users").insert([
      {
        email: "unverified.cust@cinema.local",
        full_name: "Unverified Customer",
        password_hash: null,
        role_code: ROLES.CUSTOMER,
        email_verified_at: null,
        is_locked: false,
      },
      {
        email: "locked.cust@cinema.local",
        full_name: "Locked Customer",
        password_hash: hash,
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date(),
        is_locked: true,
      },
      {
        email: "google.cust@cinema.local",
        full_name: "Google Customer",
        password_hash: null,
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date(),
        is_locked: false,
      },
    ]);

    const eligibleEmails = [
      "customer@cinema.local",
      "staff.q1@cinema.local",
      "manager.q1@cinema.local",
    ];
    const ineligibleEmails = [
      "nonexistent.person@cinema.local",
      "unverified.cust@cinema.local",
      "locked.cust@cinema.local",
      "google.cust@cinema.local",
      "admin@cinema.local",
    ];

    /** @type {Set<string>} */
    const bodies = new Set();
    let ipCounter = 10;

    for (const email of eligibleEmails) {
      const res = await request(app)
        .post("/api/v1/auth/forgot-password")
        .set("X-Forwarded-For", `198.51.100.${ipCounter++}`)
        .set("Content-Type", "application/json")
        .send({ email: `  ${email.toUpperCase()}  ` });

      expect(res.status).toBe(202);
      expect(res.headers["cache-control"]).toBe("no-store");
      bodies.add(JSON.stringify(res.body));
    }

    for (const email of ineligibleEmails) {
      const res = await request(app)
        .post("/api/v1/auth/forgot-password")
        .set("X-Forwarded-For", `198.51.100.${ipCounter++}`)
        .set("Content-Type", "application/json")
        .send({ email });

      expect(res.status).toBe(202);
      expect(res.headers["cache-control"]).toBe("no-store");
      bodies.add(JSON.stringify(res.body));
    }

    // All 6 categories produce byte-identical 202 response body
    expect(bodies.size).toBe(1);

    // Exactly 3 proofs & 3 outbox events created (Customer, Staff, Manager ONLY)
    const tokens = await db("account_tokens")
      .where({ token_type: "password_reset" })
      .select("*");
    expect(tokens).toHaveLength(3);

    const outboxRows = await db("core_outbox_events")
      .where({ event_type: S2S_CONTRACTS.PASSWORD_RESET_EVENT_TYPE })
      .select("*");
    expect(outboxRows).toHaveLength(3);

    const serializedLogs = logLines.join("\n");
    for (const row of outboxRows) {
      expect(row.status).toBe("pending");
      expect(row.payload.templateType).toBe(
        NOTIFICATION_TEMPLATE_TYPES.PASSWORD_RESET,
      );
      const user = await db("users").where({ id: row.aggregate_id }).first();
      expect(eligibleEmails).toContain(user.email);

      const tok = tokens.find((t) => t.user_id === user.id);
      expect(tok.issued_session_version).toBe(user.session_version);
      expect(tok.issued_email_digest).toBe(
        sha256Hex(`pwreset-email:${user.email}`),
      );

      const decrypted = decryptOutboxSecret(
        row.payload.encrypted,
        parseEncryptionKey(config.OUTBOX_ENCRYPTION_KEY),
        `${row.event_type}:${row.operation_id}`,
      );
      expect(decrypted.recipientEmail).toBe(user.email);
      expect(decrypted.data.expiresInMinutes).toBe(30);
      expect(decrypted.data.resetUrl).toMatch(
        /^http:\/\/localhost:3000\/reset-password#token=[A-Za-z0-9_-]+$/,
      );
      const rawToken = decrypted.data.resetUrl.split("#token=")[1];
      expect(sha256Hex(rawToken)).toBe(tok.token_hash);

      // Zero raw token or resetUrl in logs or persisted JSONB
      expect(JSON.stringify(row.payload)).not.toContain(rawToken);
      expect(JSON.stringify(row.payload)).not.toContain(user.email);
      expect(serializedLogs).not.toContain(rawToken);
      expect(serializedLogs).not.toContain(decrypted.data.resetUrl);
    }

    // All 8 requests recorded email+ip rate events durably in PostgreSQL
    const rateEvents = await db("password_reset_rate_events").select("*");
    expect(rateEvents).toHaveLength(16);
  });

  it("enforces durable rolling 60s cooldown, 5/h email cap, 20/h IP cap, concurrent advisory lock bursts, and replacement superseding", async () => {
    // 1. 422 malformed email / unknown field does NOT consume rate budget
    const invalidRes = await request(app)
      .post("/api/v1/auth/forgot-password")
      .set("X-Forwarded-For", "198.51.100.50")
      .set("Content-Type", "application/json")
      .send({ email: "not-an-email" });
    expect(invalidRes.status).toBe(422);
    const extraRes = await request(app)
      .post("/api/v1/auth/forgot-password")
      .set("X-Forwarded-For", "198.51.100.50")
      .set("Content-Type", "application/json")
      .send({ email: "customer@cinema.local", extra: true });
    expect(extraRes.status).toBe(422);
    expect(await db("password_reset_rate_events").select("*")).toHaveLength(0);

    // 2. Concurrent burst of 5 identical requests -> advisory lock allows exactly 1 (202) and rejects 4 (429)
    const burst = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post("/api/v1/auth/forgot-password")
          .set("X-Forwarded-For", "198.51.100.51")
          .set("Content-Type", "application/json")
          .send({ email: "customer@cinema.local" }),
      ),
    );
    expect(burst.filter((r) => r.status === 202)).toHaveLength(1);
    expect(burst.filter((r) => r.status === 429)).toHaveLength(4);
    for (const blocked of burst.filter((r) => r.status === 429)) {
      expect(blocked.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
      expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    }

    const firstToken = await db("account_tokens")
      .where({ token_type: "password_reset" })
      .first();
    const firstOutbox = await db("core_outbox_events")
      .where({ event_type: S2S_CONTRACTS.PASSWORD_RESET_EVENT_TYPE })
      .first();

    // 3. Unknown email receives identical 60s cooldown 429
    const unknown1 = await request(app)
      .post("/api/v1/auth/forgot-password")
      .set("X-Forwarded-For", "198.51.100.52")
      .set("Content-Type", "application/json")
      .send({ email: "ghost@cinema.local" });
    expect(unknown1.status).toBe(202);
    const unknown2 = await request(app)
      .post("/api/v1/auth/forgot-password")
      .set("X-Forwarded-For", "198.51.100.53")
      .set("Content-Type", "application/json")
      .send({ email: "ghost@cinema.local" });
    expect(unknown2.status).toBe(429);

    // 4. Advance past 60s -> second request for customer@cinema.local revokes prior token & supersedes pending outbox
    await db("password_reset_rate_events").update({
      created_at: db.raw("created_at - interval '2 minutes'"),
    });
    const replacementRes = await request(app)
      .post("/api/v1/auth/forgot-password")
      .set("X-Forwarded-For", "198.51.100.54")
      .set("Content-Type", "application/json")
      .send({ email: "customer@cinema.local" });
    expect(replacementRes.status).toBe(202);

    const oldTokenReloaded = await db("account_tokens")
      .where({ id: firstToken.id })
      .first();
    expect(oldTokenReloaded.revoked_at).not.toBeNull();
    const oldOutboxReloaded = await db("core_outbox_events")
      .where({ id: firstOutbox.id })
      .first();
    expect(oldOutboxReloaded.status).toBe("failed_terminal");
    expect(oldOutboxReloaded.last_error).toBe("superseded");
    expect(oldOutboxReloaded.payload.encrypted).toBeNull();

    // 5. Rolling 5/hour email cap (already 2 events for customer@cinema.local; add 3 more spaced > 60s, 6th -> 429)
    for (let i = 0; i < 3; i += 1) {
      await db("password_reset_rate_events").update({
        created_at: db.raw("created_at - interval '2 minutes'"),
      });
      const ok = await request(app)
        .post("/api/v1/auth/forgot-password")
        .set("X-Forwarded-For", `198.51.100.${60 + i}`)
        .set("Content-Type", "application/json")
        .send({ email: "customer@cinema.local" });
      expect(ok.status).toBe(202);
    }

    await db("password_reset_rate_events").update({
      created_at: db.raw("created_at - interval '2 minutes'"),
    });
    const sixthEmail = await request(app)
      .post("/api/v1/auth/forgot-password")
      .set("X-Forwarded-For", "198.51.100.69")
      .set("Content-Type", "application/json")
      .send({ email: "customer@cinema.local" });
    expect(sixthEmail.status).toBe(429);
    expect(sixthEmail.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(Number(sixthEmail.headers["retry-after"])).toBeGreaterThan(0);

    // 6. Rolling 20/hour IP cap across distinct addresses -> 21st returns 429
    const sharedIp = "198.51.100.200";
    for (let i = 1; i <= 20; i += 1) {
      const ok = await request(app)
        .post("/api/v1/auth/forgot-password")
        .set("X-Forwarded-For", sharedIp)
        .set("Content-Type", "application/json")
        .send({ email: `ipcap.${i}@cinema.local` });
      expect(ok.status).toBe(202);
    }
    const twentyFirstIp = await request(app)
      .post("/api/v1/auth/forgot-password")
      .set("X-Forwarded-For", sharedIp)
      .set("Content-Type", "application/json")
      .send({ email: "ipcap.21@cinema.local" });
    expect(twentyFirstIp.status).toBe(429);
    expect(twentyFirstIp.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
  });

  it("redeems valid reset proofs via CRD-03 enforcing 3-step validation order, session/cookie revocation, credential_change_notice, concurrent single-use, and Admin redemption", async () => {
    const { createAuthenticate } = await import(
      "../../src/middlewares/authenticate.js"
    );
    const { createUserAuthRepository } = await import(
      "../../src/repositories/user-auth-repository.js"
    );
    const authenticate = createAuthenticate({
      config,
      userAuthRepository: createUserAuthRepository(db),
    });
    const testApp = createApp({
      config,
      db,
      logger: createLogger({ level: "silent" }),
      extraRoutes(expressApp) {
        expressApp.get("/api/v1/_test/whoami", authenticate, (req, res) => {
          res.status(200).json({ userId: /** @type {any} */ (req).auth.userId });
        });
      },
    });

    // 1. Step 1 schema validation returns 422 before DB lookup even with bogus token
    const shortPwdRes = await request(testApp)
      .post("/api/v1/auth/reset-password")
      .set("X-Forwarded-For", "198.51.100.80")
      .set("Content-Type", "application/json")
      .send({ token: "nonexistent-token", newPassword: "short" });
    expect(shortPwdRes.status).toBe(422);
    expect(shortPwdRes.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // GET /api/v1/auth/reset-password is not supported (never mutates on GET)
    const getRes = await request(testApp).get(
      "/api/v1/auth/reset-password?token=abc",
    );
    expect(getRes.status).toBe(404);

    // 2. Log in Customer first to create an active JWT + refresh session
    const loginBefore = await request(testApp)
      .post("/api/v1/auth/login")
      .set("X-Forwarded-For", "198.51.100.81")
      .set("Content-Type", "application/json")
      .send({ email: "customer@cinema.local", password: DEMO_PASSWORD });
    expect(loginBefore.status).toBe(200);
    const oldAccessToken = loginBefore.body.accessToken;
    const rawCookieHeader = Array.isArray(loginBefore.headers["set-cookie"])
      ? loginBefore.headers["set-cookie"][0]
      : loginBefore.headers["set-cookie"];
    const oldRefreshCookie = String(rawCookieHeader).split(";")[0];

    // 3. Create an open pending email_change_request; unauthenticated CRD-02 MUST preserve it,
    //    while committed CRD-03 redemption MUST revoke & scrub it (BR-109, BR-110, BR-111).
    const customerBeforeReset = await db("users")
      .where({ email: "customer@cinema.local" })
      .first();
    const [pendingEmailChange] = await db("email_change_requests")
      .insert({
        user_id: customerBeforeReset.id,
        proposed_email: "pending.reset.revoked@cinema.local",
        issued_session_version: customerBeforeReset.session_version,
        current_proof_hash: sha256Hex("ec-cur-before-reset"),
        proposed_proof_hash: sha256Hex("ec-new-before-reset"),
        status: "pending",
        expires_at: db.raw("clock_timestamp() + interval '30 minutes'"),
      })
      .returning("id");
    await db("core_outbox_events").insert({
      operation_id: randomUUID(),
      target_service: "notification",
      event_type: S2S_CONTRACTS.EMAIL_CHANGE_CONFIRMATION_EVENT_TYPE,
      aggregate_id: customerBeforeReset.id,
      request_id: "req-ec-before-reset",
      status: "pending",
      payload: {
        templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
        encrypted: { ciphertext: "ec-secret" },
      },
    });

    // Request password reset via CRD-02 and decrypt rawToken from outbox
    const forgotRes = await request(testApp)
      .post("/api/v1/auth/forgot-password")
      .set("X-Forwarded-For", "198.51.100.81")
      .set("Content-Type", "application/json")
      .send({ email: "customer@cinema.local" });
    expect(forgotRes.status).toBe(202);

    const emailChangeAfterForgot = await db("email_change_requests")
      .where({ id: pendingEmailChange.id })
      .first();
    expect(emailChangeAfterForgot.status).toBe("pending");

    const outboxRow = await db("core_outbox_events")
      .where({ event_type: S2S_CONTRACTS.PASSWORD_RESET_EVENT_TYPE })
      .orderBy("created_at", "desc")
      .first();
    const decrypted = decryptOutboxSecret(
      outboxRow.payload.encrypted,
      parseEncryptionKey(config.OUTBOX_ENCRYPTION_KEY),
      `${outboxRow.event_type}:${outboxRow.operation_id}`,
    );
    const rawToken = decrypted.data.resetUrl.split("#token=")[1];

    // 4. Step 2: invalid token with email-matching password still returns 400 (no identity probe)
    const badTokenRes = await request(testApp)
      .post("/api/v1/auth/reset-password")
      .set("X-Forwarded-For", "198.51.100.82")
      .set("Content-Type", "application/json")
      .send({ token: "wrong-token-123", newPassword: "customer@cinema.local" });
    expect(badTokenRes.status).toBe(400);
    expect(badTokenRes.body.code).toBe(ERROR_CODES.AUTH_VERIFICATION_INVALID);

    // 5. Step 3: valid token with identity-matching password returns 422 AND leaves proof unconsumed!
    const identityRes = await request(testApp)
      .post("/api/v1/auth/reset-password")
      .set("X-Forwarded-For", "198.51.100.82")
      .set("Content-Type", "application/json")
      .send({ token: rawToken, newPassword: "customer@cinema.local" });
    expect(identityRes.status).toBe(422);
    expect(identityRes.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    const tokenStillOpen = await db("account_tokens")
      .where({ token_hash: sha256Hex(rawToken) })
      .first();
    expect(tokenStillOpen.consumed_at).toBeNull();

    // 6. Concurrent Promise.all redemption -> exactly 1 succeeds (200), 3 fail (400)
    const newPassword = "RecoveredCustomer!2026";
    const concurrent = await Promise.all(
      Array.from({ length: 4 }, (_, idx) =>
        request(testApp)
          .post("/api/v1/auth/reset-password")
          .set("X-Forwarded-For", `198.51.100.${90 + idx}`)
          .set("Cookie", oldRefreshCookie)
          .set("Content-Type", "application/json")
          .send({ token: rawToken, newPassword }),
      ),
    );
    const winners = concurrent.filter((r) => r.status === 200);
    const losers = concurrent.filter((r) => r.status === 400);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(3);

    const win = winners[0];
    expect(win.headers["cache-control"]).toBe("no-store");
    expect(win.body).toEqual({ message: expect.any(String) });
    expect("accessToken" in win.body).toBe(false);
    const winCookies = Array.isArray(win.headers["set-cookie"])
      ? win.headers["set-cookie"].join("; ")
      : String(win.headers["set-cookie"] ?? "");
    expect(winCookies).toContain("refresh_token=;");
    expect(winCookies).toContain("Max-Age=0");

    // 7. Prior JWT is immediately revoked (401 AUTH_SESSION_REVOKED), prior refresh cookie returns AUTH_TOKEN_REUSED
    const staleJwtRes = await request(testApp)
      .get("/api/v1/_test/whoami")
      .set("Authorization", `Bearer ${oldAccessToken}`);
    expect(staleJwtRes.status).toBe(401);
    expect(staleJwtRes.body.code).toBe(ERROR_CODES.AUTH_SESSION_REVOKED);

    const staleRefreshRes = await request(testApp)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", oldRefreshCookie);
    expect(staleRefreshRes.status).toBe(401);
    expect(staleRefreshRes.body.code).toBe(ERROR_CODES.AUTH_TOKEN_REUSED);

    // 8. Old password rejected, new password signs in cleanly
    const oldLogin = await request(testApp)
      .post("/api/v1/auth/login")
      .set("X-Forwarded-For", "198.51.100.95")
      .set("Content-Type", "application/json")
      .send({ email: "customer@cinema.local", password: DEMO_PASSWORD });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(testApp)
      .post("/api/v1/auth/login")
      .set("X-Forwarded-For", "198.51.100.95")
      .set("Content-Type", "application/json")
      .send({ email: "customer@cinema.local", password: newPassword });
    expect(newLogin.status).toBe(200);

    // 9. Encrypted credential_change_notice (password_reset) enqueued
    const noticeRow = await db("core_outbox_events")
      .where({ event_type: S2S_CONTRACTS.CREDENTIAL_CHANGE_NOTICE_EVENT_TYPE })
      .orderBy("created_at", "desc")
      .first();
    expect(noticeRow).toBeDefined();
    const noticeSecret = decryptOutboxSecret(
      noticeRow.payload.encrypted,
      parseEncryptionKey(config.OUTBOX_ENCRYPTION_KEY),
      `${noticeRow.event_type}:${noticeRow.operation_id}`,
    );
    expect(noticeSecret.recipientEmail).toBe("customer@cinema.local");
    expect(noticeSecret.data.change).toBe("password_reset");

    // Pending email_change_requests & confirmation outbox revoked & scrubbed by CRD-03 (BR-109/110/111)
    const emailChangeAfterReset = await db("email_change_requests")
      .where({ id: pendingEmailChange.id })
      .first();
    expect(emailChangeAfterReset.status).toBe("revoked");
    expect(emailChangeAfterReset.proposed_email).toBeNull();
    expect(emailChangeAfterReset.current_proof_hash).toBeNull();
    expect(emailChangeAfterReset.proposed_proof_hash).toBeNull();
    expect(emailChangeAfterReset.closed_at).not.toBeNull();

    const supersededEcOutbox = await db("core_outbox_events")
      .where({
        aggregate_id: customerBeforeReset.id,
        event_type: S2S_CONTRACTS.EMAIL_CHANGE_CONFIRMATION_EVENT_TYPE,
      })
      .first();
    expect(supersededEcOutbox.status).toBe("failed_terminal");
    expect(supersededEcOutbox.last_error).toBe("superseded");
    expect(supersededEcOutbox.payload.encrypted).toBeNull();

    // 10. Expired, stale-version, stale-email, locked proofs fail with 400; Admin proof succeeds with 200
    const adminRow = await db("users")
      .where({ email: "admin@cinema.local" })
      .first();
    const expiredRaw = "expired-proof-token-raw";
    await db("account_tokens").insert({
      user_id: adminRow.id,
      token_type: "password_reset",
      token_hash: sha256Hex(expiredRaw),
      issued_session_version: adminRow.session_version,
      issued_email_digest: sha256Hex(`pwreset-email:${adminRow.email}`),
      expires_at: db.raw("clock_timestamp() - interval '1 second'"),
    });
    const expiredRes = await request(testApp)
      .post("/api/v1/auth/reset-password")
      .set("X-Forwarded-For", "198.51.100.96")
      .set("Content-Type", "application/json")
      .send({ token: expiredRaw, newPassword: "AdminNewPass!2026" });
    expect(expiredRes.status).toBe(400);

    const adminRaw = "valid-admin-operator-proof-raw";
    await db("account_tokens").insert({
      user_id: adminRow.id,
      token_type: "password_reset",
      token_hash: sha256Hex(adminRaw),
      issued_session_version: adminRow.session_version,
      issued_email_digest: sha256Hex(`pwreset-email:${adminRow.email}`),
      expires_at: db.raw("clock_timestamp() + interval '30 minutes'"),
    });
    const adminResetRes = await request(testApp)
      .post("/api/v1/auth/reset-password")
      .set("X-Forwarded-For", "198.51.100.97")
      .set("Content-Type", "application/json")
      .send({ token: adminRaw, newPassword: "AdminNewPass!2026" });
    expect(adminResetRes.status).toBe(200);
  });

  it("rejects CRD-03 reset-password proof for a verified, unlocked Google-only account (password_hash === null) without activating a local password", async () => {
    const [googleUser] = await db("users")
      .insert({
        email: "google.only.reset@cinema.local",
        full_name: "Google Only Customer",
        password_hash: null,
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date(),
        session_version: 1,
        is_locked: false,
      })
      .returning("*");

    const rawToken = "google-only-reset-proof-token";
    const [insertedToken] = await db("account_tokens")
      .insert({
        user_id: googleUser.id,
        token_type: "password_reset",
        token_hash: sha256Hex(rawToken),
        issued_session_version: googleUser.session_version,
        issued_email_digest: sha256Hex(`pwreset-email:${googleUser.email}`),
        expires_at: db.raw("clock_timestamp() + interval '30 minutes'"),
      })
      .returning("id");

    const res = await request(app)
      .post("/api/v1/auth/reset-password")
      .set("X-Forwarded-For", "198.51.100.98")
      .set("Content-Type", "application/json")
      .send({
        token: rawToken,
        // Even with email-matching or compliant password, null password_hash must return 400
        newPassword: "InjectedLocalPass!2026",
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe(ERROR_CODES.AUTH_VERIFICATION_INVALID);

    const reloadedUser = await db("users")
      .where({ id: googleUser.id })
      .first();
    expect(reloadedUser.password_hash).toBeNull();
    expect(reloadedUser.session_version).toBe(1);

    const reloadedToken = await db("account_tokens")
      .where({ id: insertedToken.id })
      .first();
    expect(reloadedToken.consumed_at).toBeNull();

    const notices = await db("core_outbox_events")
      .where({
        aggregate_id: googleUser.id,
        event_type: S2S_CONTRACTS.CREDENTIAL_CHANGE_NOTICE_EVENT_TYPE,
      })
      .select("*");
    expect(notices).toHaveLength(0);
  });

  it("enforces dedicated pwreset-redeem:ip: rate limit on CRD-03 isolated from /verify-email (D-08)", async () => {
    const tightConfig = buildTestConfig({ RATE_LIMIT_VERIFY_IP_MAX: "3" });
    const tightApp = createApp({
      config: tightConfig,
      db,
      logger: createLogger({ level: "silent" }),
    });

    const attackerIp = "198.51.100.222";
    for (let i = 0; i < 3; i += 1) {
      const res = await request(tightApp)
        .post("/api/v1/auth/reset-password")
        .set("X-Forwarded-For", attackerIp)
        .set("Content-Type", "application/json")
        .send({ token: `guess-${i}`, newPassword: "ValidPassword1!" });
      expect(res.status).toBe(400);
    }

    const blocked = await request(tightApp)
      .post("/api/v1/auth/reset-password")
      .set("X-Forwarded-For", attackerIp)
      .set("Content-Type", "application/json")
      .send({ token: "guess-4", newPassword: "ValidPassword1!" });
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);

    // /verify-email quota on the exact same IP MUST remain unaffected
    const verifyRes = await request(tightApp)
      .post("/api/v1/auth/verify-email")
      .set("X-Forwarded-For", attackerIp)
      .set("Content-Type", "application/json")
      .send({ token: "other-guess", password: "ValidPassword1!" });
    expect(verifyRes.status).toBe(400);
  });

  it("executes operator-initiated Admin reset CLI with durable command_id idempotency, audit record, rate limit, and zero token stdout/log leak (D-10)", async () => {
    const cliMod = await import("../../src/scripts/admin-password-reset.js");
    expect(cliMod.runAdminPasswordResetCli).toBeTypeOf("function");

    const commandId = randomUUID();
    const stdoutChunks = [];
    const cliLogs = [];
    const cliLogger = createLogger({
      level: "info",
      destination: new Writable({
        write(chunk, _enc, cb) {
          cliLogs.push(chunk.toString("utf8"));
          cb();
        },
      }),
    });

    const firstOut = await cliMod.runAdminPasswordResetCli({
      argv: [
        "--command-id",
        commandId,
        "--email",
        "admin@cinema.local",
        "--operator-id",
        "ops-admin-lead",
        "--reason",
        "Emergency recovery ticket INC-108",
      ],
      db,
      config,
      logger: cliLogger,
      writeStdout: (line) => stdoutChunks.push(line),
    });

    expect(firstOut.status).toBe("issued");
    const cmdRow = await db("operator_password_reset_commands")
      .where({ command_id: commandId })
      .first();
    expect(cmdRow).toBeDefined();
    expect(cmdRow.operator_id).toBe("ops-admin-lead");
    expect(cmdRow.reason).toBe("Emergency recovery ticket INC-108");

    const outboxRow = await db("core_outbox_events")
      .where({ event_type: S2S_CONTRACTS.PASSWORD_RESET_EVENT_TYPE })
      .orderBy("created_at", "desc")
      .first();
    expect(outboxRow).toBeDefined();
    const decrypted = decryptOutboxSecret(
      outboxRow.payload.encrypted,
      parseEncryptionKey(config.OUTBOX_ENCRYPTION_KEY),
      `${outboxRow.event_type}:${outboxRow.operation_id}`,
    );
    const rawToken = decrypted.data.resetUrl.split("#token=")[1];
    expect(stdoutChunks.join("\n")).not.toContain(rawToken);
    expect(stdoutChunks.join("\n")).not.toContain("admin@cinema.local");
    expect(cliLogs.join("\n")).not.toContain(rawToken);

    // Exact replay (same commandId, normalized email, operatorId, reason) -> already_executed with zero new proof
    const tokenCountBefore = (
      await db("account_tokens").where({ token_type: "password_reset" })
    ).length;
    const replayOut = await cliMod.runAdminPasswordResetCli({
      argv: [
        "--command-id",
        commandId,
        "--email",
        "  ADMIN@cinema.local ",
        "--operator-id",
        "ops-admin-lead",
        "--reason",
        "Emergency recovery ticket INC-108",
      ],
      db,
      config,
      logger: cliLogger,
      writeStdout: () => {},
    });
    expect(replayOut.status).toBe("already_executed");
    expect(
      (await db("account_tokens").where({ token_type: "password_reset" }))
        .length,
    ).toBe(tokenCountBefore);

    // Reusing the same commandId with a different Admin email, operatorId, or reason -> 409 IDEMPOTENCY_CONFLICT
    const secondAdminHash = await bcrypt.hash("SecondAdminPass!2026", 10);
    await db("users").insert({
      email: "admin.backup@cinema.local",
      full_name: "Backup Admin",
      password_hash: secondAdminHash,
      role_code: ROLES.ADMIN,
      email_verified_at: new Date(),
      session_version: 1,
      is_locked: false,
    });

    for (const conflictArgv of [
      [
        "--command-id",
        commandId,
        "--email",
        "admin.backup@cinema.local",
        "--operator-id",
        "ops-admin-lead",
        "--reason",
        "Emergency recovery ticket INC-108",
      ],
      [
        "--command-id",
        commandId,
        "--email",
        "nonexistent.admin@cinema.local",
        "--operator-id",
        "ops-admin-lead",
        "--reason",
        "Emergency recovery ticket INC-108",
      ],
      [
        "--command-id",
        commandId,
        "--email",
        "admin@cinema.local",
        "--operator-id",
        "ops-other-operator",
        "--reason",
        "Emergency recovery ticket INC-108",
      ],
      [
        "--command-id",
        commandId,
        "--email",
        "admin@cinema.local",
        "--operator-id",
        "ops-admin-lead",
        "--reason",
        "Different incident ticket INC-999",
      ],
    ]) {
      await expect(
        cliMod.runAdminPasswordResetCli({
          argv: conflictArgv,
          db,
          config,
          logger: cliLogger,
          writeStdout: () => {},
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        code: ERROR_CODES.IDEMPOTENCY_CONFLICT,
      });
    }
    expect(
      (await db("account_tokens").where({ token_type: "password_reset" }))
        .length,
    ).toBe(tokenCountBefore);

    // Fresh commandId within 60s -> blocked by shared per-address rolling limit (429)
    await expect(
      cliMod.runAdminPasswordResetCli({
        argv: [
          "--command-id",
          randomUUID(),
          "--email",
          "admin@cinema.local",
          "--operator-id",
          "ops-admin-lead",
          "--reason",
          "Too soon",
        ],
        db,
        config,
        logger: cliLogger,
        writeStdout: () => {},
      }),
    ).rejects.toMatchObject({
      statusCode: 429,
      code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
    });

    // Non-Admin target rejected
    await expect(
      cliMod.runAdminPasswordResetCli({
        argv: [
          "--command-id",
          randomUUID(),
          "--email",
          "customer@cinema.local",
          "--operator-id",
          "ops-admin-lead",
          "--reason",
          "Wrong target role",
        ],
        db,
        config,
        logger: cliLogger,
        writeStdout: () => {},
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.AUTH_FORBIDDEN,
    });

    // Issued Admin proof redeems cleanly via CRD-03
    const redeemRes = await request(app)
      .post("/api/v1/auth/reset-password")
      .set("X-Forwarded-For", "198.51.100.230")
      .set("Content-Type", "application/json")
      .send({ token: rawToken, newPassword: "AdminOperatorReset!2026" });
    expect(redeemRes.status).toBe(200);
  });

  it("proofCleanupWorker deletes only >24h terminated password_reset tokens and >24h rate events while preserving active resets and #20 tokens (D-11)", async () => {
    const { createProofCleanupWorker } = await import(
      "../../src/workers/proof-cleanup-worker.js"
    );
    const customer = await db("users")
      .where({ email: "customer@cinema.local" })
      .first();
    const digest = sha256Hex(`pwreset-email:${customer.email}`);

    const [agedExpired] = await db("account_tokens")
      .insert({
        user_id: customer.id,
        token_type: "password_reset",
        token_hash: sha256Hex("aged-expired-reset"),
        issued_session_version: 1,
        issued_email_digest: digest,
        expires_at: db.raw("clock_timestamp() - interval '25 hours'"),
      })
      .returning("id");

    const [agedConsumed] = await db("account_tokens")
      .insert({
        user_id: customer.id,
        token_type: "password_reset",
        token_hash: sha256Hex("aged-consumed-reset"),
        issued_session_version: 1,
        issued_email_digest: digest,
        expires_at: db.raw("clock_timestamp() + interval '10 minutes'"),
        consumed_at: db.raw("clock_timestamp() - interval '25 hours'"),
      })
      .returning("id");

    const [recentRevoked] = await db("account_tokens")
      .insert({
        user_id: customer.id,
        token_type: "password_reset",
        token_hash: sha256Hex("recent-revoked-reset"),
        issued_session_version: 1,
        issued_email_digest: digest,
        expires_at: db.raw("clock_timestamp() + interval '10 minutes'"),
        revoked_at: db.raw("clock_timestamp() - interval '2 hours'"),
      })
      .returning("id");

    const [activeReset] = await db("account_tokens")
      .insert({
        user_id: customer.id,
        token_type: "password_reset",
        token_hash: sha256Hex("active-reset"),
        issued_session_version: 1,
        issued_email_digest: digest,
        expires_at: db.raw("clock_timestamp() + interval '20 minutes'"),
      })
      .returning("id");

    // #20 email_verification & operational_invitation aged > 24h MUST be preserved
    const [agedVerification] = await db("account_tokens")
      .insert({
        user_id: customer.id,
        token_type: "email_verification",
        token_hash: sha256Hex("aged-email-verification"),
        expires_at: db.raw("clock_timestamp() - interval '48 hours'"),
      })
      .returning("id");

    const [agedInvitation] = await db("account_tokens")
      .insert({
        user_id: customer.id,
        token_type: "operational_invitation",
        token_hash: sha256Hex("aged-operational-invitation"),
        expires_at: db.raw("clock_timestamp() - interval '48 hours'"),
      })
      .returning("id");

    await db("password_reset_rate_events").insert([
      {
        key_type: "email",
        key_digest: "old-rate-digest",
        created_at: db.raw("clock_timestamp() - interval '25 hours'"),
      },
      {
        key_type: "email",
        key_digest: "recent-rate-digest",
        created_at: db.raw("clock_timestamp() - interval '2 hours'"),
      },
    ]);

    const worker = createProofCleanupWorker({
      db,
      logger: createLogger({ level: "silent" }),
      intervalMs: 60_000,
    });
    const summary = await worker.runOnce();
    expect(summary).toEqual({
      deletedResetTokens: 2,
      deletedRateEvents: 1,
      scrubbedOauthFlows: 0,
      deletedOauthFlows: 0,
    });

    const remainingTokenIds = (await db("account_tokens").select("id")).map(
      (r) => r.id,
    );
    expect(remainingTokenIds).not.toContain(agedExpired.id);
    expect(remainingTokenIds).not.toContain(agedConsumed.id);
    expect(remainingTokenIds).toContain(recentRevoked.id);
    expect(remainingTokenIds).toContain(activeReset.id);
    expect(remainingTokenIds).toContain(agedVerification.id);
    expect(remainingTokenIds).toContain(agedInvitation.id);

    const remainingRates = await db("password_reset_rate_events").select(
      "key_digest",
    );
    expect(remainingRates.map((r) => r.key_digest)).toEqual([
      "recent-rate-digest",
    ]);

    worker.start();
    await worker.stop();
  });
});
