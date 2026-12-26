import { generateKeyPairSync } from "node:crypto";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { parseEnv } from "../../src/config/env.js";
import { createLogger, LOGGER_REDACT_PATHS } from "../../src/config/logger.js";

const { privateKey } = generateKeyPairSync("ed25519");
const VALID_ED25519_PRIVATE_KEY = privateKey
  .export({ type: "pkcs8", format: "der" })
  .toString("base64");

const VALID_GOOGLE_ENV = Object.freeze({
  GOOGLE_CLIENT_ID: "1234567890-testclient.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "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567890",
  GOOGLE_CALLBACK_URL: "http://localhost:3000/auth/google/callback",
  OAUTH_FLOW_ENCRYPTION_KEY: `g1:${"ab".repeat(32)}`,
});

function makeCoreEnv(overrides = {}) {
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

describe("Core Google OAuth environment config & logger redaction (EXT-04)", () => {
  it("keeps Google OAuth disabled by default with documented defaults when optional vars are omitted", () => {
    const config = /** @type {any} */ (parseEnv(makeCoreEnv()));
    expect(config.GOOGLE_OAUTH_ENABLED).toBe(false);
    expect(config.GOOGLE_OIDC_ISSUER).toBe("https://accounts.google.com");
    expect(config.GOOGLE_OIDC_TIMEOUT_MS).toBe(5000);
    expect(config.RATE_LIMIT_OAUTH_START_IP_MAX).toBe(20);
    expect(config.RATE_LIMIT_OAUTH_CALLBACK_IP_MAX).toBe(30);
  });

  it("enables Google OAuth when all four Google settings are validly configured", () => {
    const config = /** @type {any} */ (
      parseEnv(makeCoreEnv(VALID_GOOGLE_ENV))
    );
    expect(config.GOOGLE_OAUTH_ENABLED).toBe(true);
    expect(config.GOOGLE_CLIENT_ID).toBe(VALID_GOOGLE_ENV.GOOGLE_CLIENT_ID);
    expect(config.GOOGLE_CALLBACK_URL).toBe(
      VALID_GOOGLE_ENV.GOOGLE_CALLBACK_URL,
    );
    expect(config.OAUTH_FLOW_ENCRYPTION_KEY).toBe(
      VALID_GOOGLE_ENV.OAUTH_FLOW_ENCRYPTION_KEY,
    );
  });

  it("enforces all-or-nothing configuration for GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_CALLBACK_URL, and OAUTH_FLOW_ENCRYPTION_KEY without leaking secrets", () => {
    const partialCases = [
      { GOOGLE_CLIENT_ID: VALID_GOOGLE_ENV.GOOGLE_CLIENT_ID },
      {
        GOOGLE_CLIENT_ID: VALID_GOOGLE_ENV.GOOGLE_CLIENT_ID,
        GOOGLE_CLIENT_SECRET: "super-secret-google-value-never-leak",
      },
      {
        GOOGLE_CLIENT_ID: VALID_GOOGLE_ENV.GOOGLE_CLIENT_ID,
        GOOGLE_CLIENT_SECRET: "super-secret-google-value-never-leak",
        GOOGLE_CALLBACK_URL: VALID_GOOGLE_ENV.GOOGLE_CALLBACK_URL,
      },
      { OAUTH_FLOW_ENCRYPTION_KEY: VALID_GOOGLE_ENV.OAUTH_FLOW_ENCRYPTION_KEY },
    ];

    for (const partial of partialCases) {
      let thrown;
      try {
        parseEnv(makeCoreEnv(partial));
      } catch (err) {
        thrown = err;
      }
      expect(thrown).toBeInstanceOf(Error);
      expect(thrown.message).toMatch(/GOOGLE_CLIENT_ID|OAUTH_FLOW_ENCRYPTION_KEY/i);
      expect(thrown.message).not.toContain(
        "super-secret-google-value-never-leak",
      );
    }
  });

  it("validates GOOGLE_CALLBACK_URL origin against CORS_ALLOWED_ORIGINS and requires exact /auth/google/callback pathname", () => {
    expect(() =>
      parseEnv(
        makeCoreEnv({
          ...VALID_GOOGLE_ENV,
          GOOGLE_CALLBACK_URL: "https://evil.example.com/auth/google/callback",
        }),
      ),
    ).toThrow(/GOOGLE_CALLBACK_URL/);

    expect(() =>
      parseEnv(
        makeCoreEnv({
          ...VALID_GOOGLE_ENV,
          GOOGLE_CALLBACK_URL: "http://localhost:3000/wrong/path",
        }),
      ),
    ).toThrow(/GOOGLE_CALLBACK_URL/);

    expect(() =>
      parseEnv(
        makeCoreEnv({
          ...VALID_GOOGLE_ENV,
          GOOGLE_CALLBACK_URL:
            "http://localhost:3000/auth/google/callback?foo=bar",
        }),
      ),
    ).toThrow(/GOOGLE_CALLBACK_URL/);
  });

  it("enforces OAUTH_FLOW_ENCRYPTION_KEY format, SEC-09 distinctness from OUTBOX_ENCRYPTION_KEY, and prod dev-default rejection", () => {
    expect(() =>
      parseEnv(
        makeCoreEnv({
          ...VALID_GOOGLE_ENV,
          OAUTH_FLOW_ENCRYPTION_KEY: "not-a-valid-hex-key",
        }),
      ),
    ).toThrow(/OAUTH_FLOW_ENCRYPTION_KEY/);

    // Same hex key material with different keyId must still fail SEC-09 distinctness
    expect(() =>
      parseEnv(
        makeCoreEnv({
          ...VALID_GOOGLE_ENV,
          OUTBOX_ENCRYPTION_KEY: `k1:${"01".repeat(32)}`,
          OAUTH_FLOW_ENCRYPTION_KEY: `g2:${"01".repeat(32)}`,
        }),
      ),
    ).toThrow(/distinct|OAUTH_FLOW_ENCRYPTION_KEY/i);

    const prodBase = {
      NODE_ENV: "production",
      COOKIE_SECURE: "true",
      DEMO_SEED_ENABLED: "false",
      APP_ORIGIN: "https://cinema.example.com",
      CORS_ALLOWED_ORIGINS: "https://cinema.example.com",
      ...VALID_GOOGLE_ENV,
      GOOGLE_CALLBACK_URL: "https://cinema.example.com/auth/google/callback",
    };

    expect(() =>
      parseEnv(
        makeCoreEnv({
          ...prodBase,
          OAUTH_FLOW_ENCRYPTION_KEY:
            "g1:201f1e1d1c1b1a191817161514131211100f0e0d0c0b0a090807060504030201",
        }),
      ),
    ).toThrow(/OAUTH_FLOW_ENCRYPTION_KEY/);

    expect(() =>
      parseEnv(
        makeCoreEnv({
          ...prodBase,
          GOOGLE_CLIENT_SECRET: "local-dev-google-client-secret",
        }),
      ),
    ).toThrow(/GOOGLE_CLIENT_SECRET/);
  });

  it("forces GOOGLE_OIDC_ISSUER to https://accounts.google.com in production while allowing http stub in non-production", () => {
    const stubConfig = /** @type {any} */ (
      parseEnv(
        makeCoreEnv({
          ...VALID_GOOGLE_ENV,
          GOOGLE_OIDC_ISSUER: "http://google-oidc-stub:4099",
        }),
      )
    );
    expect(stubConfig.GOOGLE_OIDC_ISSUER).toBe("http://google-oidc-stub:4099");

    const prodBase = {
      NODE_ENV: "production",
      COOKIE_SECURE: "true",
      DEMO_SEED_ENABLED: "false",
      APP_ORIGIN: "https://cinema.example.com",
      CORS_ALLOWED_ORIGINS: "https://cinema.example.com",
      ...VALID_GOOGLE_ENV,
      GOOGLE_CALLBACK_URL: "https://cinema.example.com/auth/google/callback",
    };

    expect(() =>
      parseEnv(
        makeCoreEnv({
          ...prodBase,
          GOOGLE_OIDC_ISSUER: "http://google-oidc-stub:4099",
        }),
      ),
    ).toThrow(/GOOGLE_OIDC_ISSUER/);

    expect(() =>
      parseEnv(
        makeCoreEnv({
          ...prodBase,
          GOOGLE_OIDC_ISSUER: "https://evil.example.com",
        }),
      ),
    ).toThrow(/GOOGLE_OIDC_ISSUER/);

    const prodConfig = /** @type {any} */ (parseEnv(makeCoreEnv(prodBase)));
    expect(prodConfig.GOOGLE_OIDC_ISSUER).toBe("https://accounts.google.com");
  });

  it("validates RATE_LIMIT_OAUTH_START_IP_MAX and RATE_LIMIT_OAUTH_CALLBACK_IP_MAX including production ceiling", () => {
    const overridden = /** @type {any} */ (
      parseEnv(
        makeCoreEnv({
          RATE_LIMIT_OAUTH_START_IP_MAX: "50",
          RATE_LIMIT_OAUTH_CALLBACK_IP_MAX: "60",
        }),
      )
    );
    expect(overridden.RATE_LIMIT_OAUTH_START_IP_MAX).toBe(50);
    expect(overridden.RATE_LIMIT_OAUTH_CALLBACK_IP_MAX).toBe(60);

    expect(() =>
      parseEnv(makeCoreEnv({ RATE_LIMIT_OAUTH_START_IP_MAX: "0" })),
    ).toThrow(/RATE_LIMIT_OAUTH_START_IP_MAX/);
    expect(() =>
      parseEnv(makeCoreEnv({ RATE_LIMIT_OAUTH_CALLBACK_IP_MAX: "-1" })),
    ).toThrow(/RATE_LIMIT_OAUTH_CALLBACK_IP_MAX/);

    const prodBase = {
      NODE_ENV: "production",
      COOKIE_SECURE: "true",
      DEMO_SEED_ENABLED: "false",
    };
    expect(() =>
      parseEnv(
        makeCoreEnv({ ...prodBase, RATE_LIMIT_OAUTH_START_IP_MAX: "21" }),
      ),
    ).toThrow(/RATE_LIMIT_OAUTH_START_IP_MAX/);
    expect(() =>
      parseEnv(
        makeCoreEnv({ ...prodBase, RATE_LIMIT_OAUTH_CALLBACK_IP_MAX: "31" }),
      ),
    ).toThrow(/RATE_LIMIT_OAUTH_CALLBACK_IP_MAX/);
  });

  it("redacts OAuth artifacts in LOGGER_REDACT_PATHS and structured pino output", () => {
    const requiredPaths = [
      "code",
      "state",
      "nonce",
      "codeVerifier",
      "idToken",
      "authorizationUrl",
      "googleClientSecret",
      "browserBinding",
    ];
    for (const path of requiredPaths) {
      expect(LOGGER_REDACT_PATHS).toContain(path);
      expect(LOGGER_REDACT_PATHS).toContain(`*.${path}`);
    }

    const chunks = [];
    const stream = new PassThrough();
    stream.on("data", (chunk) => chunks.push(chunk.toString("utf8")));

    const logger = createLogger({ level: "info", destination: stream });
    logger.info(
      {
        code: "raw-oauth-code-top",
        state: "raw-oauth-state-top",
        nonce: "raw-oauth-nonce-top",
        codeVerifier: "raw-pkce-verifier-top",
        idToken: "raw-id-token-top",
        authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=secret1",
        googleClientSecret: "GOCSPX-top-secret",
        browserBinding: "raw-binding-top",
        payload: {
          code: "raw-oauth-code-nested",
          state: "raw-oauth-state-nested",
          nonce: "raw-oauth-nonce-nested",
          codeVerifier: "raw-pkce-verifier-nested",
          idToken: "raw-id-token-nested",
          authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=secret2",
          googleClientSecret: "GOCSPX-nested-secret",
          browserBinding: "raw-binding-nested",
        },
      },
      "oauth redaction audit",
    );

    const output = chunks.join("");
    expect(output).toContain("[Redacted]");
    for (const secret of [
      "raw-oauth-code-top",
      "raw-oauth-state-top",
      "raw-oauth-nonce-top",
      "raw-pkce-verifier-top",
      "raw-id-token-top",
      "state=secret1",
      "GOCSPX-top-secret",
      "raw-binding-top",
      "raw-oauth-code-nested",
      "raw-oauth-state-nested",
      "raw-oauth-nonce-nested",
      "raw-pkce-verifier-nested",
      "raw-id-token-nested",
      "state=secret2",
      "GOCSPX-nested-secret",
      "raw-binding-nested",
    ]) {
      expect(output).not.toContain(secret);
    }
  });
});
