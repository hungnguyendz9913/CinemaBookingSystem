import { createPublicKey } from "node:crypto";
import { z } from "zod";

const ENCRYPTION_KEY_PATTERN = /^(?:[A-Za-z0-9_-]+:)?[0-9a-fA-F]{64}$/;
const SHA256_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;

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
 * Validate Ed25519 public key in PEM or base64-encoded SPKI DER format.
 * @param {string} raw
 * @returns {boolean}
 */
export function isValidEd25519PublicKey(raw) {
  try {
    const trimmed = raw.trim();
    const key = trimmed.includes("BEGIN PUBLIC KEY")
      ? createPublicKey(trimmed.replace(/\\n/g, "\n"))
      : createPublicKey({
          key: Buffer.from(trimmed, "base64"),
          format: "der",
          type: "spki",
        });
    return key.asymmetricKeyType === "ed25519";
  } catch {
    return false;
  }
}

const notificationEnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4002),
  NOTIFICATION_DATABASE_URL: z
    .string()
    .min(1)
    .refine(
      (v) => v.startsWith("postgres://") || v.startsWith("postgresql://"),
      { message: "Must be a valid PostgreSQL URL" },
    ),
  APP_ORIGIN: z.url().transform((v) => new URL(v).origin),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  JSON_BODY_LIMIT: z.string().min(1).default("100kb"),
  NOTIFICATION_PAYLOAD_ENCRYPTION_KEY: z.string().regex(ENCRYPTION_KEY_PATTERN),
  CORE_S2S_ED25519_PUBLIC_KEY: z
    .string()
    .min(1)
    .refine(isValidEd25519PublicKey, {
      message: "Must be a valid Ed25519 public key",
    }),
  CORE_S2S_API_KEY_HASH: z.string().regex(SHA256_HEX_PATTERN),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535),
  SMTP_SECURE: booleanEnvSchema(false),
  SMTP_REQUIRE_TLS: booleanEnvSchema(false),
  SMTP_USER: z.string().default(""),
  SMTP_PASS: z.string().default(""),
  EMAIL_FROM: z.string().trim().email(),
});

/**
 * Validate Notification environment variables fail-fast without exposing secret values (OPS-01, SEC-09).
 * @param {Record<string, string | undefined>} [rawEnv]
 */
export function parseEnv(rawEnv = process.env) {
  const parsed = notificationEnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const summary = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(
      `Invalid Notification environment configuration: ${summary}`,
    );
  }
  return Object.freeze(parsed.data);
}
