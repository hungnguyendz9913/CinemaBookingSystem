import { createHash, createPublicKey, generateKeyPairSync } from "node:crypto";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";

const { publicKey } = generateKeyPairSync("ed25519");
const VALID_ED25519_PUBLIC_KEY = publicKey
  .export({ type: "spki", format: "der" })
  .toString("base64");
const VALID_API_KEY_HASH = createHash("sha256")
  .update("test-s2s-api-key")
  .digest("hex");

const KNOWN_DEV_DEFAULTS = Object.freeze({
  NOTIFICATION_PAYLOAD_ENCRYPTION_KEY:
    "k1:2122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f40",
  CORE_S2S_ED25519_PUBLIC_KEY:
    "MCowBQYDK2VwAyEALBgF0ERJvjbTImAz9z4GlfraOGwX+Euf1OgvFij/55k=",
  CORE_S2S_API_KEY_HASH:
    "77c3090eb18e4d4d8ef905ca26f82c25f504c767c82a07d28e23a7f18a862993",
});

const KNOWN_DEV_PUBLIC_PEM = createPublicKey({
  key: Buffer.from(KNOWN_DEV_DEFAULTS.CORE_S2S_ED25519_PUBLIC_KEY, "base64"),
  format: "der",
  type: "spki",
})
  .export({ type: "spki", format: "pem" })
  .toString();

function makeValidNotificationEnv(overrides = {}) {
  return {
    NODE_ENV: "test",
    PORT: "4002",
    NOTIFICATION_DATABASE_URL:
      "postgresql://notification_role:secret@postgres:5432/notification_db",
    APP_ORIGIN: "http://localhost:3000",
    LOG_LEVEL: "info",
    JSON_BODY_LIMIT: "100kb",
    NOTIFICATION_PAYLOAD_ENCRYPTION_KEY: `k1:${"21".repeat(32)}`,
    CORE_S2S_ED25519_PUBLIC_KEY: VALID_ED25519_PUBLIC_KEY,
    CORE_S2S_API_KEY_HASH: VALID_API_KEY_HASH,
    SMTP_HOST: "mailpit",
    SMTP_PORT: "1025",
    SMTP_SECURE: "false",
    SMTP_REQUIRE_TLS: "false",
    SMTP_USER: "",
    SMTP_PASS: "",
    EMAIL_FROM: "no-reply@cinema.local",
    ...overrides,
  };
}

