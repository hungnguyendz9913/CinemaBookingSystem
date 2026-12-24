import pino from "pino";

export const LOGGER_REDACT_PATHS = Object.freeze([
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers.referer",
  "req.headers['x-api-key']",
  "res.headers['set-cookie']",
  "*.password",
  "*.password_hash",
  "*.passwordHash",
  "*.token",
  "*.refreshToken",
  "*.accessToken",
  "*.token_hash",
  "*.tokenHash",
  "*.verificationUrl",
  "*.activationUrl",
  "*.recipientEmail",
  "*.email",
  "*.hmac",
  "*.secret",
  "*.client_secret",
  "*.apiKey",
  "password",
  "password_hash",
  "passwordHash",
  "token",
  "refreshToken",
  "accessToken",
  "token_hash",
  "tokenHash",
  "verificationUrl",
  "activationUrl",
  "recipientEmail",
  "email",
  "authorization",
  "cookie",
  "x-api-key",
  "secret",
]);

/**
 * Create a structured pino logger with SEC-09 / OPS-02 secret redaction.
 * @param {{ level?: string, destination?: import("pino").DestinationStream }} [options]
 */
export function createLogger({ level = "info", destination } = {}) {
  /** @type {import("pino").LoggerOptions} */
  const pinoOptions = {
    level,
    base: { service: "core" },
    redact: {
      paths: [...LOGGER_REDACT_PATHS],
      censor: "[Redacted]",
    },
  };
  return destination ? pino(pinoOptions, destination) : pino(pinoOptions);
}
