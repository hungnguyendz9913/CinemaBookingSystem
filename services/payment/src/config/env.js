import { z } from "zod";

const paymentEnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4001),
  PAYMENT_DATABASE_URL: z.url({ protocol: /^postgres(?:ql)?$/ }),
  CORE_S2S_ED25519_PUBLIC_KEY: z.string().trim().min(1),
  CORE_PAYMENT_API_KEY_HASH: z.string().regex(/^[0-9a-fA-F]{64}$/),
  JSON_BODY_LIMIT: z
    .string()
    .regex(/^\d+(?:b|kb|mb)$/)
    .default("100kb"),
  LOG_LEVEL: z
    .enum(["trace", "debug", "info", "warn", "error", "fatal", "silent"])
    .default("info"),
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
