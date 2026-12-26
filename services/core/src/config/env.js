import { createPrivateKey } from "node:crypto";
import { z } from "zod";

const ENCRYPTION_KEY_PATTERN = /^(?:[A-Za-z0-9_-]+:)?[0-9a-fA-F]{64}$/;

const DEV_DEFAULT_TEXT_PATTERNS = Object.freeze([
  "local-dev-",
  "do-not-use-in-prod",
]);

const CORE_DEV_DEFAULT_CREDENTIALS = Object.freeze({
  JWT_ACCESS_SECRET: "local-dev-jwt-access-secret-do-not-use-in-prod-01",
  REFRESH_TOKEN_PEPPER: "local-dev-refresh-token-pepper-do-not-use-in-prod-02",
  RATE_LIMIT_HMAC_KEY: "local-dev-rate-limit-hmac-key-do-not-use-in-prod-03",
  OUTBOX_ENCRYPTION_KEY_HEX:
    "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20",
  OAUTH_FLOW_ENCRYPTION_KEY_HEX:
    "201f1e1d1c1b1a191817161514131211100f0e0d0c0b0a090807060504030201",
  S2S_ED25519_PRIVATE_KEY_DER_B64:
    "MC4CAQAwBQYDK2VwBCIEIOs7CkREfcTGfQsGyPWjq14nyS3kBJbTL/thakjIPmuW",
  NOTIFICATION_S2S_API_KEY: "local-dev-notification-s2s-api-key-04",
  CLOUDINARY_CLOUD_NAME: "local-dev-cinema",
});

/**
 * Extract normalized lowercase 64-hex key material from an optional `<keyId>:<hex>` string.
 * @param {string} raw
 * @returns {string}
 */
function extractHexKeyMaterial(raw) {
  const separatorIndex = raw.lastIndexOf(":");
  return (separatorIndex >= 0 ? raw.slice(separatorIndex + 1) : raw).toLowerCase();
}

/**
 * Check whether a text secret matches a known development default or placeholder marker.
 * @param {string} value
 * @param {string} knownDefault
 * @returns {boolean}
 */
function isKnownDevTextSecret(value, knownDefault) {
  if (value === knownDefault) return true;
  const lowered = value.toLowerCase();
  return DEV_DEFAULT_TEXT_PATTERNS.some((pattern) => lowered.includes(pattern));
}

const RATE_LIMIT_DEFAULTS = Object.freeze({
  RATE_LIMIT_GLOBAL_MAX: 120,
  RATE_LIMIT_LOGIN_IP_MAX: 20,
  RATE_LIMIT_LOGIN_ACCOUNT_MAX: 5,
  RATE_LIMIT_REGISTER_IP_MAX: 10,
  RATE_LIMIT_RESEND_IP_MAX: 20,
  RATE_LIMIT_EMAIL_COOLDOWN_SECONDS: 60,
  RATE_LIMIT_EMAIL_HOURLY_MAX: 5,
  RATE_LIMIT_VERIFY_IP_MAX: 10,
  RATE_LIMIT_REFRESH_IP_MAX: 60,
  RATE_LIMIT_LOGOUT_IP_MAX: 60,
  RATE_LIMIT_SUGGESTIONS_MAX: 30,
  RATE_LIMIT_BOOKING_LOOKUP_IP_MAX: 30,
  RATE_LIMIT_BOOKING_OTP_SEND_IP_MAX: 20,
  RATE_LIMIT_BOOKING_OTP_VERIFY_IP_MAX: 10,
  RATE_LIMIT_CHECKIN_IP_MAX: 60,
  RATE_LIMIT_CHECKIN_USER_MAX: 40,
  RATE_LIMIT_OAUTH_START_IP_MAX: 20,
  RATE_LIMIT_OAUTH_CALLBACK_IP_MAX: 30,
  RATE_LIMIT_POSTER_UPLOAD_USER_MAX: 30,
});

/**
 * Parse strict boolean env values ("true"/"false").
 * @param {boolean} defaultValue
 */
