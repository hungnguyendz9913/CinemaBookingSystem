import { generateKeyPairSync } from "node:crypto";
import bcrypt from "bcrypt";
import request from "supertest";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { seed } from "../../src/db/seeds/01_roles_and_demo_users.js";
import { createAuthenticate } from "../../src/middlewares/auth.js";
import { createSessionRepository } from "../../src/repositories/session-repository.js";
import { createUserAuthRepository } from "../../src/repositories/user-auth-repository.js";
import { verifyAccessToken } from "../../src/services/access-token.js";
import { hmacSha256Hex } from "../../src/services/payload-crypto.js";
import { createSessionService } from "../../src/services/session-service.js";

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

/**
 * Extract the `refresh_token` Set-Cookie header entry and raw value.
 * @param {import("supertest").Response} res
 */
function parseRefreshCookie(res) {
  const raw = res.headers["set-cookie"];
  const cookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const header = cookies.find((c) => c.startsWith("refresh_token="));
  if (!header) {
    return null;
  }
  const valuePart = header.split(";")[0];
  const value = valuePart.slice("refresh_token=".length);
  return { header, value };
}

describe("Core session authentication, single-use refresh rotation, logout & OpenAPI integration", () => {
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
    await db("refresh_tokens").del();
    await db("account_tokens").del();
    await db("core_outbox_events").del();
    await db("users").whereNotIn("email", DEMO_EMAILS).del();
    await db("users")
      .whereIn("email", DEMO_EMAILS)
      .update({ is_locked: false, session_version: 1 });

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

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await db.destroy();
  });

  async function loginAs(
    email = "customer@cinema.local",
    password = DEMO_PASSWORD,
    targetApp = app,
  ) {
    const res = await request(targetApp)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .set("X-Forwarded-For", "198.51.100.10")
      .send({ email, password });
    return { res, cookie: parseRefreshCookie(res) };
  }

  it("Verified unlocked user signs in, receives allowlisted DTO, 15m JWT, and HttpOnly SameSite=Strict refresh cookie", async () => {
    const { res, cookie } = await loginAs("staff.q1@cinema.local");

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toEqual({
      accessToken: expect.any(String),
      expiresInSeconds: 900,
      user: {
        id: "aaaa2222-2222-4222-8222-222222222222",
        email: "staff.q1@cinema.local",
        fullName: "Trần Nhân Viên Q1",
        role: ROLES.STAFF,
        cinemaClusterId: "11111111-1111-4111-8111-111111111111",
        hasLocalPassword: true,
      },
    });
    expect(res.body.user.password_hash).toBeUndefined();
    expect(res.body.user.token_hash).toBeUndefined();
    expect(res.body.user.session_version).toBeUndefined();
    expect(res.body.user.is_locked).toBeUndefined();

    // Verify access token claims and protected route acceptance
    const claims = await verifyAccessToken({
      token: res.body.accessToken,
      config,
    });
    expect(claims.sub).toBe("aaaa2222-2222-4222-8222-222222222222");
    expect(claims.role).toBe(ROLES.STAFF);
    expect(claims.cinemaClusterId).toBe("11111111-1111-4111-8111-111111111111");
    expect(claims.sessionVersion).toBe(1);
    expect(claims.exp - claims.iat).toBe(900);

    const protectedRes = await request(app)
      .get("/test/protected")
      .set("Authorization", `Bearer ${res.body.accessToken}`);
    expect(protectedRes.status).toBe(200);
    expect(protectedRes.body.auth.userId).toBe(
      "aaaa2222-2222-4222-8222-222222222222",
    );

    // Verify cookie attributes & hashed DB persistence
    expect(cookie).not.toBeNull();
    expect(cookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie?.header).toContain("HttpOnly");
    expect(cookie?.header).toContain("SameSite=Strict");
    expect(cookie?.header).toContain("Path=/api/v1/auth");
    expect(cookie?.header).toContain("Max-Age=604800");
    expect(cookie?.header).not.toContain("Secure");

    const expectedHash = hmacSha256Hex(
      config.REFRESH_TOKEN_PEPPER,
      String(cookie?.value),
    );
    const dbRow = await db("refresh_tokens")
      .where({ token_hash: expectedHash })
      .first();
    expect(dbRow).toBeTruthy();
    expect(dbRow.user_id).toBe("aaaa2222-2222-4222-8222-222222222222");
    expect(dbRow.family_id).toBeTruthy();
    expect(dbRow.used_at).toBeNull();
    expect(dbRow.revoked_at).toBeNull();

    // Verify Secure attribute when COOKIE_SECURE=true
    const secureApp = createApp({
      config: buildTestConfig({ COOKIE_SECURE: "true" }),
      db,
      logger: createLogger({ level: "silent" }),
    });
    const secureLogin = await loginAs(
      "customer@cinema.local",
      DEMO_PASSWORD,
      secureApp,
    );
    expect(secureLogin.res.status).toBe(200);
    expect(secureLogin.cookie?.header).toContain("Secure");
  });

  it("Login input bounds accept 1–72 UTF-8 byte passwords and reject empty or >72-byte passwords with 422", async () => {
    const shortPasswordHash = await bcrypt.hash("abc12", 10);
    await db("users").insert({
      email: "legacy-short@cinema.local",
      full_name: "Legacy Short Password",
      password_hash: shortPasswordHash,
      role_code: ROLES.CUSTOMER,
      cinema_cluster_id: null,
      email_verified_at: new Date(),
      session_version: 1,
      is_locked: false,
    });

    // Valid pre-existing 5-byte password works on /login
    const shortOk = await loginAs("legacy-short@cinema.local", "abc12");
    expect(shortOk.res.status).toBe(200);

    // Empty password -> 422 VALIDATION_ERROR
    const emptyRes = await loginAs("legacy-short@cinema.local", "");
    expect(emptyRes.res.status).toBe(422);
    expect(emptyRes.res.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // >72 UTF-8 bytes (multi-byte UTF-8: 25 * 3-byte char = 75 bytes) -> 422 VALIDATION_ERROR
    const over72Bytes = "ệ".repeat(25);
    expect(Buffer.byteLength(over72Bytes, "utf8")).toBeGreaterThan(72);
    const overRes = await loginAs("legacy-short@cinema.local", over72Bytes);
    expect(overRes.res.status).toBe(422);
    expect(overRes.res.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
  });

  it("Unknown, unverified, or invalid-password login fails uniformly with 401 AUTH_INVALID_CREDENTIALS and consistent bcrypt execution", async () => {
    await db("users").insert({
      email: "pending.verify@cinema.local",
      full_name: "Pending Verification",
      password_hash: null,
      role_code: ROLES.CUSTOMER,
      cinema_cluster_id: null,
      email_verified_at: null,
      session_version: 1,
      is_locked: false,
    });

    const compareSpy = vi.spyOn(bcrypt, "compare");

    const unknown = await loginAs("does-not-exist@cinema.local", DEMO_PASSWORD);
    const unverified = await loginAs(
      "pending.verify@cinema.local",
      DEMO_PASSWORD,
    );
    const wrongPass = await loginAs(
      "customer@cinema.local",
      "DefinitelyWrongPassword123!",
    );

    expect(compareSpy).toHaveBeenCalledTimes(3);

    for (const attempt of [unknown, unverified, wrongPass]) {
      expect(attempt.res.status).toBe(401);
      expect(attempt.res.body.code).toBe(ERROR_CODES.AUTH_INVALID_CREDENTIALS);
      expect(attempt.res.body.message.toLowerCase()).toContain("verify");
      expect(attempt.cookie).toBeNull();
    }
    expect(unknown.res.body.message).toBe(unverified.res.body.message);
    expect(unknown.res.body.message).toBe(wrongPass.res.body.message);

    const tokenCount = await db("refresh_tokens").count("* as count").first();
    expect(Number(tokenCount?.count ?? 0)).toBe(0);
  });

  it("Locked account is disclosed with 403 AUTH_ACCOUNT_LOCKED only after correct password", async () => {
    await db("users")
      .where({ email: "customer@cinema.local" })
      .update({ is_locked: true });

    const wrongPass = await loginAs(
      "customer@cinema.local",
      "IncorrectPassword999!",
    );
    expect(wrongPass.res.status).toBe(401);
    expect(wrongPass.res.body.code).toBe(ERROR_CODES.AUTH_INVALID_CREDENTIALS);
    expect(wrongPass.cookie).toBeNull();

    const rightPass = await loginAs("customer@cinema.local", DEMO_PASSWORD);
    expect(rightPass.res.status).toBe(403);
    expect(rightPass.res.body.code).toBe(ERROR_CODES.AUTH_ACCOUNT_LOCKED);
    expect(rightPass.cookie).toBeNull();

    const tokenCount = await db("refresh_tokens").count("* as count").first();
    expect(Number(tokenCount?.count ?? 0)).toBe(0);
  });

  it("Excessive login attempts trigger 429 RATE_LIMIT_EXCEEDED with Retry-After for (IP, email) and IP thresholds", async () => {
    const rateLimitedApp = createApp({
      config: buildTestConfig({
        RATE_LIMIT_LOGIN_ACCOUNT_MAX: "3",
        RATE_LIMIT_LOGIN_IP_MAX: "5",
      }),
      db,
      logger: createLogger({ level: "silent" }),
    });

    const ip = "198.51.100.77";
    // 3 attempts for same (IP, normalized email) succeed through rate limiter (return 401 bad creds)
    for (let i = 0; i < 3; i += 1) {
      const res = await request(rateLimitedApp)
        .post("/api/v1/auth/login")
        .set("X-Forwarded-For", ip)
        .set("Content-Type", "application/json")
        .send({
          email: i === 1 ? "  CUSTOMER@Cinema.Local " : "customer@cinema.local",
          password: "wrong",
        });
      expect(res.status).toBe(401);
    }

    // 4th attempt for same (IP, email) hits account rate limit (429 + Retry-After)
    const accountBlocked = await request(rateLimitedApp)
      .post("/api/v1/auth/login")
      .set("X-Forwarded-For", ip)
      .set("Content-Type", "application/json")
      .send({ email: "customer@cinema.local", password: "wrong" });
    expect(accountBlocked.status).toBe(429);
    expect(accountBlocked.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(Number(accountBlocked.headers["retry-after"])).toBeGreaterThan(0);

    // 5th total IP attempt using a different email still passes account bucket
    const diffEmailOk = await request(rateLimitedApp)
      .post("/api/v1/auth/login")
      .set("X-Forwarded-For", ip)
      .set("Content-Type", "application/json")
      .send({ email: "admin@cinema.local", password: "wrong" });
    expect(diffEmailOk.status).toBe(401);

    // 6th total IP attempt exceeds RATE_LIMIT_LOGIN_IP_MAX=5
    const ipBlocked = await request(rateLimitedApp)
      .post("/api/v1/auth/login")
      .set("X-Forwarded-For", ip)
      .set("Content-Type", "application/json")
      .send({ email: "staff.q1@cinema.local", password: "wrong" });
    expect(ipBlocked.status).toBe(429);
    expect(ipBlocked.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(Number(ipBlocked.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("Valid refresh with trusted Origin rotates cookie atomically and renews memory access token", async () => {
    const login = await loginAs("customer@cinema.local");
    expect(login.res.status).toBe(200);
    const token1 = String(login.cookie?.value);

    const refresh1 = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${token1}`);

    expect(refresh1.status).toBe(200);
    expect(refresh1.headers["cache-control"]).toBe("no-store");
    expect(refresh1.body).toEqual({
      accessToken: expect.any(String),
      expiresInSeconds: 900,
      user: {
        id: "aaaa1111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        fullName: "Nguyễn Khách Hàng",
        role: ROLES.CUSTOMER,
        cinemaClusterId: null,
        hasLocalPassword: true,
      },
    });
    expect(refresh1.body.accessToken).not.toBe(login.res.body.accessToken);

    const cookie2 = parseRefreshCookie(refresh1);
    expect(cookie2).not.toBeNull();
    expect(cookie2?.value).not.toBe(token1);
    expect(cookie2?.header).toContain("HttpOnly");
    expect(cookie2?.header).toContain("SameSite=Strict");
    expect(cookie2?.header).toContain("Path=/api/v1/auth");

    const hash1 = hmacSha256Hex(config.REFRESH_TOKEN_PEPPER, token1);
    const hash2 = hmacSha256Hex(
      config.REFRESH_TOKEN_PEPPER,
      String(cookie2?.value),
    );
    const row1 = await db("refresh_tokens").where({ token_hash: hash1 }).first();
    const row2 = await db("refresh_tokens").where({ token_hash: hash2 }).first();

    expect(row1.used_at).not.toBeNull();
    expect(row1.revoked_at).toBeNull();
    expect(row2.used_at).toBeNull();
    expect(row2.revoked_at).toBeNull();
    expect(row2.family_id).toBe(row1.family_id);

    // Chained rotation with rotated cookie succeeds
    const refresh2 = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${cookie2?.value}`);
    expect(refresh2.status).toBe(200);
  });

  it("Reusing a rotated refresh token revokes the entire family (SEC-02) and blocks the newer token", async () => {
    const login = await loginAs("customer@cinema.local");
    const token1 = String(login.cookie?.value);

    const refresh1 = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${token1}`);
    expect(refresh1.status).toBe(200);
    const token2 = String(parseRefreshCookie(refresh1)?.value);

    // Replay rotated token1 -> 401 AUTH_TOKEN_REUSED + clear cookie + revoke entire family
    const replay = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${token1}`);

    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe(ERROR_CODES.AUTH_TOKEN_REUSED);
    const cleared = parseRefreshCookie(replay);
    expect(cleared?.value).toBe("");
    expect(cleared?.header).toContain("Max-Age=0");

    const familyRows = await db("refresh_tokens").select("*");
    expect(familyRows).toHaveLength(2);
    for (const row of familyRows) {
      expect(row.revoked_at).not.toBeNull();
      expect(row.revoked_reason).toBe("reuse_detected");
    }

    // Newer token2 in the same family MUST now also fail with 401 AUTH_TOKEN_REUSED
    const tryNewer = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${token2}`);
    expect(tryNewer.status).toBe(401);
    expect(tryNewer.body.code).toBe(ERROR_CODES.AUTH_TOKEN_REUSED);
  });

  it("Parallel /refresh race atomicity allows at most one winner and revokes the family on collision (no grace window)", async () => {
    const login = await loginAs("customer@cinema.local");
    const token1 = String(login.cookie?.value);

    const [rA, rB] = await Promise.all([
      request(app)
        .post("/api/v1/auth/refresh")
        .set("Origin", TRUSTED_ORIGIN)
        .set("Cookie", `refresh_token=${token1}`),
      request(app)
        .post("/api/v1/auth/refresh")
        .set("Origin", TRUSTED_ORIGIN)
        .set("Cookie", `refresh_token=${token1}`),
    ]);

    const sortedStatuses = [rA.status, rB.status].sort((a, b) => a - b);
    expect(sortedStatuses).toEqual([200, 401]);

    const winner = rA.status === 200 ? rA : rB;
    const loser = rA.status === 401 ? rA : rB;

    expect(loser.body.code).toBe(ERROR_CODES.AUTH_TOKEN_REUSED);
    expect(parseRefreshCookie(loser)?.header).toContain("Max-Age=0");

    // Every row in the family (including the winner's new token) MUST be revoked with reuse_detected
    const familyRows = await db("refresh_tokens").select("*");
    expect(familyRows).toHaveLength(2);
    for (const row of familyRows) {
      expect(row.revoked_at).not.toBeNull();
      expect(row.revoked_reason).toBe("reuse_detected");
    }

    // Winner's newly issued token is now unusable because reuse revoked the family
    const winnerToken = String(parseRefreshCookie(winner)?.value);
    const followUp = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${winnerToken}`);
    expect(followUp.status).toBe(401);
    expect(followUp.body.code).toBe(ERROR_CODES.AUTH_TOKEN_REUSED);
  });

  it("Rejects missing, unknown, expired refresh tokens and locked accounts during /refresh", async () => {
    // 1) Missing cookie
    const missingRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN);
    expect(missingRes.status).toBe(401);
    expect(missingRes.body.code).toBe(ERROR_CODES.AUTH_REFRESH_INVALID);
    expect(parseRefreshCookie(missingRes)?.header).toContain("Max-Age=0");

    // 2) Unknown cookie
    const unknownRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", "refresh_token=nonexistent-token-value-12345");
    expect(unknownRes.status).toBe(401);
    expect(unknownRes.body.code).toBe(ERROR_CODES.AUTH_REFRESH_INVALID);

    // 3) Unused expired token -> AUTH_REFRESH_INVALID (not reuse_detected)
    const loginExpired = await loginAs("customer@cinema.local");
    const expiredToken = String(loginExpired.cookie?.value);
    const expiredHash = hmacSha256Hex(config.REFRESH_TOKEN_PEPPER, expiredToken);
    await db("refresh_tokens")
      .where({ token_hash: expiredHash })
      .update({ expires_at: db.raw("clock_timestamp() - interval '1 minute'") });

    const expiredRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${expiredToken}`);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.code).toBe(ERROR_CODES.AUTH_REFRESH_INVALID);
    const expiredRow = await db("refresh_tokens")
      .where({ token_hash: expiredHash })
      .first();
    expect(expiredRow.revoked_reason).toBeNull();

    // 4) Locked account on active refresh token -> 401 AUTH_SESSION_REVOKED + family revoked as account_locked
    const loginLocked = await loginAs("admin@cinema.local");
    const activeToken = String(loginLocked.cookie?.value);
    const activeHash = hmacSha256Hex(config.REFRESH_TOKEN_PEPPER, activeToken);
    await db("users")
      .where({ email: "admin@cinema.local" })
      .update({ is_locked: true });

    const lockedRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${activeToken}`);
    expect(lockedRes.status).toBe(401);
    expect(lockedRes.body.code).toBe(ERROR_CODES.AUTH_SESSION_REVOKED);
    expect(parseRefreshCookie(lockedRes)?.header).toContain("Max-Age=0");
    const lockedRow = await db("refresh_tokens")
      .where({ token_hash: activeHash })
      .first();
    expect(lockedRow.revoked_reason).toBe("account_locked");
  });

  it("Untrusted or missing Origin/Referer is rejected with 403 AUTH_ORIGIN_FORBIDDEN without mutating token state (SEC-05)", async () => {
    const login = await loginAs("customer@cinema.local");
    const token1 = String(login.cookie?.value);
    const hash1 = hmacSha256Hex(config.REFRESH_TOKEN_PEPPER, token1);

    // 1) Untrusted Origin on /refresh
    const badOrigin = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", "https://evil.example")
      .set("Cookie", `refresh_token=${token1}`);
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.body.code).toBe(ERROR_CODES.AUTH_ORIGIN_FORBIDDEN);

    // 2) Untrusted Origin paired with trusted Referer must still fail (no fallback when Origin is present)
    const badOriginGoodRef = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", "https://evil.example")
      .set("Referer", `${TRUSTED_ORIGIN}/sign-in`)
      .set("Cookie", `refresh_token=${token1}`);
    expect(badOriginGoodRef.status).toBe(403);
    expect(badOriginGoodRef.body.code).toBe(ERROR_CODES.AUTH_ORIGIN_FORBIDDEN);

    // 3) Both Origin and Referer absent on /refresh
    const missingBoth = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", `refresh_token=${token1}`);
    expect(missingBoth.status).toBe(403);
    expect(missingBoth.body.code).toBe(ERROR_CODES.AUTH_ORIGIN_FORBIDDEN);

    // 4) Missing Origin + untrusted Referer on /logout
    const badLogout = await request(app)
      .post("/api/v1/auth/logout")
      .set("Referer", "https://evil.example/logout")
      .set("Cookie", `refresh_token=${token1}`);
    expect(badLogout.status).toBe(403);
    expect(badLogout.body.code).toBe(ERROR_CODES.AUTH_ORIGIN_FORBIDDEN);

    // Confirm DB row remained completely untouched after all 403 rejections
    const row = await db("refresh_tokens").where({ token_hash: hash1 }).first();
    expect(row.used_at).toBeNull();
    expect(row.revoked_at).toBeNull();

    // 5) Absent Origin + trusted Referer succeeds per policy fallback
    const refererFallback = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Referer", `${TRUSTED_ORIGIN}/sign-in`)
      .set("Cookie", `refresh_token=${token1}`);
    expect(refererFallback.status).toBe(200);
  });

  it("Trusted logout revokes session family, clears cookie with Max-Age=0, returns 204, and blocks token replay", async () => {
    const login = await loginAs("customer@cinema.local");
    const token1 = String(login.cookie?.value);

    const refresh1 = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${token1}`);
    const token2 = String(parseRefreshCookie(refresh1)?.value);

    const logoutRes = await request(app)
      .post("/api/v1/auth/logout")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${token2}`);

    expect(logoutRes.status).toBe(204);
    expect(logoutRes.text).toBe("");
    expect(logoutRes.headers["cache-control"]).toBe("no-store");
    const cleared = parseRefreshCookie(logoutRes);
    expect(cleared?.value).toBe("");
    expect(cleared?.header).toContain("Max-Age=0");
    expect(cleared?.header).toContain("HttpOnly");
    expect(cleared?.header).toContain("SameSite=Strict");
    expect(cleared?.header).toContain("Path=/api/v1/auth");

    const familyRows = await db("refresh_tokens").select("*");
    expect(familyRows).toHaveLength(2);
    for (const row of familyRows) {
      expect(row.revoked_at).not.toBeNull();
      expect(row.revoked_reason).toBe("logout");
    }

    // Reusing logged-out cookie returns 401 AUTH_TOKEN_REUSED
    const replayAfterLogout = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${token2}`);
    expect(replayAfterLogout.status).toBe(401);
    expect(replayAfterLogout.body.code).toBe(ERROR_CODES.AUTH_TOKEN_REUSED);

    // Idempotent logout with no cookie and trusted Origin still returns 204
    const noCookieLogout = await request(app)
      .post("/api/v1/auth/logout")
      .set("Origin", TRUSTED_ORIGIN);
    expect(noCookieLogout.status).toBe(204);
  });

  it("Concurrent /refresh and /logout on the same family never leaves a newly issued token active", async () => {
    const login = await loginAs("customer@cinema.local");
    const token1 = String(login.cookie?.value);
    const hash1 = hmacSha256Hex(config.REFRESH_TOKEN_PEPPER, token1);
    const initialRow = await db("refresh_tokens")
      .where({ token_hash: hash1 })
      .first();
    expect(initialRow).toBeTruthy();

    const baseRepo = createSessionRepository(db);
    /** @type {() => void} */
    let signalConsumed = () => {};
    const consumedReached = new Promise((resolve) => {
      signalConsumed = () => resolve(undefined);
    });
    /** @type {() => void} */
    let releaseInsert = () => {};
    const allowInsert = new Promise((resolve) => {
      releaseInsert = () => resolve(undefined);
    });

    let pausedOnce = false;
    const coordinatedRepo = {
      ...baseRepo,
      async findUserById(conn, userId, lock) {
        const user = await baseRepo.findUserById(conn, userId, lock);
        if (!pausedOnce) {
          pausedOnce = true;
          signalConsumed();
          await allowInsert;
        }
        return user;
      },
    };

    const sessionService = createSessionService({
      db,
      config,
      repository: coordinatedRepo,
    });

    const refreshPromise = sessionService.refresh({ rawRefreshToken: token1 });
    await consumedReached;

    // Trigger concurrent logout while refresh holds the account lock
    const logoutPromise = sessionService.logout({ rawRefreshToken: token1 });
    const outcomes = Promise.allSettled([refreshPromise, logoutPromise]);
    await new Promise((resolve) => setTimeout(resolve, 60));
    releaseInsert();

    const [refreshOutcome, logoutOutcome] = await outcomes;
    expect(logoutOutcome.status).toBe("fulfilled");

    const familyRows = await db("refresh_tokens")
      .where({ family_id: initialRow.family_id })
      .select("*");
    const unrevokedRows = familyRows.filter((row) => row.revoked_at === null);
    expect(unrevokedRows).toHaveLength(0);

    if (refreshOutcome.status === "fulfilled") {
      const replayNewToken = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Origin", TRUSTED_ORIGIN)
        .set("Cookie", `refresh_token=${refreshOutcome.value.refreshToken}`);
      expect(replayNewToken.status).toBe(401);
      expect(replayNewToken.body.code).toBe(ERROR_CODES.AUTH_TOKEN_REUSED);
    }
  });

  it("Concurrent /refresh and older-token reuse detection on the same family leaves zero active tokens", async () => {
    const login = await loginAs("customer@cinema.local");
    const token0 = String(login.cookie?.value);

    const refresh1 = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${token0}`);
    expect(refresh1.status).toBe(200);
    const token1 = String(parseRefreshCookie(refresh1)?.value);
    const hash1 = hmacSha256Hex(config.REFRESH_TOKEN_PEPPER, token1);
    const row1 = await db("refresh_tokens")
      .where({ token_hash: hash1 })
      .first();
    expect(row1).toBeTruthy();

    const baseRepo = createSessionRepository(db);
    /** @type {() => void} */
    let signalConsumed = () => {};
    const consumedReached = new Promise((resolve) => {
      signalConsumed = () => resolve(undefined);
    });
    /** @type {() => void} */
    let releaseInsert = () => {};
    const allowInsert = new Promise((resolve) => {
      releaseInsert = () => resolve(undefined);
    });

    let pausedOnce = false;
    const coordinatedRepo = {
      ...baseRepo,
      async findUserById(conn, userId, lock) {
        const user = await baseRepo.findUserById(conn, userId, lock);
        if (!pausedOnce) {
          pausedOnce = true;
          signalConsumed();
          await allowInsert;
        }
        return user;
      },
    };

    const sessionService = createSessionService({
      db,
      config,
      repository: coordinatedRepo,
    });

    // Start valid refresh(T1) and pause once it holds the account lock.
    const refreshT1Promise = sessionService.refresh({ rawRefreshToken: token1 });
    await consumedReached;

    // Concurrently replay rotated token0 -> triggers family reuse revocation
    const replayT0Promise = sessionService.refresh({ rawRefreshToken: token0 });
    const outcomes = Promise.allSettled([refreshT1Promise, replayT0Promise]);
    await new Promise((resolve) => setTimeout(resolve, 60));
    releaseInsert();

    const [refreshOutcome, replayOutcome] = await outcomes;
    expect(replayOutcome.status).toBe("rejected");
    if (replayOutcome.status === "rejected") {
      expect(replayOutcome.reason).toMatchObject({
        statusCode: 401,
        code: ERROR_CODES.AUTH_TOKEN_REUSED,
      });
    }

    const familyRows = await db("refresh_tokens")
      .where({ family_id: row1.family_id })
      .select("*");
    const unrevokedRows = familyRows.filter((row) => row.revoked_at === null);
    expect(unrevokedRows).toHaveLength(0);

    if (refreshOutcome.status === "fulfilled") {
      const replayT2 = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Origin", TRUSTED_ORIGIN)
        .set("Cookie", `refresh_token=${refreshOutcome.value.refreshToken}`);
      expect(replayT2.status).toBe(401);
      expect(replayT2.body.code).toBe(ERROR_CODES.AUTH_TOKEN_REUSED);
    }
  });

  it("Exposes live Core OpenAPI 3.1 contract at /openapi.json and Swagger UI at /docs while preserving Helmet CSP on API routes", async () => {
    const openApiRes = await request(app).get("/openapi.json");
    expect(openApiRes.status).toBe(200);
    expect(openApiRes.body.openapi).toBe("3.1.0");
    expect(openApiRes.body.paths["/api/v1/auth/login"]).toBeDefined();
    expect(openApiRes.body.paths["/api/v1/auth/refresh"]).toBeDefined();
    expect(openApiRes.body.paths["/api/v1/auth/logout"]).toBeDefined();
    expect(openApiRes.headers["content-security-policy"]).toBeDefined();

    const docsRes = await request(app).get("/docs/");
    expect(docsRes.status).toBe(200);
    expect(docsRes.headers["content-type"]).toContain("text/html");
    expect(docsRes.text).toContain("Swagger UI");
  });
});
