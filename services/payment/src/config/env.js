import { createPrivateKey, createPublicKey } from "node:crypto";
import { z } from "zod";

const DEV_TEXT_PATTERN = /local-dev-|do-not-use-in-prod/i;
const DEV_CORE_PUBLIC_KEY = "MCowBQYDK2VwAyEALBgF0ERJvjbTImAz9z4GlfraOGwX+Euf1OgvFij/55k=";
const DEV_API_KEY_HASH = "952a843b53413969d9e0b5fa4794779035953df41ab6e352db7c3c282109d4c2";

/**
 * Derive the base64 SPKI public key from PEM or base64 DER key material, so one
 * comparison covers every encoding of the development key pair.
 * @param {string} raw @param {"public" | "private"} kind
 */
function publicKeyOf(raw, kind) {
  try {
    const pem = raw.includes("-----BEGIN");
    const input = pem ? raw.replaceAll("\\n", "\n") : Buffer.from(raw, "base64");
    const key = kind === "private"
      ? createPublicKey(pem ? createPrivateKey(input) : createPrivateKey({ key: input, format: "der", type: "pkcs8" }))
      : pem ? createPublicKey(input) : createPublicKey({ key: input, format: "der", type: "spki" });
    return key.export({ type: "spki", format: "der" }).toString("base64");
  } catch {
    return null;
  }
}

const paymentEnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4001),
  PAYMENT_DATABASE_URL: z.url({ protocol: /^postgres(?:ql)?$/ }),
  CORE_S2S_ED25519_PUBLIC_KEY: z.string().trim().min(1),
  CORE_PAYMENT_API_KEY_HASH: z.string().regex(/^[0-9a-fA-F]{64}$/),
  CORE_WEBHOOK_URL: z.preprocess((value) => value || undefined, z.url({ protocol: /^https?$/ }).optional()),
  CORE_PAYMENT_EVENTS_API_KEY: z.preprocess((value) => value || undefined, z.string().min(16).optional()),
  CORE_WEBHOOK_HMAC_SECRET: z.preprocess((value) => value || undefined, z.string().min(16).optional()),
  PAYMENT_EVENTS_SIGNING_KEY: z.preprocess((value) => value || undefined, z.string().min(1).optional()),
  JSON_BODY_LIMIT: z
    .string()
    .regex(/^\d+(?:b|kb|mb)$/)
    .default("100kb"),
  LOG_LEVEL: z
    .enum(["trace", "debug", "info", "warn", "error", "fatal", "silent"])
    .default("info"),
}).superRefine((config, ctx) => {
  const credentials = [config.CORE_PAYMENT_EVENTS_API_KEY, config.CORE_WEBHOOK_HMAC_SECRET, config.PAYMENT_EVENTS_SIGNING_KEY];
  if (credentials.some(Boolean) && (!config.CORE_WEBHOOK_URL || !credentials.every(Boolean))) {
    ctx.addIssue({ code: "custom", path: ["CORE_WEBHOOK_URL"], message: "Configure all result relay credentials together" });
  }
  if (config.CORE_WEBHOOK_URL && URL.canParse(config.CORE_WEBHOOK_URL)) {
    const url = new URL(config.CORE_WEBHOOK_URL);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/") {
      ctx.addIssue({ code: "custom", path: ["CORE_WEBHOOK_URL"], message: "Expected a Core service origin" });
    }
  }
  if (config.NODE_ENV !== "production") return;
  // Without the relay, Core learns results only by polling, so production requires it.
  for (const name of /** @type {const} */ (["CORE_WEBHOOK_URL", "CORE_PAYMENT_EVENTS_API_KEY", "CORE_WEBHOOK_HMAC_SECRET", "PAYMENT_EVENTS_SIGNING_KEY"])) {
    if (!config[name]) ctx.addIssue({ code: "custom", path: [name], message: "Required in production" });
  }
  const developmentCredentials = {
    CORE_S2S_ED25519_PUBLIC_KEY: publicKeyOf(config.CORE_S2S_ED25519_PUBLIC_KEY, "public") === DEV_CORE_PUBLIC_KEY,
    CORE_PAYMENT_API_KEY_HASH: config.CORE_PAYMENT_API_KEY_HASH.toLowerCase() === DEV_API_KEY_HASH,
    CORE_PAYMENT_EVENTS_API_KEY: DEV_TEXT_PATTERN.test(config.CORE_PAYMENT_EVENTS_API_KEY ?? ""),
    CORE_WEBHOOK_HMAC_SECRET: DEV_TEXT_PATTERN.test(config.CORE_WEBHOOK_HMAC_SECRET ?? ""),
    PAYMENT_EVENTS_SIGNING_KEY: publicKeyOf(config.PAYMENT_EVENTS_SIGNING_KEY ?? "", "private") === DEV_CORE_PUBLIC_KEY,
  };
  for (const [name, isDevelopment] of Object.entries(developmentCredentials)) {
    if (isDevelopment) ctx.addIssue({ code: "custom", path: [name], message: "Must not use a development credential in production" });
  }
});

/** @param {Record<string, string | undefined>} raw */
export function parseEnv(raw = process.env) {
  const parsed = paymentEnvSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      "Invalid Payment configuration: " +
        parsed.error.issues.map((issue) => issue.path.join(".")).join(", "),
    );
  }
  return parsed.data;
}
