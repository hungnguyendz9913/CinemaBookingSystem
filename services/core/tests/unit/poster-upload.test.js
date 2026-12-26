import { createHash, generateKeyPairSync } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { posterUploadSignatureResponseSchema } from "@cinema-booking-system/shared/schemas";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { AppError } from "../../src/errors/app-error.js";
import { buildCoreOpenApiDocument } from "../../src/openapi/spec.js";
import { signAccessToken } from "../../src/services/access-token.js";
import { createPosterUploadService } from "../../src/services/poster-upload-service.js";

const CLOUD_NAME = "cinema-unit-cloud";
const API_KEY = "998877665544332";
const API_SECRET = "unit-only-cloudinary-api-secret-xyz";

/**
 * Compute expected Cloudinary SHA-1 signature for verification.
 * @param {Record<string, string | number>} params
 * @param {string} apiSecret
 */
function expectedSha1Signature(params, apiSecret) {
  const canonical = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
  return createHash("sha1")
    .update(`${canonical}${apiSecret}`)
    .digest("hex");
}

describe("services/core poster-upload-service (ADM-16B, #83)", () => {
  it("generates a deterministic SHA-1 signature matching Cloudinary canonical parameter order", () => {
    const fixedMs = 1_734_567_890_999;
    const service = createPosterUploadService({
      cloudName: CLOUD_NAME,
      apiKey: API_KEY,
      apiSecret: API_SECRET,
      now: () => fixedMs,
    });

    const result = service.createUploadSignature();
    const expectedTimestamp = 1_734_567_890;
    const expected = expectedSha1Signature(
      {
        allowed_formats: "jpg,png,webp",
        folder: "cinema/posters",
        timestamp: expectedTimestamp,
        upload_preset: "cinema_posters",
      },
      API_SECRET,
    );

    expect(result.timestamp).toBe(expectedTimestamp);
    expect(result.signature).toBe(expected);
  });

  it("returns a payload conforming to posterUploadSignatureResponseSchema", () => {
    const service = createPosterUploadService({
      cloudName: CLOUD_NAME,
      apiKey: API_KEY,
      apiSecret: API_SECRET,
      now: () => 1_734_567_890_000,
    });

    const result = service.createUploadSignature();
    expect(posterUploadSignatureResponseSchema.parse(result)).toEqual({
      uploadUrl: `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`,
      cloudName: CLOUD_NAME,
      apiKey: API_KEY,
      timestamp: 1_734_567_890,
      signature: result.signature,
      uploadPreset: "cinema_posters",
      folder: "cinema/posters",
      allowedFormats: ["jpg", "png", "webp"],
    });
  });

  it("never exposes apiSecret in the signed payload", () => {
    const service = createPosterUploadService({
      cloudName: CLOUD_NAME,
      apiKey: API_KEY,
      apiSecret: API_SECRET,
      now: () => 1_734_567_890_000,
    });

    const result = service.createUploadSignature();
    expect(JSON.stringify(result)).not.toContain(API_SECRET);
    expect("apiSecret" in result).toBe(false);
  });

  it("applies custom configured uploadPreset and folder to both output and signature", () => {
    const service = createPosterUploadService({
      cloudName: CLOUD_NAME,
      apiKey: API_KEY,
      apiSecret: API_SECRET,
      uploadPreset: "cinema_posters_custom",
      folder: "cinema/posters/custom",
      now: () => 1_734_567_895_000,
    });

    const result = service.createUploadSignature();
    expect(result.uploadPreset).toBe("cinema_posters_custom");
    expect(result.folder).toBe("cinema/posters/custom");
    expect(result.signature).toBe(
      expectedSha1Signature(
        {
          allowed_formats: "jpg,png,webp",
          folder: "cinema/posters/custom",
          timestamp: 1_734_567_895,
          upload_preset: "cinema_posters_custom",
        },
        API_SECRET,
      ),
    );
  });

  it("floors millisecond timestamps to whole Unix seconds", () => {
    const service = createPosterUploadService({
      cloudName: CLOUD_NAME,
      apiKey: API_KEY,
      apiSecret: API_SECRET,
      now: () => 1_734_567_899_999,
    });

    expect(service.createUploadSignature().timestamp).toBe(1_734_567_899);
  });

  it("produces distinct signatures when the timestamp advances", () => {
    let currentMs = 1_734_567_890_000;
    const service = createPosterUploadService({
      cloudName: CLOUD_NAME,
      apiKey: API_KEY,
      apiSecret: API_SECRET,
      now: () => currentMs,
    });

    const first = service.createUploadSignature();
    currentMs += 1_000;
    const second = service.createUploadSignature();

    expect(second.timestamp).toBe(first.timestamp + 1);
    expect(second.signature).not.toBe(first.signature);
  });

  it("throws 503 AppError when apiKey is missing", () => {
    const service = createPosterUploadService({
      cloudName: CLOUD_NAME,
      apiKey: undefined,
      apiSecret: API_SECRET,
      now: () => 1_734_567_890_000,
    });

    let thrown;
    try {
      service.createUploadSignature();
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(AppError);
    expect(thrown.statusCode).toBe(503);
    expect(thrown.code).toBe(ERROR_CODES.INTERNAL_ERROR);
    expect(thrown.message).not.toContain(API_SECRET);
  });

  it("throws 503 AppError when apiSecret is missing without leaking apiKey", () => {
    const service = createPosterUploadService({
      cloudName: CLOUD_NAME,
      apiKey: API_KEY,
      apiSecret: undefined,
      now: () => 1_734_567_890_000,
    });

    let thrown;
    try {
      service.createUploadSignature();
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(AppError);
    expect(thrown.statusCode).toBe(503);
    expect(thrown.code).toBe(ERROR_CODES.INTERNAL_ERROR);
    expect(thrown.message).not.toContain(API_KEY);
  });
});

describe("ADM-16B HTTP route, authorization, rate limiting, and OpenAPI contract (#83)", () => {
  const { privateKey } = generateKeyPairSync("ed25519");
  const testEd25519Key = privateKey
    .export({ type: "pkcs8", format: "der" })
    .toString("base64");

  const USERS = {
    admin: {
      id: "11111111-1111-4111-8111-111111111111",
      email: "admin@cinema.local",
      full_name: "Admin User",
      role_code: ROLES.ADMIN,
      cinema_cluster_id: null,
      email_verified_at: new Date(),
      session_version: 1,
      is_locked: false,
    },
    customer: {
      id: "22222222-2222-4222-8222-222222222222",
      email: "customer@cinema.local",
      full_name: "Customer User",
      role_code: ROLES.CUSTOMER,
      cinema_cluster_id: null,
      email_verified_at: new Date(),
      session_version: 1,
      is_locked: false,
    },
  };

  function makeFakeDb() {
    const byId = new Map(Object.values(USERS).map((u) => [u.id, u]));
    return /** @type {any} */ ((table) => {
      if (table === "users") {
        return {
          select() {
            return {
              where(clause) {
                return {
                  first: async () => byId.get(clause.id) ?? null,
                };
              },
            };
          },
        };
      }
      return {
        select: () => ({ where: () => ({ first: async () => null }) }),
      };
    });
  }

  function makeConfig(overrides = {}) {
    return parseEnv({
      NODE_ENV: "test",
      CORE_DATABASE_URL: "postgresql://core:core@localhost:5432/core_db_test",
      APP_ORIGIN: "http://localhost:3000",
      CORS_ALLOWED_ORIGINS: "http://localhost:3000",
      TRUST_PROXY_HOPS: "1",
      COOKIE_SECURE: "false",
      DEMO_SEED_ENABLED: "false",
      LOG_LEVEL: "silent",
      JWT_ISSUER: "cinema-core",
      JWT_AUDIENCE: "cinema-web",
      JWT_ACCESS_TTL_SECONDS: "900",
      JWT_ACCESS_SECRET: "a".repeat(48),
      REFRESH_TOKEN_PEPPER: "b".repeat(48),
      RATE_LIMIT_HMAC_KEY: "c".repeat(48),
      OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
      S2S_ED25519_PRIVATE_KEY: testEd25519Key,
      NOTIFICATION_SERVICE_URL: "http://notification:4002",
      NOTIFICATION_S2S_API_KEY: "d".repeat(32),
      CLOUDINARY_CLOUD_NAME: CLOUD_NAME,
      CLOUDINARY_API_KEY: API_KEY,
      CLOUDINARY_API_SECRET: API_SECRET,
      ...overrides,
    });
  }

  it("registers POST /api/v1/admin/movies/poster-upload-signature (ADM-16B) in Core OpenAPI spec", () => {
    const doc = buildCoreOpenApiDocument();
    const op =
      doc.paths?.["/api/v1/admin/movies/poster-upload-signature"]?.post;
    expect(op).toBeDefined();
    expect(op?.operationId).toBe("createAdminMoviePosterUploadSignature");
    expect(op?.responses?.["200"]).toBeDefined();
    expect(op?.responses?.["401"]).toBeDefined();
    expect(op?.responses?.["403"]).toBeDefined();
    expect(op?.responses?.["429"]).toBeDefined();
    expect(op?.responses?.["503"]).toBeDefined();
  });

  it("enforces Admin auth, no-store, 503 unconfigured, and 429 rate limiting on POST /api/v1/admin/movies/poster-upload-signature", async () => {
    const config = makeConfig({ RATE_LIMIT_POSTER_UPLOAD_USER_MAX: "2" });
    const app = createApp({
      config,
      db: makeFakeDb(),
      logger: createLogger({ level: "silent" }),
    });
    const adminToken = await signAccessToken({ user: USERS.admin, config });
    const customerToken = await signAccessToken({
      user: USERS.customer,
      config,
    });

    const unauth = await request(app).post(
      "/api/v1/admin/movies/poster-upload-signature",
    );
    expect(unauth.status).toBe(401);

    const forbidden = await request(app)
      .post("/api/v1/admin/movies/poster-upload-signature")
      .set("Authorization", `Bearer ${customerToken}`);
    expect(forbidden.status).toBe(403);

    const ok1 = await request(app)
      .post("/api/v1/admin/movies/poster-upload-signature")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(ok1.status).toBe(200);
    expect(ok1.headers["cache-control"]).toBe("no-store");
    expect(JSON.stringify(ok1.body)).not.toContain(API_SECRET);
    expect(posterUploadSignatureResponseSchema.parse(ok1.body).apiKey).toBe(
      API_KEY,
    );

    const ok2 = await request(app)
      .post("/api/v1/admin/movies/poster-upload-signature")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(ok2.status).toBe(200);

    const throttled = await request(app)
      .post("/api/v1/admin/movies/poster-upload-signature")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(throttled.status).toBe(429);
    expect(throttled.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);

    const unconfiguredApp = createApp({
      config: makeConfig({ CLOUDINARY_API_KEY: "", CLOUDINARY_API_SECRET: "" }),
      db: makeFakeDb(),
      logger: createLogger({ level: "silent" }),
    });
    const unavailable = await request(unconfiguredApp)
      .post("/api/v1/admin/movies/poster-upload-signature")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(unavailable.status).toBe(503);
  });
});
