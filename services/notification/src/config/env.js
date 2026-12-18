import { createPublicKey } from "node:crypto";
import { z } from "zod";

const ENCRYPTION_KEY_PATTERN = /^(?:[A-Za-z0-9_-]+:)?[0-9a-fA-F]{64}$/;
const SHA256_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;

const NOTIFICATION_DEV_DEFAULT_CREDENTIALS = Object.freeze({
  NOTIFICATION_PAYLOAD_ENCRYPTION_KEY_HEX:
    "2122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f40",
  CORE_S2S_ED25519_PUBLIC_KEY_DER_B64:
    "MCowBQYDK2VwAyEALBgF0ERJvjbTImAz9z4GlfraOGwX+Euf1OgvFij/55k=",
  CORE_S2S_API_KEY_HASH:
    "77c3090eb18e4d4d8ef905ca26f82c25f504c767c82a07d28e23a7f18a862993",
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
 * Normalize an Ed25519 public key (PEM or base64 SPKI DER) to canonical base64 SPKI DER.
 * @param {string} raw
 * @returns {string | null}
 */
function normalizeEd25519PublicKeyDerBase64(raw) {
  try {
    const trimmed = raw.trim();
    const key = trimmed.includes("BEGIN PUBLIC KEY")
      ? createPublicKey(trimmed.replace(/\\n/g, "\n"))
      : createPublicKey({
          key: Buffer.from(trimmed, "base64"),
          format: "der",
          type: "spki",
        });
    if (key.asymmetricKeyType !== "ed25519") return null;
    return key.export({ type: "spki", format: "der" }).toString("base64");
  } catch {
    return null;
  }
}

/**
 * Validate Ed25519 public key in PEM or base64-encoded SPKI DER format.
 * @param {string} raw
 * @returns {boolean}
 */
export function isValidEd25519PublicKey(raw) {
  return normalizeEd25519PublicKeyDerBase64(raw) !== null;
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
})
  .superRefine((data, ctx) => {
    if (data.NODE_ENV !== "production") return;

    const prodCredentialChecks = [
      [
        "NOTIFICATION_PAYLOAD_ENCRYPTION_KEY",
        extractHexKeyMaterial(data.NOTIFICATION_PAYLOAD_ENCRYPTION_KEY) ===
          NOTIFICATION_DEV_DEFAULT_CREDENTIALS.NOTIFICATION_PAYLOAD_ENCRYPTION_KEY_HEX,
      ],
      [
        "CORE_S2S_ED25519_PUBLIC_KEY",
        normalizeEd25519PublicKeyDerBase64(data.CORE_S2S_ED25519_PUBLIC_KEY) ===
          NOTIFICATION_DEV_DEFAULT_CREDENTIALS.CORE_S2S_ED25519_PUBLIC_KEY_DER_B64,
      ],
      [
        "CORE_S2S_API_KEY_HASH",
        data.CORE_S2S_API_KEY_HASH.toLowerCase() ===
          NOTIFICATION_DEV_DEFAULT_CREDENTIALS.CORE_S2S_API_KEY_HASH,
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
