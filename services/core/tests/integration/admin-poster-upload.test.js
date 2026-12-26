import { createHash, generateKeyPairSync } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { posterUploadSignatureResponseSchema } from "@cinema-booking-system/shared/schemas";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { seed } from "../../src/db/seeds/01_roles_and_demo_users.js";
import { signAccessToken } from "../../src/services/access-token.js";

const { privateKey } = generateKeyPairSync("ed25519");
const TEST_ED25519_PRIVATE_KEY = privateKey
  .export({ type: "pkcs8", format: "der" })
  .toString("base64");

const CLOUD_NAME = "cinema-test";
const API_KEY = "112233445566778";
const API_SECRET = "integration-test-cloudinary-secret-01";
const ENDPOINT = "/api/v1/admin/movies/poster-upload-signature";

/**
 * Build a valid Core test config with optional overrides.
 * @param {Record<string, string | undefined>} [overrides]
 */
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
    S2S_ED25519_PRIVATE_KEY: TEST_ED25519_PRIVATE_KEY,
    NOTIFICATION_SERVICE_URL: "http://notification:4002",
    NOTIFICATION_S2S_API_KEY: "4".repeat(32),
    CLOUDINARY_CLOUD_NAME: CLOUD_NAME,
    CLOUDINARY_API_KEY: API_KEY,
    CLOUDINARY_API_SECRET: API_SECRET,
    ...overrides,
  });
}

describe("Core Admin Movie Poster Upload Signature API integration (ADM-16B, #83)", () => {
  /** @type {import("knex").Knex} */
  let db;
  let config;
  let app;
  let adminToken;
  let customerToken;
  let staffToken;
  let managerToken;

  beforeAll(async () => {
    config = buildTestConfig();
    db = createDb(config.CORE_DATABASE_URL);
    await db.migrate.latest();
    process.env.DEMO_SEED_ENABLED = "true";
    await seed(db);

    app = createApp({
      config,
      db,
      logger: createLogger({ level: "silent" }),
    });

    const users = await db("users")
      .whereIn("email", [
        "admin@cinema.local",
        "customer@cinema.local",
        "staff.q1@cinema.local",
        "manager.q1@cinema.local",
      ])
      .select("id", "role_code", "cinema_cluster_id", "session_version");

    const byRole = Object.fromEntries(users.map((u) => [u.role_code, u]));
    adminToken = await signAccessToken({ user: byRole.admin, config });
    customerToken = await signAccessToken({ user: byRole.customer, config });
    staffToken = await signAccessToken({ user: byRole.staff, config });
    managerToken = await signAccessToken({ user: byRole.manager, config });
  });

  afterAll(async () => {
    await db?.destroy();
  });

  it("returns 200 with valid signed Cloudinary parameters, Cache-Control: no-store, and zero secret leakage for Admin", async () => {
    const res = await request(app)
      .post(ENDPOINT)
      .set("Authorization", `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(JSON.stringify(res.body)).not.toContain(API_SECRET);
    expect(JSON.stringify(res.headers)).not.toContain(API_SECRET);

    const parsed = posterUploadSignatureResponseSchema.parse(res.body);
    expect(parsed.uploadUrl).toBe(
      `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`,
    );
    expect(parsed.cloudName).toBe(CLOUD_NAME);
    expect(parsed.apiKey).toBe(API_KEY);
    expect(parsed.uploadPreset).toBe("cinema_posters");
    expect(parsed.folder).toBe("cinema/posters");
    expect(parsed.allowedFormats).toEqual(["jpg", "png", "webp"]);

    const expectedSig = createHash("sha1")
      .update(
        `allowed_formats=jpg,png,webp&folder=cinema/posters&timestamp=${parsed.timestamp}&upload_preset=cinema_posters${API_SECRET}`,
      )
      .digest("hex");
    expect(parsed.signature).toBe(expectedSig);
  });

  it("rejects unauthenticated requests with 401 AUTH_UNAUTHORIZED", async () => {
    const res = await request(app).post(ENDPOINT);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe(ERROR_CODES.AUTH_UNAUTHORIZED);
  });

  it("rejects Customer, Staff, and Manager callers with 403 AUTH_FORBIDDEN", async () => {
    for (const token of [customerToken, staffToken, managerToken]) {
      const res = await request(app)
        .post(ENDPOINT)
        .set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);
    }
  });

  it("returns 503 when Cloudinary upload credentials are not configured", async () => {
    const unconfiguredApp = createApp({
      config: buildTestConfig({
        CLOUDINARY_API_KEY: "",
        CLOUDINARY_API_SECRET: "",
      }),
      db,
      logger: createLogger({ level: "silent" }),
    });

    const res = await request(unconfiguredApp)
      .post(ENDPOINT)
      .set("Authorization", `Bearer ${adminToken}`);

    expect(res.status).toBe(503);
    expect(res.body.code).toBe(ERROR_CODES.INTERNAL_ERROR);
  });

  it("throttles excessive Admin signature requests with 429 RATE_LIMIT_EXCEEDED and Retry-After", async () => {
    const limitedApp = createApp({
      config: buildTestConfig({ RATE_LIMIT_POSTER_UPLOAD_USER_MAX: "2" }),
      db,
      logger: createLogger({ level: "silent" }),
    });

    const first = await request(limitedApp)
      .post(ENDPOINT)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(first.status).toBe(200);

    const second = await request(limitedApp)
      .post(ENDPOINT)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(second.status).toBe(200);

    const third = await request(limitedApp)
      .post(ENDPOINT)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(third.status).toBe(429);
    expect(third.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(Number(third.headers["retry-after"])).toBeGreaterThanOrEqual(1);
  });
});
