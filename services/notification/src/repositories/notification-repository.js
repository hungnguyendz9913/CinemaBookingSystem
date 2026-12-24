import { timingSafeEqual } from "node:crypto";
import {
  ERROR_CODES,
  NOTIFICATION_TEMPLATE_TYPES,
} from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";

const TICKET_REPLAY_RETENTION_MS = 24 * 60 * 60 * 1000;

/**
 * Compute DEC-10 bounded encrypted replay expiration for a failed ticket_e_tickets job:
 * min(dbNow + 24h, sendBefore), or null if sendBefore <= dbNow (Architecture §5.4).
 * @param {{ dbNow: Date, sendBefore: Date }} params
 * @returns {Date | null}
 */
export function computeTicketReplayExpiresAt({ dbNow, sendBefore }) {
  const nowMs = dbNow.getTime();
  const sendBeforeMs = sendBefore.getTime();
  if (!Number.isFinite(nowMs) || !Number.isFinite(sendBeforeMs)) {
    return null;
  }
  if (sendBeforeMs <= nowMs) {
    return null;
  }
  return new Date(Math.min(nowMs + TICKET_REPLAY_RETENTION_MS, sendBeforeMs));
}

/**
 * Compare two hex SHA-256 digests in constant time.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function digestsMatch(a, b) {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Repository for notification_inbox_events, notification_jobs, and delivery_attempts
 * strictly matching doc/database-design.md §4.2.
 * @param {import("knex").Knex} db
 */
