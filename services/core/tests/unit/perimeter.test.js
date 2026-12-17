import { generateKeyPairSync } from "node:crypto";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";

const { privateKey } = generateKeyPairSync("ed25519");
const VALID_ED25519_PRIVATE_KEY = privateKey
  .export({ type: "pkcs8", format: "der" })
  .toString("base64");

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
    expect(output).not.toContain("raw-cookie-value");
    expect(output).not.toContain("rawProofToken");
    expect(output).not.toContain("alice@example.com");
    expect(output).not.toContain("PlainPassword123!");
    expect(output).not.toContain("bob@example.com");
    expect(output).not.toContain("topLevelToken");
    expect(output).not.toContain("TopLevelPassword!");
    expect(output).toContain("[Redacted]");
  });
});
