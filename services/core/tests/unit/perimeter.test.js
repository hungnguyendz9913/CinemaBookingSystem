import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import { PassThrough } from "node:stream";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseEnv } from "../../src/config/env.js";
import { createApp } from "../../src/app.js";
import { buildCoreOpenApiDocument } from "../../src/openapi/spec.js";
import { createLogger } from "../../src/config/logger.js";
import { errorHandler } from "../../src/middlewares/error-handler.js";
import { createCoreRateLimiters } from "../../src/middlewares/rate-limit.js";
import { bookingCodeInput } from "../../src/routes/booking-lookup.js";
import * as validateModule from "../../src/middlewares/validate.js";
import { cancelBookingInput } from "../../src/services/booking-cancellation.js";
import {
  buildCatalogSearchParams,
  escapeLikePattern,
} from "../../src/services/catalog-search.js";

describe("Private response headers", () => {
  function privateClient() {
    const db = /** @type {any} */ (() => { throw new Error("Unexpected database access"); });
    return request(createApp({
      db,
      config: parseEnv(makeValidCoreEnv({ RATE_LIMIT_GLOBAL_MAX: "1" })),
      logger: createLogger({ level: "silent" }),
    }));
  }

  it("keeps report and filter errors private when the global limiter runs first", async () => {
    const client = privateClient();
    await client.get("/api/v1/operations/reports").expect(401).expect("Cache-Control", "no-store");
    for (const suffix of ["", "/options"]) {
      await client.get("/api/v1/operations/reports" + suffix).expect(429)
        .expect("Cache-Control", "no-store").expect("Retry-After", /^[1-9]\d*$/);
    }
  });

  it("prevents caching account errors before JSON parsing succeeds", async () => {
    await privateClient().patch("/api/v1/account/profile").type("json").send("{")
      .expect(400).expect("Cache-Control", "no-store");
  });

  it("prevents caching account reads and confirmation errors from the global limiter", async () => {
    const client = privateClient();
    await client.get("/api/v1/account/profile").expect(401).expect("Cache-Control", "no-store");
    await client.get("/api/v1/account/profile").expect(429).expect("Cache-Control", "no-store");
    await client.post("/api/v1/account/email-changes/confirm").send({}).expect(429).expect("Cache-Control", "no-store");
  });

  it("declares Cache-Control no-store and 429 Retry-After headers on ACC-01..05 in OpenAPI", () => {
    const doc = buildCoreOpenApiDocument();
    const accountOps = [
      ["/api/v1/account/profile", "get"],
      ["/api/v1/account/profile", "patch"],
      ["/api/v1/account/bookings", "get"],
      ["/api/v1/account/email-changes", "post"],
      ["/api/v1/account/email-changes/confirm", "post"],
    ];
    for (const [path, method] of accountOps) {
      const op = /** @type {any} */ (doc.paths?.[path]?.[method]);
      expect(op, `${method.toUpperCase()} ${path}`).toBeDefined();
      for (const [status, response] of Object.entries(op.responses ?? {})) {
        const cacheHeader = /** @type {any} */ (response)?.headers?.[
          "Cache-Control"
        ];
        expect(
          cacheHeader,
          `${method.toUpperCase()} ${path} ${status} Cache-Control`,
        ).toBeDefined();
        expect(cacheHeader?.schema?.type).toBe("string");
        expect(cacheHeader?.schema?.example).toBe("no-store");
      }
      const retryHeader = op.responses?.["429"]?.headers?.["Retry-After"];
      expect(
        retryHeader,
        `${method.toUpperCase()} ${path} 429 Retry-After`,
      ).toBeDefined();
      expect(retryHeader?.schema?.type).toBe("integer");
    }
  });
});