describe("Notification perimeter config validation & pino redaction", () => {
  it("parses valid Notification environment configuration", () => {
    const config = parseEnv(makeValidNotificationEnv());
    expect(config.PORT).toBe(4002);
    expect(config.SMTP_HOST).toBe("mailpit");
    expect(config.SMTP_PORT).toBe(1025);
    expect(config.SMTP_SECURE).toBe(false);
    expect(config.EMAIL_FROM).toBe("no-reply@cinema.local");
  });

  it("fails fast on missing required env vars without leaking secret values", () => {
    const env = makeValidNotificationEnv({
      CORE_S2S_API_KEY_HASH: "",
      SMTP_PASS: "super-secret-smtp-pass-999",
    });
    let thrown;
    try {
      parseEnv(env);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown.message).toContain("CORE_S2S_API_KEY_HASH");
    expect(thrown.message).not.toContain("super-secret-smtp-pass-999");
  });

  it("rejects malformed NOTIFICATION_PAYLOAD_ENCRYPTION_KEY", () => {
    expect(() =>
      parseEnv(
        makeValidNotificationEnv({
          NOTIFICATION_PAYLOAD_ENCRYPTION_KEY: "too-short",
        }),
      ),
    ).toThrow(/NOTIFICATION_PAYLOAD_ENCRYPTION_KEY/);
  });

  it("rejects non-SHA256 CORE_S2S_API_KEY_HASH", () => {
    expect(() =>
      parseEnv(
        makeValidNotificationEnv({ CORE_S2S_API_KEY_HASH: "not-a-sha256-hex" }),
      ),
    ).toThrow(/CORE_S2S_API_KEY_HASH/);
  });

  it("rejects invalid CORE_S2S_ED25519_PUBLIC_KEY", () => {
    expect(() =>
      parseEnv(
        makeValidNotificationEnv({
          CORE_S2S_ED25519_PUBLIC_KEY: "not-a-valid-ed25519-key",
        }),
      ),
    ).toThrow(/CORE_S2S_ED25519_PUBLIC_KEY/);
  });

  it("rejects invalid EMAIL_FROM address", () => {
    expect(() =>
      parseEnv(makeValidNotificationEnv({ EMAIL_FROM: "invalid-email" })),
    ).toThrow(/EMAIL_FROM/);
  });

  it("rejects invalid SMTP_PORT outside 1..65535", () => {
    expect(() =>
      parseEnv(makeValidNotificationEnv({ SMTP_PORT: "70000" })),
    ).toThrow(/SMTP_PORT/);
  });

  it("rejects known development default credentials in production without leaking secret values", () => {
    /** @type {Array<[string, string]>} */
    const cases = [
      [
        "NOTIFICATION_PAYLOAD_ENCRYPTION_KEY",
        KNOWN_DEV_DEFAULTS.NOTIFICATION_PAYLOAD_ENCRYPTION_KEY,
      ],
      [
        "NOTIFICATION_PAYLOAD_ENCRYPTION_KEY",
        "k9:2122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f40",
      ],
      [
        "CORE_S2S_ED25519_PUBLIC_KEY",
        KNOWN_DEV_DEFAULTS.CORE_S2S_ED25519_PUBLIC_KEY,
      ],
      ["CORE_S2S_ED25519_PUBLIC_KEY", KNOWN_DEV_PUBLIC_PEM],
      ["CORE_S2S_API_KEY_HASH", KNOWN_DEV_DEFAULTS.CORE_S2S_API_KEY_HASH],
      [
        "CORE_S2S_API_KEY_HASH",
        KNOWN_DEV_DEFAULTS.CORE_S2S_API_KEY_HASH.toUpperCase(),
      ],
    ];

    for (const [key, value] of cases) {
      let thrown;
      try {
        parseEnv(
          makeValidNotificationEnv({ NODE_ENV: "production", [key]: value }),
        );
      } catch (err) {
        thrown = err;
      }
      expect(
        thrown,
        `expected ${key} dev default to fail in production`,
      ).toBeInstanceOf(Error);
      expect(thrown.message).toContain(key);
      expect(thrown.message).not.toContain(value);
    }
  });

  it("rejects missing credentials in production and still accepts dev defaults in development", () => {
    for (const key of Object.keys(KNOWN_DEV_DEFAULTS)) {
      expect(() =>
        parseEnv(
          makeValidNotificationEnv({ NODE_ENV: "production", [key]: undefined }),
        ),
      ).toThrow(new RegExp(key));
    }

    const devConfig = parseEnv(
      makeValidNotificationEnv({
        NODE_ENV: "development",
        ...KNOWN_DEV_DEFAULTS,
      }),
    );
    expect(devConfig.NODE_ENV).toBe("development");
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
            authorization: "Bearer s2s-ed25519-jwt",
            "x-api-key": "s2s-raw-api-key",
          },
        },
        job: {
          verificationUrl: "http://localhost:3000/verify-email#rawProofToken",
          recipientEmail: "customer@example.com",
          email: "customer@example.com",
          token: "rawProofToken",
          password: "SmtpPassword!",
        },
      },
      "notification log redaction check",
    );

    const output = chunks.join("");
    expect(output).not.toContain("s2s-ed25519-jwt");
    expect(output).not.toContain("s2s-raw-api-key");
    expect(output).not.toContain("rawProofToken");
    expect(output).not.toContain("customer@example.com");
    expect(output).not.toContain("SmtpPassword!");
    expect(output).toContain("[Redacted]");
  });
});