export function createNotificationRepository(db) {
  return {
    /**
     * Atomically deduplicate S2S delivery via notification_inbox_events and enqueue notification_jobs.
     * Identical repeat returns stored 202 response; conflicting payload digest throws 409 CONFLICT.
     * @param {{
     *   senderService: string,
     *   deliveryId: string,
     *   requestId: string,
     *   templateType: string,
     *   bookingId?: string | null,
     *   userId: string | null,
     *   sendBefore: Date,
     *   payloadDigest: string,
     *   payloadCiphertext: Buffer,
     * }} params
     */
    async enqueueJobIdempotent({
      senderService,
      deliveryId,
      requestId,
      templateType,
      bookingId = null,
      userId,
      sendBefore,
      payloadDigest,
      payloadCiphertext,
    }) {
      const responseBody = { deliveryId, status: "queued" };

      return db.transaction(async (trx) => {
        const insertedInbox = await trx("notification_inbox_events")
          .insert({
            sender_service: senderService,
            delivery_id: deliveryId,
            payload_digest: payloadDigest,
            response_status: 202,
            response_body: responseBody,
          })
          .onConflict(["sender_service", "delivery_id"])
          .ignore()
          .returning("*");

        if (insertedInbox.length > 0) {
          await trx("notification_jobs").insert({
            delivery_id: deliveryId,
            sender_service: senderService,
            request_id: requestId,
            template_type: templateType,
            booking_id: bookingId ?? null,
            user_id: userId,
            payload_ciphertext: payloadCiphertext,
            send_before: sendBefore,
            status: "queued",
          });

          return {
            statusCode: 202,
            body: responseBody,
            duplicate: false,
          };
        }

        const existing = await trx("notification_inbox_events")
          .where({
            sender_service: senderService,
            delivery_id: deliveryId,
          })
          .first();

        if (!existing || !digestsMatch(existing.payload_digest, payloadDigest)) {
          throw new AppError({
            statusCode: 409,
            code: ERROR_CODES.CONFLICT,
            message: "Conflicting payload for existing deliveryId",
          });
        }

        return {
          statusCode: existing.response_status ?? 202,
          body: existing.response_body ?? responseBody,
          duplicate: true,
        };
      });
    },

    /**
     * Query caller-scoped non-sensitive delivery status for S2S-07 (API Design §7.1, SEC-08).
     * @param {{ senderService: string, deliveryId: string }} params
     */
    async findJobStatusByScope({ senderService, deliveryId }) {
      const row = await db("notification_jobs")
        .where({
          sender_service: senderService,
          delivery_id: deliveryId,
        })
        .first("delivery_id", "status", "sent_at");
      return row ?? null;
    },

    /**
     * Claim the next due notification job using FOR UPDATE SKIP LOCKED and a 60s lease.
     * Increments attempts BEFORE external SMTP I/O so restarts/expired leases cannot reset budget.
     * @param {{ leaseSeconds: number, maxAttempts: number }} options
     */
    async claimNextDueJob({ leaseSeconds, maxAttempts }) {
      return db.transaction(async (trx) => {
        const selected = await trx.raw(
          `
          SELECT *, clock_timestamp() AS db_now
          FROM notification_jobs
          WHERE (
            (status IN ('queued', 'retrying') AND next_retry_at <= clock_timestamp())
            OR (status = 'processing' AND locked_until IS NOT NULL AND locked_until <= clock_timestamp())
          )
          ORDER BY next_retry_at ASC, created_at ASC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
          `,
        );

        const job = selected.rows[0];
        if (!job) {
          return { kind: "empty" };
        }

        const dbNow = new Date(job.db_now);
        const sendBefore = new Date(job.send_before);

        if (!job.payload_ciphertext || sendBefore <= dbNow) {
          const expired = sendBefore <= dbNow;
          await trx("notification_jobs")
            .where({ id: job.id })
            .update({
              status: "failed_terminal",
              payload_ciphertext: null,
              replay_expires_at: null,
              locked_until: null,
              updated_at: trx.raw("clock_timestamp()"),
            });
          return {
            kind: "short_circuit",
            outcome: expired ? "expired" : "failed_terminal",
            id: job.id,
          };
        }

        if (job.attempts >= maxAttempts) {
          const replayExpiresAt =
            job.template_type === NOTIFICATION_TEMPLATE_TYPES.TICKET_E_TICKETS &&
            !job.manual_retry_used_at
              ? computeTicketReplayExpiresAt({ dbNow, sendBefore })
              : null;
          await trx("notification_jobs")
            .where({ id: job.id })
            .update({
              status: "failed_terminal",
              payload_ciphertext: replayExpiresAt ? job.payload_ciphertext : null,
              replay_expires_at: replayExpiresAt,
              locked_until: null,
              updated_at: trx.raw("clock_timestamp()"),
            });
          return {
            kind: "short_circuit",
            outcome: "failed_terminal",
            id: job.id,
          };
        }

        const leaseUntil = new Date(dbNow.getTime() + leaseSeconds * 1000);
        const [claimed] = await trx("notification_jobs")
          .where({ id: job.id })
          .update({
            status: "processing",
            attempts: job.attempts + 1,
            locked_until: leaseUntil,
            updated_at: trx.raw("clock_timestamp()"),
          })
          .returning("*");

        return { kind: "claimed", job: claimed, leaseUntil };
      });
    },

    /**
     * Atomically record a delivery_attempts entry and update notification_jobs state
     * strictly if the caller still holds the active unexpired lease.
     * @param {{
     *   job: any,
     *   leaseUntil: Date,
     *   smtpMessageId: string | null,
     *   attemptOutcome: "accepted" | "transient_error" | "permanent_error" | "unknown",
     *   errorSummary: string | null,
     *   nextStatus: "sent" | "retrying" | "failed_terminal",
     *   delaySeconds?: number,
     *   scrubCiphertext: boolean,
     *   forceScrub?: boolean,
     * }} params
     */
    async recordAttemptAndCommitOutcome({
      job,
      leaseUntil,
      smtpMessageId,
      attemptOutcome,
      errorSummary,
      nextStatus,
      delaySeconds,
      scrubCiphertext,
      forceScrub = false,
    }) {
      return db.transaction(async (trx) => {
        const lockedResult = await trx.raw(
          `
          SELECT id, template_type, send_before, manual_retry_used_at, clock_timestamp() AS db_now
          FROM notification_jobs
          WHERE id = ?
            AND status = 'processing'
            AND attempts = ?
            AND locked_until = ?
            AND locked_until > clock_timestamp()
          FOR UPDATE
          `,
          [job.id, job.attempts, leaseUntil],
        );

        const locked = lockedResult.rows[0];
        if (!locked) {
          return { committed: false, finalStatus: null };
        }

        await trx("delivery_attempts").insert({
          notification_job_id: job.id,
          attempt_number: job.attempts,
          smtp_message_id: smtpMessageId,
          outcome: attemptOutcome,
          error_summary: errorSummary,
        });

        let resolvedStatus = nextStatus;
        let shouldScrub = scrubCiphertext;
        const dbNow = new Date(locked.db_now);
        const sendBefore = new Date(locked.send_before);

        // Guard send_before deadline right before scheduling a retry
        if (resolvedStatus === "retrying" && typeof delaySeconds === "number") {
          if (dbNow.getTime() + delaySeconds * 1000 >= sendBefore.getTime()) {
            resolvedStatus = "failed_terminal";
            shouldScrub = true;
          }
        }

        /** @type {Record<string, any>} */
        const patch = {
          status: resolvedStatus,
          locked_until: null,
          updated_at: trx.raw("clock_timestamp()"),
        };

        if (resolvedStatus === "sent") {
          patch.sent_at = trx.raw("clock_timestamp()");
          patch.payload_ciphertext = null;
          patch.replay_expires_at = null;
        } else if (resolvedStatus === "failed_terminal") {
          const canRetainTicketReplay =
            !forceScrub &&
            locked.template_type === NOTIFICATION_TEMPLATE_TYPES.TICKET_E_TICKETS &&
            !locked.manual_retry_used_at;
          const replayExpiresAt = canRetainTicketReplay
            ? computeTicketReplayExpiresAt({ dbNow, sendBefore })
            : null;
          if (replayExpiresAt) {
            patch.replay_expires_at = replayExpiresAt;
          } else {
            patch.payload_ciphertext = null;
            patch.replay_expires_at = null;
          }
        } else {
          if (shouldScrub) {
            patch.payload_ciphertext = null;
            patch.replay_expires_at = null;
          }
          if (
            resolvedStatus === "retrying" &&
            typeof delaySeconds === "number"
          ) {
            patch.next_retry_at = trx.raw(
              "clock_timestamp() + make_interval(secs => ?)",
              [delaySeconds],
            );
          }
        }

        await trx("notification_jobs").where({ id: job.id }).update(patch);
        return { committed: true, finalStatus: resolvedStatus };
      });
    },

    /**
     * Scrub retained encrypted payloads for failed ticket_e_tickets jobs once
     * DEC-10 replay_expires_at or send_before elapses (Architecture §5.4).
     * @returns {Promise<number>}
     */
    async scrubExpiredReplayPayloads() {
      return db("notification_jobs")
        .where({ status: "failed_terminal" })
        .whereNotNull("payload_ciphertext")
        .whereRaw(
          "(replay_expires_at IS NULL OR replay_expires_at <= clock_timestamp() OR send_before <= clock_timestamp())",
        )
        .update({
          payload_ciphertext: null,
          replay_expires_at: null,
          updated_at: db.raw("clock_timestamp()"),
        });
    },
  };
}
