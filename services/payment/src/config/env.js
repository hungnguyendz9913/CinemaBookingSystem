import { z } from "zod";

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