function booleanEnvSchema(defaultValue) {
  return z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((value, ctx) => {
      if (value === undefined || value === "") return defaultValue;
      if (typeof value === "boolean") return value;
      const normalized = value.trim().toLowerCase();
      if (normalized === "true") return true;
      if (normalized === "false") return false;
      ctx.addIssue({ code: "custom", message: "Must be 'true' or 'false'" });
      return z.NEVER;
    });
}

/**
 * Normalize an Ed25519 private key (PEM or base64 PKCS#8 DER) to canonical base64 PKCS#8 DER.
 * @param {string} raw
 * @returns {string | null}
 */
function normalizeEd25519PrivateKeyDerBase64(raw) {
  try {
    const trimmed = raw.trim();
    const key = trimmed.includes("BEGIN PRIVATE KEY")
      ? createPrivateKey(trimmed.replace(/\\n/g, "\n"))
      : createPrivateKey({
          key: Buffer.from(trimmed, "base64"),
          format: "der",
          type: "pkcs8",
        });
    if (key.asymmetricKeyType !== "ed25519") return null;
    return key.export({ type: "pkcs8", format: "der" }).toString("base64");
  } catch {
    return null;
  }
}

/**
 * Validate Ed25519 private key in PEM or base64-encoded PKCS#8 DER format.
 * @param {string} raw
 * @returns {boolean}
 */
export function isValidEd25519PrivateKey(raw) {
  return normalizeEd25519PrivateKeyDerBase64(raw) !== null;
}

/**
 * Parse and validate comma-separated credentialed CORS origins (wildcard forbidden).
 * @param {string} raw
 * @returns {string[] | null}
 */
function parseAllowedOrigins(raw) {
  const parts = raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const normalized = [];
  for (const part of parts) {
    if (part === "*" || part.includes("*")) return null;
    try {
      const parsed = new URL(part);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return null;
      }
      normalized.push(parsed.origin);
    } catch {
      return null;
    }
  }
  return [...new Set(normalized)];
}

const secret32BytesSchema = z
  .string()
  .refine((val) => Buffer.byteLength(val, "utf8") >= 32, {
    message: "Must be at least 32 UTF-8 bytes",
  });

const positiveIntWithDefault = (def) =>
  z
    .union([z.number(), z.string()])
    .optional()
    .transform((val, ctx) => {
      if (val === undefined || val === "") return def;
      const num = Number(val);
      if (!Number.isInteger(num) || num <= 0) {
        ctx.addIssue({ code: "custom", message: "Must be a positive integer" });
        return z.NEVER;
      }
      return num;
    });

const coreEnvSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    CORE_DATABASE_URL: z
      .string()
      .min(1)
      .refine(
        (v) => v.startsWith("postgres://") || v.startsWith("postgresql://"),
        { message: "Must be a valid PostgreSQL URL" },
      ),
    APP_ORIGIN: z.url().transform((v) => new URL(v).origin),
    CORS_ALLOWED_ORIGINS: z
      .string()
      .min(1)
      .transform((val, ctx) => {
        const origins = parseAllowedOrigins(val);
        if (!origins) {
          ctx.addIssue({
            code: "custom",
            message: "Must be non-wildcard comma-separated http(s) origins",
          });
          return z.NEVER;
        }
        return origins;
      }),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(1),
    COOKIE_SECURE: booleanEnvSchema(false),
    DEMO_SEED_ENABLED: booleanEnvSchema(false),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    HOLD_ACTIVE_PRINCIPAL_MAX: positiveIntWithDefault(3),
    HOLD_ACTIVE_IP_MAX: positiveIntWithDefault(12),
    HOLD_REQUEST_PRINCIPAL_MAX: positiveIntWithDefault(12),
    HOLD_REQUEST_IP_MAX: positiveIntWithDefault(30),
    PAYMENT_INITIATION_PRINCIPAL_MAX: positiveIntWithDefault(12),
    PAYMENT_POLL_PRINCIPAL_MAX: positiveIntWithDefault(45),
    SEAT_FEED_IP_MAX: positiveIntWithDefault(12),
    SEAT_FEED_MESSAGE_MAX: positiveIntWithDefault(24),
    JSON_BODY_LIMIT: z.string().min(1).default("100kb"),
    JWT_ISSUER: z.string().min(1).default("cinema-core"),
    JWT_AUDIENCE: z.string().min(1).default("cinema-web"),
    JWT_ACCESS_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(3600)
      .default(900),
    JWT_ACCESS_SECRET: secret32BytesSchema,
    REFRESH_TOKEN_PEPPER: secret32BytesSchema,
    RATE_LIMIT_HMAC_KEY: secret32BytesSchema,
    OUTBOX_ENCRYPTION_KEY: z.string().regex(ENCRYPTION_KEY_PATTERN),
    OAUTH_FLOW_ENCRYPTION_KEY: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.string().regex(ENCRYPTION_KEY_PATTERN).optional(),
    ),
    GOOGLE_CLIENT_ID: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.string().trim().min(1).max(256).optional(),
    ),
    GOOGLE_CLIENT_SECRET: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.string().trim().min(1).max(512).optional(),
    ),
    GOOGLE_CALLBACK_URL: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.url({ protocol: /^https?$/ }).optional(),
    ),
    GOOGLE_OIDC_ISSUER: z
      .preprocess(
        (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
        z.url({ protocol: /^https?$/ }).optional(),
      )
      .transform((value) =>
        value ? value.replace(/\/+$/, "") : "https://accounts.google.com",
      ),
    GOOGLE_OIDC_TIMEOUT_MS: positiveIntWithDefault(5000),
    S2S_ED25519_KEY_ID: z.string().min(1).default("core-s2s-v1"),
    S2S_ED25519_PRIVATE_KEY: z
      .string()
      .min(1)
      .refine(isValidEd25519PrivateKey, {
        message: "Must be a valid Ed25519 private key",
      }),
    NOTIFICATION_SERVICE_URL: z.url(),
    NOTIFICATION_S2S_API_KEY: z.string().min(16),
    PAYMENT_SERVICE_URL: z.union([z.literal(""), z.url({ protocol: /^https?$/ })]).optional(),
    PAYMENT_S2S_API_KEY: z.union([z.literal(""), z.string().min(16)]).optional(),
    PAYMENT_EVENTS_API_KEY_HASH: z.preprocess((value) => value || undefined, z.string().regex(/^[a-f0-9]{64}$/i).optional()),
    PAYMENT_EVENTS_PUBLIC_KEY: z.preprocess((value) => value || undefined, z.string().min(1).optional()),
    PAYMENT_WEBHOOK_HMAC_SECRET: z.preprocess((value) => value || undefined, z.string().min(16).optional()),
    CLOUDINARY_CLOUD_NAME: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{1,100}$/, {
        message:
          "Must be 1-100 alphanumeric, underscore, or hyphen characters",
      })
      .default(CORE_DEV_DEFAULT_CREDENTIALS.CLOUDINARY_CLOUD_NAME),
    CLOUDINARY_API_KEY: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.string().trim().min(1).max(128).optional(),
    ),
    CLOUDINARY_API_SECRET: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.string().trim().min(1).max(256).optional(),
    ),
    CLOUDINARY_POSTER_UPLOAD_PRESET: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{1,100}$/, {
        message:
          "Must be 1-100 alphanumeric, underscore, or hyphen characters",
      })
      .default("cinema_posters"),
    CLOUDINARY_POSTER_FOLDER: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/, {
        message:
          "Must be slash-separated alphanumeric, underscore, or hyphen segments",
      })
      .default("cinema/posters"),
    RATE_LIMIT_GLOBAL_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_GLOBAL_MAX,
    ),
    RATE_LIMIT_LOGIN_IP_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_LOGIN_IP_MAX,
    ),
    RATE_LIMIT_LOGIN_ACCOUNT_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_LOGIN_ACCOUNT_MAX,
    ),
    RATE_LIMIT_REGISTER_IP_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_REGISTER_IP_MAX,
    ),
    RATE_LIMIT_RESEND_IP_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_RESEND_IP_MAX,
    ),
    RATE_LIMIT_EMAIL_COOLDOWN_SECONDS: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_EMAIL_COOLDOWN_SECONDS,
    ),
    RATE_LIMIT_EMAIL_HOURLY_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_EMAIL_HOURLY_MAX,
    ),
    RATE_LIMIT_VERIFY_IP_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_VERIFY_IP_MAX,
    ),
    RATE_LIMIT_REFRESH_IP_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_REFRESH_IP_MAX,
    ),
    RATE_LIMIT_LOGOUT_IP_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_LOGOUT_IP_MAX,
    ),
    RATE_LIMIT_SUGGESTIONS_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_SUGGESTIONS_MAX,
    ),
    RATE_LIMIT_BOOKING_LOOKUP_IP_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_BOOKING_LOOKUP_IP_MAX,
    ),
    RATE_LIMIT_BOOKING_OTP_SEND_IP_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_BOOKING_OTP_SEND_IP_MAX,
    ),
    RATE_LIMIT_BOOKING_OTP_VERIFY_IP_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_BOOKING_OTP_VERIFY_IP_MAX,
    ),
    RATE_LIMIT_CHECKIN_IP_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_CHECKIN_IP_MAX,
    ),
    RATE_LIMIT_CHECKIN_USER_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_CHECKIN_USER_MAX,
    ),
    RATE_LIMIT_OAUTH_START_IP_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_OAUTH_START_IP_MAX,
    ),
    RATE_LIMIT_OAUTH_CALLBACK_IP_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_OAUTH_CALLBACK_IP_MAX,
    ),
    RATE_LIMIT_POSTER_UPLOAD_USER_MAX: positiveIntWithDefault(
      RATE_LIMIT_DEFAULTS.RATE_LIMIT_POSTER_UPLOAD_USER_MAX,
    ),
  })
  .superRefine((data, ctx) => {
    if (Boolean(data.CLOUDINARY_API_KEY) !== Boolean(data.CLOUDINARY_API_SECRET)) {
      ctx.addIssue({
        code: "custom",
        path: [
          data.CLOUDINARY_API_KEY
            ? "CLOUDINARY_API_SECRET"
            : "CLOUDINARY_API_KEY",
        ],
        message:
          "CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET must be configured together",
      });
    }
    const googleCredentials = [
      data.GOOGLE_CLIENT_ID,
      data.GOOGLE_CLIENT_SECRET,
      data.GOOGLE_CALLBACK_URL,
      data.OAUTH_FLOW_ENCRYPTION_KEY,
    ];
    if (googleCredentials.some(Boolean) && !googleCredentials.every(Boolean)) {
      ctx.addIssue({
        code: "custom",
        path: ["GOOGLE_CLIENT_ID"],
        message:
          "Configure GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_CALLBACK_URL, and OAUTH_FLOW_ENCRYPTION_KEY together",
      });
    }
    if (data.GOOGLE_CALLBACK_URL) {
      const parsedCallback = new URL(data.GOOGLE_CALLBACK_URL);
      const originAllowed =
        data.CORS_ALLOWED_ORIGINS.includes(parsedCallback.origin) ||
        parsedCallback.origin === data.APP_ORIGIN;
      if (
        !originAllowed ||
        parsedCallback.pathname !== "/auth/google/callback" ||
        parsedCallback.search !== "" ||
        parsedCallback.hash !== ""
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["GOOGLE_CALLBACK_URL"],
          message:
            "GOOGLE_CALLBACK_URL must use an allowlisted origin and exact /auth/google/callback pathname without query or fragment",
        });
      }
    }
    const eventCredentials = [data.PAYMENT_EVENTS_API_KEY_HASH, data.PAYMENT_EVENTS_PUBLIC_KEY, data.PAYMENT_WEBHOOK_HMAC_SECRET];
    if (eventCredentials.some(Boolean) && !eventCredentials.every(Boolean)) {
      ctx.addIssue({
        code: "custom",
        path: ["PAYMENT_EVENTS_API_KEY_HASH"],
        message: "Configure all Payment event credentials together",
      });
    }
    if (data.PAYMENT_S2S_API_KEY && (!data.PAYMENT_SERVICE_URL || data.PAYMENT_S2S_API_KEY === data.NOTIFICATION_S2S_API_KEY)) {
      ctx.addIssue({
        code: "custom",
        path: ["PAYMENT_S2S_API_KEY"],
        message: "Payment requires its own API key and service URL",
      });
    }
    const distinctSecrets = [
      data.JWT_ACCESS_SECRET,
      data.REFRESH_TOKEN_PEPPER,
      data.RATE_LIMIT_HMAC_KEY,
      data.OUTBOX_ENCRYPTION_KEY,
      ...(data.OAUTH_FLOW_ENCRYPTION_KEY ? [data.OAUTH_FLOW_ENCRYPTION_KEY] : []),
    ];
    if (new Set(distinctSecrets).size !== distinctSecrets.length) {
      ctx.addIssue({
        code: "custom",
        path: ["JWT_ACCESS_SECRET"],
        message: "Cryptographic secrets must be distinct per SEC-09",
      });
    }
    if (
      data.OAUTH_FLOW_ENCRYPTION_KEY &&
      extractHexKeyMaterial(data.OAUTH_FLOW_ENCRYPTION_KEY) ===
        extractHexKeyMaterial(data.OUTBOX_ENCRYPTION_KEY)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["OAUTH_FLOW_ENCRYPTION_KEY"],
        message:
          "OAUTH_FLOW_ENCRYPTION_KEY must use distinct key material from OUTBOX_ENCRYPTION_KEY per SEC-09",
      });
    }

    if (data.NODE_ENV === "production") {
      if (data.GOOGLE_OIDC_ISSUER !== "https://accounts.google.com") {
        ctx.addIssue({
          code: "custom",
          path: ["GOOGLE_OIDC_ISSUER"],
          message:
            "GOOGLE_OIDC_ISSUER must be https://accounts.google.com in production",
        });
      }
      if (!data.COOKIE_SECURE) {
        ctx.addIssue({
          code: "custom",
          path: ["COOKIE_SECURE"],
          message: "COOKIE_SECURE must be true in production",
        });
      }
      if (data.DEMO_SEED_ENABLED) {
        ctx.addIssue({
          code: "custom",
          path: ["DEMO_SEED_ENABLED"],
          message: "DEMO_SEED_ENABLED must be false in production",
        });
      }

      const prodCredentialChecks = [
        [
          "PAYMENT_S2S_API_KEY",
          Boolean(data.PAYMENT_S2S_API_KEY &&
            isKnownDevTextSecret(data.PAYMENT_S2S_API_KEY, "local-dev-payment-s2s-api-key")),
        ],
        [
          "JWT_ACCESS_SECRET",
          isKnownDevTextSecret(
            data.JWT_ACCESS_SECRET,
            CORE_DEV_DEFAULT_CREDENTIALS.JWT_ACCESS_SECRET,
          ),
        ],
        [
          "REFRESH_TOKEN_PEPPER",
          isKnownDevTextSecret(
            data.REFRESH_TOKEN_PEPPER,
            CORE_DEV_DEFAULT_CREDENTIALS.REFRESH_TOKEN_PEPPER,
          ),
        ],
        [
          "RATE_LIMIT_HMAC_KEY",
          isKnownDevTextSecret(
            data.RATE_LIMIT_HMAC_KEY,
            CORE_DEV_DEFAULT_CREDENTIALS.RATE_LIMIT_HMAC_KEY,
          ),
        ],
        [
          "OUTBOX_ENCRYPTION_KEY",
          extractHexKeyMaterial(data.OUTBOX_ENCRYPTION_KEY) ===
            CORE_DEV_DEFAULT_CREDENTIALS.OUTBOX_ENCRYPTION_KEY_HEX,
        ],
        [
          "OAUTH_FLOW_ENCRYPTION_KEY",
          Boolean(
            data.OAUTH_FLOW_ENCRYPTION_KEY &&
              (extractHexKeyMaterial(data.OAUTH_FLOW_ENCRYPTION_KEY) ===
                CORE_DEV_DEFAULT_CREDENTIALS.OAUTH_FLOW_ENCRYPTION_KEY_HEX ||
                extractHexKeyMaterial(data.OAUTH_FLOW_ENCRYPTION_KEY) ===
                  CORE_DEV_DEFAULT_CREDENTIALS.OUTBOX_ENCRYPTION_KEY_HEX),
          ),
        ],
        [
          "GOOGLE_CLIENT_SECRET",
          Boolean(
            data.GOOGLE_CLIENT_SECRET &&
              isKnownDevTextSecret(
                data.GOOGLE_CLIENT_SECRET,
                "local-dev-google-client-secret",
              ),
          ),
        ],
        [
          "S2S_ED25519_PRIVATE_KEY",
          normalizeEd25519PrivateKeyDerBase64(data.S2S_ED25519_PRIVATE_KEY) ===
            CORE_DEV_DEFAULT_CREDENTIALS.S2S_ED25519_PRIVATE_KEY_DER_B64,
        ],
        [
          "NOTIFICATION_S2S_API_KEY",
          isKnownDevTextSecret(
            data.NOTIFICATION_S2S_API_KEY,
            CORE_DEV_DEFAULT_CREDENTIALS.NOTIFICATION_S2S_API_KEY,
          ),
        ],
        [
          "CLOUDINARY_CLOUD_NAME",
          isKnownDevTextSecret(
            data.CLOUDINARY_CLOUD_NAME,
            CORE_DEV_DEFAULT_CREDENTIALS.CLOUDINARY_CLOUD_NAME,
          ),
        ],
        [
          "CLOUDINARY_API_KEY",
          Boolean(
            data.CLOUDINARY_API_KEY &&
              isKnownDevTextSecret(
                data.CLOUDINARY_API_KEY,
                "local-dev-cloudinary-api-key",
              ),
          ),
        ],
        [
          "CLOUDINARY_API_SECRET",
          Boolean(
            data.CLOUDINARY_API_SECRET &&
              isKnownDevTextSecret(
                data.CLOUDINARY_API_SECRET,
                "local-dev-cloudinary-api-secret",
              ),
          ),
        ],
      ];
      for (const [key, isDevDefault] of prodCredentialChecks) {
        if (isDevDefault) {
          ctx.addIssue({
            code: "custom",
            path: [/** @type {string} */ (key)],
            message:
              "Must not use a known development default credential in production",
          });
        }
      }
      for (const [key, maxAllowed] of Object.entries(RATE_LIMIT_DEFAULTS)) {
        if (key === "RATE_LIMIT_EMAIL_COOLDOWN_SECONDS") {
          if (data[key] < maxAllowed) {
            ctx.addIssue({
              code: "custom",
              path: [key],
              message: `${key} cannot be shorter than ${maxAllowed}s in production`,
            });
          }
        } else if (data[key] > maxAllowed) {
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: `${key} cannot exceed ${maxAllowed} in production`,
          });
        }
      }
    }
  });

/**
 * Validate Core environment variables fail-fast without exposing secret values (OPS-01, SEC-09).
 * @param {Record<string, string | undefined>} [rawEnv]
 */
export function parseEnv(rawEnv = process.env) {
  const parsed = coreEnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const summary = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid Core environment configuration: ${summary}`);
  }
  return Object.freeze({
    ...parsed.data,
    GOOGLE_OAUTH_ENABLED: Boolean(
      parsed.data.GOOGLE_CLIENT_ID &&
        parsed.data.GOOGLE_CLIENT_SECRET &&
        parsed.data.GOOGLE_CALLBACK_URL &&
        parsed.data.OAUTH_FLOW_ENCRYPTION_KEY,
    ),
  });
}
