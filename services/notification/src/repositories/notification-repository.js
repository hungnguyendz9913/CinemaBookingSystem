import { timingSafeEqual } from "node:crypto";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";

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
            request_id: requestId,
            template_type: templateType,
            booking_id: null,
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
          await trx("notification_jobs")
            .where({ id: job.id })
            .update({
              status: "failed_terminal",
              payload_ciphertext: null,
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
    }) {
      return db.transaction(async (trx) => {
        const lockedResult = await trx.raw(
          `
          SELECT id, send_before, clock_timestamp() AS db_now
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

        // Guard send_before deadline right before scheduling a retry
        if (resolvedStatus === "retrying" && typeof delaySeconds === "number") {
          const dbNowMs = new Date(locked.db_now).getTime();
          const sendBeforeMs = new Date(locked.send_before).getTime();
          if (dbNowMs + delaySeconds * 1000 >= sendBeforeMs) {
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

        if (shouldScrub) {
          patch.payload_ciphertext = null;
        }

        if (resolvedStatus === "sent") {
          patch.sent_at = trx.raw("clock_timestamp()");
        } else if (
          resolvedStatus === "retrying" &&
          typeof delaySeconds === "number"
        ) {
          patch.next_retry_at = trx.raw(
            "clock_timestamp() + make_interval(secs => ?)",
            [delaySeconds],
          );
        }

        await trx("notification_jobs").where({ id: job.id }).update(patch);
        return { committed: true, finalStatus: resolvedStatus };
      });
    },
  };
}
