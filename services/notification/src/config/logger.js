import { serializeErrorForLog } from "@cinema-booking-system/shared/error-log";
import pino from "pino";

export const LOGGER_REDACT_PATHS = Object.freeze([
  "req.headers.authorization",
  "req.headers.cookie",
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
  "*.proof",
  "*.newEmail",
  "*.currentPassword",
  "*.confirmationUrl",
  "*.resetUrl",
  "*.invitationUrl",
  "*.recipientEmail",
  "*.email",
  "*.qrPayload",
  "*.qr_token",
  "*.qrToken",
  "*.bookingCode",
  "*.booking_code",
  "*.otp",
  "*.tickets",
  "data.tickets",
  "*.hmac",
  "*.secret",
  "*.client_secret",
  "*.apiKey",
  "password",
  "token",
  "verificationUrl",
  "activationUrl",
  "proof",
  "newEmail",
  "currentPassword",
  "confirmationUrl",
  "resetUrl",
  "invitationUrl",
  "recipientEmail",
  "email",
  "qrPayload",
  "qr_token",
  "qrToken",
  "bookingCode",
  "booking_code",
  "otp",
  "tickets",
  "authorization",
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
    base: { service: "notification" },
    serializers: { err: serializeErrorForLog },
    redact: {
      paths: [...LOGGER_REDACT_PATHS],
      censor: "[Redacted]",
    },
  };
  return destination ? pino(pinoOptions, destination) : pino(pinoOptions);
}