describe("Core BKG-13 cancellation perimeter", () => {
  const path = "/api/v1/bookings/00000000-0000-4000-8000-000000000100/cancel";
  const key = "cancel-key-demo-0001";
  it.each([
    ["missing key", {}, 400],
    ["short key", { "Idempotency-Key": "short" }, 400],
    ["oversized key", { "Idempotency-Key": "a".repeat(129) }, 400],
    ["invalid key characters", { "Idempotency-Key": "invalid booking key" }, 400],
    ["mixed credentials", { "Idempotency-Key": key, Authorization: "Bearer invalid", "X-Booking-Access": "x" }, 400],
    ["bad bearer", { "Idempotency-Key": key, Authorization: "Bearer invalid" }, 401],
    ["no booking authority", { "Idempotency-Key": key }, 404],
    ["checkout cookie only", { "Idempotency-Key": key, Cookie: `guest_checkout=${"a".repeat(43)}` }, 404],
  ])("rejects %s before using booking data", async (_scenario, headers, status) => {
    const db = /** @type {any} */ (() => { throw new Error("Unexpected booking DB access"); });
    const app = createApp({ db, config: parseEnv(makeValidCoreEnv()), logger: createLogger({ level: "silent" }) });
    const res = await request(app).post(path).set(headers).send({ confirm: true }).expect(status);
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});

describe("Core BKG-13 cancellation confirmation", () => {
  it.each([
    { body: { confirm: true }, accepted: true },
    { body: {}, accepted: false },
    { body: { confirm: false }, accepted: false },
    { body: { confirm: "true" }, accepted: false },
    { body: { confirm: true, reason: "admin" }, accepted: false },
    { body: { confirm: true, ticketIds: [] }, accepted: false },
    { body: [true], accepted: false },
    { body: null, accepted: false },
  ])("validates $body with result $accepted", ({ body, accepted }) => {
    expect(cancelBookingInput.safeParse(body).success).toBe(accepted);
  });
});

const { privateKey } = generateKeyPairSync("ed25519");
const VALID_ED25519_PRIVATE_KEY = privateKey
  .export({ type: "pkcs8", format: "der" })
  .toString("base64");

const KNOWN_DEV_DEFAULTS = Object.freeze({
  JWT_ACCESS_SECRET: "local-dev-jwt-access-secret-do-not-use-in-prod-01",
  REFRESH_TOKEN_PEPPER: "local-dev-refresh-token-pepper-do-not-use-in-prod-02",
  RATE_LIMIT_HMAC_KEY: "local-dev-rate-limit-hmac-key-do-not-use-in-prod-03",
  OUTBOX_ENCRYPTION_KEY:
    "k1:0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20",
  S2S_ED25519_PRIVATE_KEY:
    "MC4CAQAwBQYDK2VwBCIEIOs7CkREfcTGfQsGyPWjq14nyS3kBJbTL/thakjIPmuW",
  NOTIFICATION_S2S_API_KEY: "local-dev-notification-s2s-api-key-04",
  CLOUDINARY_CLOUD_NAME: "local-dev-cinema",
});

const KNOWN_DEV_ED25519_PEM = createPrivateKey({
  key: Buffer.from(KNOWN_DEV_DEFAULTS.S2S_ED25519_PRIVATE_KEY, "base64"),
  format: "der",
  type: "pkcs8",
})
  .export({ type: "pkcs8", format: "pem" })
  .toString();

function makeValidCoreEnv(overrides = {}) {
  return {
    NODE_ENV: "test",
    PORT: "4000",
    CORE_DATABASE_URL: "postgresql://core_role:secret@postgres:5432/core_db",
    APP_ORIGIN: "http://localhost:3000",
    CORS_ALLOWED_ORIGINS: "http://localhost:3000,http://web:3000",
    TRUST_PROXY_HOPS: "1",
    COOKIE_SECURE: "false",
    DEMO_SEED_ENABLED: "false",
    LOG_LEVEL: "info",
    JSON_BODY_LIMIT: "100kb",
    JWT_ISSUER: "cinema-core",
    JWT_AUDIENCE: "cinema-web",
    JWT_ACCESS_TTL_SECONDS: "900",
    JWT_ACCESS_SECRET: "a".repeat(40),
    REFRESH_TOKEN_PEPPER: "b".repeat(40),
    RATE_LIMIT_HMAC_KEY: "c".repeat(40),
    OUTBOX_ENCRYPTION_KEY: `k1:${"01".repeat(32)}`,
    S2S_ED25519_KEY_ID: "core-s2s-test",
    S2S_ED25519_PRIVATE_KEY: VALID_ED25519_PRIVATE_KEY,
    NOTIFICATION_SERVICE_URL: "http://notification:4002",
    NOTIFICATION_S2S_API_KEY: "d".repeat(32),
    CLOUDINARY_CLOUD_NAME: "cinema-test-cloud",
    ...overrides,
  };
}

describe("Core perimeter config validation & pino redaction", () => {
  it("parses valid environment configuration into typed settings", () => {
    const config = parseEnv(makeValidCoreEnv());
    expect(config.PORT).toBe(4000);
    expect(config.TRUST_PROXY_HOPS).toBe(1);
    expect(config.CORS_ALLOWED_ORIGINS).toEqual([
      "http://localhost:3000",
      "http://web:3000",
    ]);
    expect(config.COOKIE_SECURE).toBe(false);
    expect(config.DEMO_SEED_ENABLED).toBe(false);
  });

  it("fails fast on missing required env keys without leaking secret values", () => {
    const env = makeValidCoreEnv({
      JWT_ACCESS_SECRET: "",
      REFRESH_TOKEN_PEPPER: "super-sensitive-pepper-value-do-not-leak-1234",
    });
    let thrown;
    try {
      parseEnv(env);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown.message).toContain("JWT_ACCESS_SECRET");
    expect(thrown.message).not.toContain("super-sensitive-pepper-value");
  });

  it("rejects JWT_ACCESS_SECRET shorter than 32 UTF-8 bytes", () => {
    expect(() =>
      parseEnv(makeValidCoreEnv({ JWT_ACCESS_SECRET: "short-secret" })),
    ).toThrow(/JWT_ACCESS_SECRET/);
  });

  it("rejects wildcard * in CORS_ALLOWED_ORIGINS", () => {
    expect(() =>
      parseEnv(makeValidCoreEnv({ CORS_ALLOWED_ORIGINS: "*" })),
    ).toThrow(/CORS_ALLOWED_ORIGINS/);
  });

  it("rejects COOKIE_SECURE=false or DEMO_SEED_ENABLED=true in production", () => {
    expect(() =>
      parseEnv(
        makeValidCoreEnv({
          NODE_ENV: "production",
          COOKIE_SECURE: "false",
          DEMO_SEED_ENABLED: "false",
        }),
      ),
    ).toThrow(/COOKIE_SECURE/);

    expect(() =>
      parseEnv(
        makeValidCoreEnv({
          NODE_ENV: "production",
          COOKIE_SECURE: "true",
          DEMO_SEED_ENABLED: "true",
        }),
      ),
    ).toThrow(/DEMO_SEED_ENABLED/);
  });

  it("rejects looser-than-default rate-limit overrides in production", () => {
    expect(() =>
      parseEnv(
        makeValidCoreEnv({
          NODE_ENV: "production",
          COOKIE_SECURE: "true",
          DEMO_SEED_ENABLED: "false",
          RATE_LIMIT_LOGIN_IP_MAX: "100",
        }),
      ),
    ).toThrow(/RATE_LIMIT_LOGIN_IP_MAX/);
  });

  it("enforces distinct cryptographic secrets per SEC-09", () => {
    const duplicated = "z".repeat(48);
    expect(() =>
      parseEnv(
        makeValidCoreEnv({
          JWT_ACCESS_SECRET: duplicated,
          REFRESH_TOKEN_PEPPER: duplicated,
        }),
      ),
    ).toThrow(/distinct|separate|unique/i);
  });

  it("rejects known development default credentials in production without leaking secret values", () => {
    const prodBase = {
      NODE_ENV: "production",
      COOKIE_SECURE: "true",
      DEMO_SEED_ENABLED: "false",
    };

    /** @type {Array<[string, string]>} */
    const cases = [
      ["JWT_ACCESS_SECRET", KNOWN_DEV_DEFAULTS.JWT_ACCESS_SECRET],
      ["REFRESH_TOKEN_PEPPER", KNOWN_DEV_DEFAULTS.REFRESH_TOKEN_PEPPER],
      ["RATE_LIMIT_HMAC_KEY", KNOWN_DEV_DEFAULTS.RATE_LIMIT_HMAC_KEY],
      ["OUTBOX_ENCRYPTION_KEY", KNOWN_DEV_DEFAULTS.OUTBOX_ENCRYPTION_KEY],
      [
        "OUTBOX_ENCRYPTION_KEY",
        "k9:0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20",
      ],
      ["S2S_ED25519_PRIVATE_KEY", KNOWN_DEV_DEFAULTS.S2S_ED25519_PRIVATE_KEY],
      ["S2S_ED25519_PRIVATE_KEY", KNOWN_DEV_ED25519_PEM],
      ["NOTIFICATION_S2S_API_KEY", KNOWN_DEV_DEFAULTS.NOTIFICATION_S2S_API_KEY],
      ["CLOUDINARY_CLOUD_NAME", KNOWN_DEV_DEFAULTS.CLOUDINARY_CLOUD_NAME],
    ];

    for (const [key, value] of cases) {
      let thrown;
      try {
        parseEnv(makeValidCoreEnv({ ...prodBase, [key]: value }));
      } catch (err) {
        thrown = err;
      }
      expect(thrown, `expected ${key} dev default to fail in production`).toBeInstanceOf(
        Error,
      );
      expect(thrown.message).toContain(key);
      expect(thrown.message).not.toContain(value);
    }
  });

  it("rejects missing credentials in production and still accepts dev defaults in development", () => {
    const prodBase = {
      NODE_ENV: "production",
      COOKIE_SECURE: "true",
      DEMO_SEED_ENABLED: "false",
    };
    for (const key of Object.keys(KNOWN_DEV_DEFAULTS)) {
      expect(() =>
        parseEnv(makeValidCoreEnv({ ...prodBase, [key]: undefined })),
      ).toThrow(new RegExp(key));
    }

    const devConfig = parseEnv(
      makeValidCoreEnv({
        NODE_ENV: "development",
        ...KNOWN_DEV_DEFAULTS,
      }),
    );
    expect(devConfig.NODE_ENV).toBe("development");
    expect(devConfig.CLOUDINARY_CLOUD_NAME).toBe(
      KNOWN_DEV_DEFAULTS.CLOUDINARY_CLOUD_NAME,
    );

    const testDefaultConfig = parseEnv(
      makeValidCoreEnv({ CLOUDINARY_CLOUD_NAME: undefined }),
    );
    expect(testDefaultConfig.CLOUDINARY_CLOUD_NAME).toBe("local-dev-cinema");

    expect(() =>
      parseEnv(makeValidCoreEnv({ CLOUDINARY_CLOUD_NAME: "bad/cloud name" })),
    ).toThrow(/CLOUDINARY_CLOUD_NAME/);
  });

  it("validates Cloudinary poster upload env defaults, pairing, format, rate limit, and prod placeholder guards (#83)", () => {
    const defaults = parseEnv(makeValidCoreEnv());
    expect(defaults.CLOUDINARY_POSTER_UPLOAD_PRESET).toBe("cinema_posters");
    expect(defaults.CLOUDINARY_POSTER_FOLDER).toBe("cinema/posters");
    expect(defaults.CLOUDINARY_API_KEY).toBeUndefined();
    expect(defaults.CLOUDINARY_API_SECRET).toBeUndefined();
    expect(defaults.RATE_LIMIT_POSTER_UPLOAD_USER_MAX).toBe(30);

    const paired = parseEnv(
      makeValidCoreEnv({
        CLOUDINARY_API_KEY: "123456789012345",
        CLOUDINARY_API_SECRET: "super-secret-signing-material-01",
        CLOUDINARY_POSTER_UPLOAD_PRESET: "cinema_posters_v2",
        CLOUDINARY_POSTER_FOLDER: "cinema/posters/hd",
      }),
    );
    expect(paired.CLOUDINARY_API_KEY).toBe("123456789012345");
    expect(paired.CLOUDINARY_API_SECRET).toBe("super-secret-signing-material-01");
    expect(paired.CLOUDINARY_POSTER_UPLOAD_PRESET).toBe("cinema_posters_v2");
    expect(paired.CLOUDINARY_POSTER_FOLDER).toBe("cinema/posters/hd");

    expect(() =>
      parseEnv(
        makeValidCoreEnv({
          CLOUDINARY_API_KEY: "123456789012345",
          CLOUDINARY_API_SECRET: "",
        }),
      ),
    ).toThrow(/CLOUDINARY_API_SECRET/);

    expect(() =>
      parseEnv(
        makeValidCoreEnv({
          CLOUDINARY_API_KEY: "",
          CLOUDINARY_API_SECRET: "super-secret-signing-material-01",
        }),
      ),
    ).toThrow(/CLOUDINARY_API_KEY/);

    expect(() =>
      parseEnv(
        makeValidCoreEnv({ CLOUDINARY_POSTER_UPLOAD_PRESET: "bad/preset" }),
      ),
    ).toThrow(/CLOUDINARY_POSTER_UPLOAD_PRESET/);

    expect(() =>
      parseEnv(makeValidCoreEnv({ CLOUDINARY_POSTER_FOLDER: "../escape" })),
    ).toThrow(/CLOUDINARY_POSTER_FOLDER/);

    const prodBase = {
      NODE_ENV: "production",
      COOKIE_SECURE: "true",
      DEMO_SEED_ENABLED: "false",
    };

    let keyErr;
    try {
      parseEnv(
        makeValidCoreEnv({
          ...prodBase,
          CLOUDINARY_API_KEY: "local-dev-cloudinary-key",
          CLOUDINARY_API_SECRET: "real-prod-secret-value-99",
        }),
      );
    } catch (err) {
      keyErr = err;
    }
    expect(keyErr).toBeInstanceOf(Error);
    expect(keyErr.message).toContain("CLOUDINARY_API_KEY");
    expect(keyErr.message).not.toContain("local-dev-cloudinary-key");

    let secretErr;
    try {
      parseEnv(
        makeValidCoreEnv({
          ...prodBase,
          CLOUDINARY_API_KEY: "987654321098765",
          CLOUDINARY_API_SECRET: "do-not-use-in-prod-cloudinary-secret",
        }),
      );
    } catch (err) {
      secretErr = err;
    }
    expect(secretErr).toBeInstanceOf(Error);
    expect(secretErr.message).toContain("CLOUDINARY_API_SECRET");
    expect(secretErr.message).not.toContain(
      "do-not-use-in-prod-cloudinary-secret",
    );

    expect(() =>
      parseEnv(
        makeValidCoreEnv({
          ...prodBase,
          RATE_LIMIT_POSTER_UPLOAD_USER_MAX: "100",
        }),
      ),
    ).toThrow(/RATE_LIMIT_POSTER_UPLOAD_USER_MAX/);
  });

  it("validateQuery parses req.query and forwards ZodError on invalid params", () => {
    expect(typeof validateModule.validateQuery).toBe("function");
    const middleware = validateModule.validateQuery(
      z.strictObject({ page: z.coerce.number().int().min(1).default(1) }),
    );

    const validReq = /** @type {any} */ ({ query: { page: "3" } });
    let nextArg;
    middleware(validReq, /** @type {any} */ ({}), (err) => {
      nextArg = err;
    });
    expect(nextArg).toBeUndefined();
    expect(validReq.validatedQuery).toEqual({ page: 3 });

    const invalidReq = /** @type {any} */ ({ query: { extra: "1" } });
    middleware(invalidReq, /** @type {any} */ ({}), (err) => {
      nextArg = err;
    });
    expect(nextArg).toBeInstanceOf(z.ZodError);
  });

  it("redacts verificationUrl, recipientEmail, email, token, password, authorization, and x-api-key in pino logs", () => {
    const chunks = [];
    const stream = new PassThrough();
    stream.on("data", (chunk) => chunks.push(chunk.toString("utf8")));

    const logger = createLogger({ level: "info", destination: stream });
    logger.info(
      {
        req: {
          headers: {
            authorization: "Bearer top-secret-jwt",
            "x-api-key": "top-secret-api-key",
            "x-signature": "signed-payment-event-proof",
            cookie: "refresh_token=raw-cookie-value",
          },
        },
        payload: {
          verificationUrl: "http://localhost:3000/verify-email#rawProofToken",
          recipientEmail: "alice@example.com",
          email: "alice@example.com",
          token: "rawProofToken",
          password: "PlainPassword123!",
        },
        verificationUrl: "http://localhost:3000/verify-email#topLevel",
        recipientEmail: "bob@example.com",
        email: "bob@example.com",
        token: "topLevelToken",
        password: "TopLevelPassword!",
      },
      "audit sensitive fields",
    );

    const output = chunks.join("");
    expect(output).not.toContain("top-secret-jwt");
    expect(output).not.toContain("top-secret-api-key");
    expect(output).not.toContain("signed-payment-event-proof");
    expect(output).not.toContain("raw-cookie-value");
    expect(output).not.toContain("rawProofToken");
    expect(output).not.toContain("alice@example.com");
    expect(output).not.toContain("PlainPassword123!");
    expect(output).not.toContain("bob@example.com");
    expect(output).not.toContain("topLevelToken");
    expect(output).not.toContain("TopLevelPassword!");
    expect(output).toContain("[Redacted]");
  });

  it("redacts lookup proof, access header and grant fields in structured logs", () => {
    const chunks = [];
    const stream = new PassThrough();
    stream.on("data", (chunk) => chunks.push(chunk.toString("utf8")));
    const logger = createLogger({ level: "info", destination: stream });
    logger.info({
      req: { headers: { "x-booking-access": "fixture-header" } },
      payload: {
        bookingCode: "fixture-booking", otp: "002244",
        bookingAccessToken: "fixture-nested-grant", qrPayload: "fixture-qr",
      },
      bookingAccessToken: "fixture-grant",
    });

    const output = chunks.join("");
    expect(output).toContain("[Redacted]");
    for (const value of ["fixture-header", "fixture-booking", "002244", "fixture-nested-grant", "fixture-grant", "fixture-qr"]) {
      expect(output.includes(value)).toBe(false);
    }
  });

  it("validates a dedicated booking OTP send IP limit", () => {
    expect(parseEnv(makeValidCoreEnv()).RATE_LIMIT_BOOKING_OTP_SEND_IP_MAX).toBe(20);
    expect(parseEnv(makeValidCoreEnv({ RATE_LIMIT_BOOKING_OTP_SEND_IP_MAX: "3" })).RATE_LIMIT_BOOKING_OTP_SEND_IP_MAX).toBe(3);
    expect(() => parseEnv(makeValidCoreEnv({ RATE_LIMIT_BOOKING_OTP_SEND_IP_MAX: "0" }))).toThrow(/RATE_LIMIT_BOOKING_OTP_SEND_IP_MAX/);
  });

  it("validates a dedicated booking OTP verification IP limit", () => {
    expect(parseEnv(makeValidCoreEnv()).RATE_LIMIT_BOOKING_OTP_VERIFY_IP_MAX).toBe(10);
    expect(parseEnv(makeValidCoreEnv({ RATE_LIMIT_BOOKING_OTP_VERIFY_IP_MAX: "2" })).RATE_LIMIT_BOOKING_OTP_VERIFY_IP_MAX).toBe(2);
    expect(() => parseEnv(makeValidCoreEnv({ RATE_LIMIT_BOOKING_OTP_VERIFY_IP_MAX: "0" }))).toThrow(/RATE_LIMIT_BOOKING_OTP_VERIFY_IP_MAX/);
  });

  it("rejects mixed detail credentials before querying a booking", async () => {
    const db = /** @type {any} */ (() => { throw new Error("Unexpected DB access"); });
    const app = createApp({ db, config: parseEnv(makeValidCoreEnv()), logger: createLogger({ level: "silent" }) });
    const res = await request(app)
      .get("/api/v1/bookings/00000000-0000-4000-8000-000000000100/detail")
      .set({ Authorization: "Bearer fixture", "X-Booking-Access": "fixture" }).expect(400);
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it.each([
    ["trims a human-readable code", { bookingCode: " ABC-123 " }, "ABC-123"],
    ["preserves a stored 32-character code", { bookingCode: "f".repeat(32) }, "f".repeat(32)],
    ["preserves case", { bookingCode: "AbC" }, "AbC"],
    ["rejects whitespace alone", { bookingCode: " " }, null],
    ["rejects excess length", { bookingCode: "a".repeat(33) }, null],
    ["rejects separators outside the contract", { bookingCode: "A/B" }, null],
    ["rejects a numeric code", { bookingCode: 42 }, null],
    ["rejects an extra contact field", { bookingCode: "ABC", recipientEmail: "extra@example.test" }, null],
  ])("booking lookup validation %s", (_name, input, expected) => {
    const result = bookingCodeInput.safeParse(input);
    expect(result.success ? result.data.bookingCode : null).toBe(expected);
  });

  it("parses RATE_LIMIT_SUGGESTIONS_MAX with default 30 and rejects invalid or >30 production overrides (M-04)", () => {
    const defaultCfg = parseEnv(makeValidCoreEnv());
    expect(/** @type {any} */ (defaultCfg).RATE_LIMIT_SUGGESTIONS_MAX).toBe(30);

    const testOverrideCfg = parseEnv(
      makeValidCoreEnv({ RATE_LIMIT_SUGGESTIONS_MAX: "5" }),
    );
    expect(
      /** @type {any} */ (testOverrideCfg).RATE_LIMIT_SUGGESTIONS_MAX,
    ).toBe(5);

    expect(() =>
      parseEnv(makeValidCoreEnv({ RATE_LIMIT_SUGGESTIONS_MAX: "0" })),
    ).toThrow(/RATE_LIMIT_SUGGESTIONS_MAX/);
    expect(() =>
      parseEnv(makeValidCoreEnv({ RATE_LIMIT_SUGGESTIONS_MAX: "abc" })),
    ).toThrow(/RATE_LIMIT_SUGGESTIONS_MAX/);

    expect(() =>
      parseEnv(
        makeValidCoreEnv({
          NODE_ENV: "production",
          COOKIE_SECURE: "true",
          DEMO_SEED_ENABLED: "false",
          RATE_LIMIT_SUGGESTIONS_MAX: "31",
        }),
      ),
    ).toThrow(/RATE_LIMIT_SUGGESTIONS_MAX/);
  });

  it("createCoreRateLimiters exposes suggestionsIpLimiter emitting 429 RATE_LIMIT_EXCEEDED with Retry-After (M-04)", async () => {
    const cfg = parseEnv(
      makeValidCoreEnv({ RATE_LIMIT_SUGGESTIONS_MAX: "2" }),
    );
    const limiters = createCoreRateLimiters(cfg);
    expect(typeof /** @type {any} */ (limiters).suggestionsIpLimiter).toBe(
      "function",
    );

    const app = express();
    app.use((req, _res, next) => {
      /** @type {any} */ (req).requestId = "req-rate-limit-test";
      next();
    });
    app.get(
      "/api/v1/movies/suggestions",
      /** @type {any} */ (limiters).suggestionsIpLimiter,
      (_req, res) => {
        res.status(200).json({ items: [] });
      },
    );
    app.use(errorHandler);

    await request(app).get("/api/v1/movies/suggestions").expect(200);
    await request(app).get("/api/v1/movies/suggestions").expect(200);
    const blocked = await request(app)
      .get("/api/v1/movies/suggestions")
      .expect(429);

    expect(blocked.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThanOrEqual(1);
  });

  it("catalog-search helper exports escapeLikePattern and buildCatalogSearchParams for shared reuse", () => {
    expect(escapeLikePattern("100%_a\\b")).toBe("100\\%\\_a\\\\b");
    expect(buildCatalogSearchParams("   ")).toBeUndefined();

    const params = buildCatalogSearchParams("  Đào Phở  ");
    expect(params).toMatchObject({
      rawTrimmed: "Đào Phở",
      normalizedQuery: "dao pho",
      tsQueryText: "dao:* & pho:*",
      hasWildcardChars: false,
    });
  });
});
