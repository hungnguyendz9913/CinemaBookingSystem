import {
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import {
  ERROR_CODES,
  NOTIFICATION_TEMPLATE_TYPES,
} from "@cinema-booking-system/shared/contracts";
import { emailSchema } from "@cinema-booking-system/shared/schemas";
import { AppError } from "../errors/app-error.js";
import { notFoundError } from "../errors/auth-errors.js";
import {
  encryptOutboxSecret,
  hmacSha256Hex,
  parseEncryptionKey,
  sha256Hex,
} from "./payload-crypto.js";

const MINUTE_MS = 60_000;
const PROOF_MS = 10 * MINUTE_MS;
const SEND_WINDOW_MS = 60 * MINUTE_MS;
const MAX_SENDS = 5;
const MAX_FAILURES = 5;
const EVENT_TYPE = "booking_lookup_otp.requested";

/** @param {import('knex').Knex.Transaction} tx */
async function databaseNow(tx) {
  const {
    rows: [row],
  } = await tx.raw("select clock_timestamp() as now");
  return new Date(row.now);
}

/** @param {number} retryMs */
function limited(retryMs) {
  return new AppError({
    statusCode: 429,
    code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
    message: "Too many requests. Please try again later.",
    headers: { "Retry-After": String(Math.max(1, Math.ceil(retryMs / 1000))) },
  });
}

export function invalidBookingOtp() {
  return new AppError({
    statusCode: 422,
    code: ERROR_CODES.VALIDATION_ERROR,
    message: "Invalid or expired booking verification code",
  });
}

/** @param {import('knex').Knex} db @param {string} bookingId @param {string} token */
export async function requireBookingOtpGrant(db, bookingId, token) {
  const grant = await db("booking_lookup_challenges")
    .where({ booking_id: bookingId, grant_hash: sha256Hex(token) })
    .where("grant_expires_at", ">", db.raw("clock_timestamp()"))
    .first("id");
  if (!grant) throw notFoundError();
}

/** @param {{ db: import('knex').Knex, config: ReturnType<import('../config/env.js').parseEnv> }} dependencies */
export function createBookingOtpService({ db, config }) {
  /** @param {string} challengeId @param {string} otp */
  function digest(challengeId, otp) {
    return hmacSha256Hex(
      config.RATE_LIMIT_HMAC_KEY,
      `booking-lookup-otp:${challengeId}:${otp}`,
    );
  }

  return {
    /** @param {string} bookingCode @param {string} requestId */
    issue(bookingCode, requestId) {
      return db.transaction(async (tx) => {
        const booking = await tx("bookings")
          .where({ booking_code: bookingCode })
          .forUpdate()
          .first("id", "user_id", "contact_email");
        const recipient = emailSchema.safeParse(booking?.contact_email);
        if (!booking || !recipient.success) throw notFoundError();

        const now = await databaseNow(tx);
        const recent = await tx("booking_lookup_challenges")
          .where({ booking_id: booking.id })
          .where("created_at", ">", new Date(now.getTime() - SEND_WINDOW_MS))
          .orderBy("created_at", "desc")
          .limit(MAX_SENDS)
          .select("created_at");
        const cooldown = recent.length
          ? +new Date(recent[0].created_at) + MINUTE_MS
          : 0;
        const hourly =
          recent.length === MAX_SENDS
            ? +new Date(recent[MAX_SENDS - 1].created_at) + SEND_WINDOW_MS
            : 0;
        const availableAt = Math.max(cooldown, hourly);
        if (availableAt > now.getTime())
          throw limited(availableAt - now.getTime());

        const challengeId = randomUUID();
        const deliveryId = randomUUID();
        const otp = String(randomInt(1_000_000)).padStart(6, "0");
        const expiresAt = new Date(now.getTime() + PROOF_MS).toISOString();
        const resendAvailableAt = new Date(
          now.getTime() + MINUTE_MS,
        ).toISOString();
        await tx("booking_lookup_challenges")
          .where({ booking_id: booking.id })
          .whereNull("used_at")
          .whereNull("revoked_at")
          .update({ revoked_at: now });
        await tx("booking_lookup_challenges").insert({
          id: challengeId,
          booking_id: booking.id,
          otp_digest: digest(challengeId, otp),
          created_at: now,
          otp_expires_at: expiresAt,
        });
        const encrypted = encryptOutboxSecret(
          { recipientEmail: recipient.data, data: { challengeId, otp } },
          parseEncryptionKey(config.OUTBOX_ENCRYPTION_KEY),
          `${EVENT_TYPE}:${deliveryId}`,
        );
        await tx("core_outbox_events").insert({
          operation_id: deliveryId,
          target_service: "notification",
          event_type: EVENT_TYPE,
          aggregate_id: booking.id,
          request_id: requestId,
          payload: {
            templateType: NOTIFICATION_TEMPLATE_TYPES.BOOKING_LOOKUP_OTP,
            userId: booking.user_id,
            sendBefore: expiresAt,
            encrypted,
          },
        });
        return { challengeId, expiresAt, resendAvailableAt };
      });
    },

    /** @param {{ challengeId: string, otp: string }} proof */
    async verify({ challengeId, otp }) {
      const result = await db.transaction(async (tx) => {
        const target = await tx("booking_lookup_challenges")
          .where({ id: challengeId })
          .first("booking_id");
        if (!target) return null;
        await tx("bookings")
          .where({ id: target.booking_id })
          .forUpdate()
          .first("id");
        const now = await databaseNow(tx);
        const challenge = await tx("booking_lookup_challenges")
          .where({ id: challengeId })
          .first();
        const cutoff = new Date(now.getTime() - PROOF_MS);
        const { rows: failures } = await tx.raw(
          `
          select attempt from booking_lookup_challenges,
          lateral unnest(failed_attempts_at) as attempts(attempt)
          where booking_id = ? and attempt > ?
          order by attempt desc limit ?`,
          [challenge.booking_id, cutoff, MAX_FAILURES],
        );
        if (failures.length === MAX_FAILURES) {
          throw limited(
            +new Date(failures[MAX_FAILURES - 1].attempt) +
              PROOF_MS -
              now.getTime(),
          );
        }

        const matches = timingSafeEqual(
          Buffer.from(challenge.otp_digest, "hex"),
          Buffer.from(digest(challengeId, otp), "hex"),
        );
        if (
          !matches ||
          challenge.revoked_at ||
          challenge.used_at ||
          +new Date(challenge.otp_expires_at) <= now.getTime()
        ) {
          await tx("booking_lookup_challenges")
            .where({ id: challengeId })
            .update({
              failed_attempts_at: tx.raw(
                "array(select attempt from unnest(failed_attempts_at) as attempts(attempt) where attempt > ?) || array[?::timestamptz]",
                [cutoff, now],
              ),
            });
          // Return before raising the HTTP error so the failed attempt commits.
          return null;
        }
        const bookingAccessToken = randomBytes(32).toString("base64url");
        const expiresAt = new Date(now.getTime() + PROOF_MS).toISOString();
        await tx("booking_lookup_challenges")
          .where({ id: challengeId })
          .update({
            used_at: now,
            grant_hash: sha256Hex(bookingAccessToken),
            grant_expires_at: expiresAt,
          });
        return {
          bookingId: challenge.booking_id,
          bookingAccessToken,
          expiresAt,
        };
      });
      if (!result) throw invalidBookingOtp();
      return result;
    },
  };
}
