import { createPrivateKey } from "node:crypto";
import { z } from "zod";

const ENCRYPTION_KEY_PATTERN = /^(?:[A-Za-z0-9_-]+:)?[0-9a-fA-F]{64}$/;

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
 * Validate Ed25519 private key in PEM or base64-encoded PKCS#8 DER format.
 * @param {string} raw
 * @returns {boolean}
 */
export function isValidEd25519PrivateKey(raw) {
  try {
    const trimmed = raw.trim();
    const key = trimmed.includes("BEGIN PRIVATE KEY")
      ? createPrivateKey(trimmed.replace(/\\n/g, "\n"))
      : createPrivateKey({
          key: Buffer.from(trimmed, "base64"),
          format: "der",
          type: "pkcs8",
        });
    return key.asymmetricKeyType === "ed25519";
  } catch {
    return false;
  }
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
    S2S_ED25519_KEY_ID: z.string().min(1).default("core-s2s-v1"),
    S2S_ED25519_PRIVATE_KEY: z
      .string()
      .min(1)
      .refine(isValidEd25519PrivateKey, {
        message: "Must be a valid Ed25519 private key",
      }),
    NOTIFICATION_SERVICE_URL: z.url(),
    NOTIFICATION_S2S_API_KEY: z.string().min(16),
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
  })
  .superRefine((data, ctx) => {
    const distinctSecrets = [
      data.JWT_ACCESS_SECRET,
      data.REFRESH_TOKEN_PEPPER,
      data.RATE_LIMIT_HMAC_KEY,
      data.OUTBOX_ENCRYPTION_KEY,
    ];
    if (new Set(distinctSecrets).size !== distinctSecrets.length) {
      ctx.addIssue({
        code: "custom",
        path: ["JWT_ACCESS_SECRET"],
        message: "Cryptographic secrets must be distinct per SEC-09",
      });
    }

    if (data.NODE_ENV === "production") {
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
  return Object.freeze(parsed.data);
}
