import nodemailer from "nodemailer";
import {
  computeTicketReplayExpiresAt,
  createNotificationRepository,
} from "../repositories/notification-repository.js";
import {
  buildJobMessageId,
  renderNotificationTemplate,
} from "../services/email-template.js";
import {
  decryptPayloadFromBytes,
  parseEncryptionKey,
} from "../services/payload-crypto.js";

export { computeTicketReplayExpiresAt };

export const SMTP_RETRY_DELAYS_SECONDS = Object.freeze([30, 120, 300]);

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_LEASE_SECONDS = 60;
const DEFAULT_MAX_ATTEMPTS = 4;
const DEFAULT_POLL_INTERVAL_MS = 1000;

/**
 * Create a nodemailer SMTP transport configured with strict 15s timeouts per DEC-10.
 * @param {ReturnType<import("../config/env.js").parseEnv>} config
 * @param {number} [timeoutMs]
 */
export function createSmtpMailer(config, timeoutMs = DEFAULT_TIMEOUT_MS) {
  /** @type {import("nodemailer/lib/smtp-transport").Options} */
  const transportOptions = {
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE,
    requireTLS: config.SMTP_REQUIRE_TLS,
    connectionTimeout: timeoutMs,
    greetingTimeout: timeoutMs,
    socketTimeout: timeoutMs,
  };
  if (config.SMTP_USER || config.SMTP_PASS) {
    transportOptions.auth = {
      user: config.SMTP_USER,
      pass: config.SMTP_PASS,
    };
  }
  return nodemailer.createTransport(transportOptions);
}

/**
 * Classify SMTP dispatch error into delivery_attempts outcome taxonomy.
 * @param {any} err
 * @returns {"permanent_error" | "transient_error" | "unknown"}
 */
export function classifySmtpError(err) {
  if (!err || typeof err !== "object") {
    return "unknown";
  }
  const responseCode =
    typeof err.responseCode === "number" ? err.responseCode : null;
  if (err.permanent === true || (responseCode !== null && responseCode >= 500 && responseCode < 600)) {
    return "permanent_error";
  }
  if (responseCode !== null && responseCode >= 400 && responseCode < 500) {
    return "transient_error";
  }
  const code = typeof err.code === "string" ? err.code : "";
  if (
    code === "ECONNECTION" ||
    code === "ECONNREFUSED" ||
    code === "ECONNRESET" ||
    code === "ESOCKET" ||
    code === "EAI_AGAIN"
  ) {
    return "transient_error";
  }
  return "unknown";
}

/**
 * Sanitize SMTP errors before persisting to delivery_attempts.error_summary (SEC-08/SEC-09).
 * Strips email addresses, URLs, tokens, control chars, and caps length at 500 characters.
 * @param {any} err
 * @returns {string}
 */
export function sanitizeSmtpErrorSummary(err) {
  const responseCode =
    typeof err?.responseCode === "number" ? `SMTP ${err.responseCode}` : "";
  const errCode = typeof err?.code === "string" ? err.code : "";
  const rawMessage =
    typeof err?.message === "string" ? err.message : "SMTP delivery failed";

  const redacted = rawMessage
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [token]")
    .replace(/\btkt_[A-Za-z0-9_-]+/g, "[token]")
    .replace(/\b[0-9a-fA-F]{48,}\b/g, "[secret]")
    .replace(/[\r\n\t]+/g, " ")
    .trim();

  const prefix = [responseCode, errCode].filter(Boolean).join(" ");
  const combined = prefix ? `${prefix}: ${redacted}` : redacted;
  return combined.slice(0, 500);
}

/**
 * Execute an async operation bounded by a hard timeout.
 * @template T
 * @param {Promise<T>} promise
 * @param {number} timeoutMs
 * @returns {Promise<T>}
 */
async function withTimeout(promise, timeoutMs) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const timeoutErr = /** @type {any} */ (
            new Error("SMTP send timed out")
          );
          timeoutErr.code = "ETIMEDOUT";
          reject(timeoutErr);
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Create the durable Notification SMTP delivery worker (DEC-10, SEC-04, SEC-08, database-design.md §4.2).
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 *   logger: import("pino").Logger,
 *   mailer?: { sendMail: (mail: any) => Promise<any>, close?: () => void },
 *   repository?: ReturnType<typeof createNotificationRepository>,
 *   timeoutMs?: number,
 *   leaseSeconds?: number,
 *   maxAttempts?: number,
 *   retryDelaysSeconds?: readonly number[],
 *   pollIntervalMs?: number,
 * }} deps
 */
export function createSmtpWorker({
  db,
  config,
  logger,
  mailer,
  repository,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  leaseSeconds = DEFAULT_LEASE_SECONDS,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  retryDelaysSeconds = SMTP_RETRY_DELAYS_SECONDS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
}) {
  const repo = repository ?? createNotificationRepository(db);
  const keySpec = parseEncryptionKey(config.NOTIFICATION_PAYLOAD_ENCRYPTION_KEY);
  const ownsMailer = !mailer;
  const activeMailer = mailer ?? createSmtpMailer(config, timeoutMs);

  /** @type {ReturnType<typeof setInterval> | null} */
  let timer = null;
  let running = false;
  let stopping = false;

  async function processNext() {
    if (typeof repo.scrubExpiredReplayPayloads === "function") {
      await repo.scrubExpiredReplayPayloads();
    }
    const claimed = await repo.claimNextDueJob({ leaseSeconds, maxAttempts });
    if (claimed.kind === "empty") {
      return { processed: false, outcome: "idle" };
    }
    if (claimed.kind === "short_circuit") {
      return {
        processed: true,
        outcome: claimed.outcome,
        id: claimed.id,
      };
    }

    const { job, leaseUntil } = claimed;
    const aad = `${job.delivery_id}:${job.template_type}`;
    const messageId = buildJobMessageId(job.delivery_id, config.EMAIL_FROM);

    let payload;
    let rendered;
    try {
      payload = decryptPayloadFromBytes(job.payload_ciphertext, keySpec, aad);
      rendered = await renderNotificationTemplate({
        templateType: job.template_type,
        data: payload.data,
        appOrigin: config.APP_ORIGIN,
      });
    } catch (err) {
      await repo.recordAttemptAndCommitOutcome({
        job,
        leaseUntil,
        smtpMessageId: messageId,
        attemptOutcome: "permanent_error",
        errorSummary: sanitizeSmtpErrorSummary(err),
        nextStatus: "failed_terminal",
        scrubCiphertext: true,
        forceScrub: true,
      });
      return { processed: true, outcome: "failed_terminal", id: job.id };
    }

    try {
      /** @type {Record<string, any>} */
      const mailOptions = {
        from: config.EMAIL_FROM,
        to: payload.recipientEmail,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
        messageId,
      };
      if (Array.isArray(rendered.attachments) && rendered.attachments.length > 0) {
        mailOptions.attachments = rendered.attachments;
      }

      const info = await withTimeout(
        activeMailer.sendMail(mailOptions),
        timeoutMs,
      );

      const finalMessageId =
        typeof info?.messageId === "string" && info.messageId.length > 0
          ? info.messageId
          : messageId;

      await repo.recordAttemptAndCommitOutcome({
        job,
        leaseUntil,
        smtpMessageId: finalMessageId,
        attemptOutcome: "accepted",
        errorSummary: null,
        nextStatus: "sent",
        scrubCiphertext: true,
      });
      return { processed: true, outcome: "sent", id: job.id };
    } catch (err) {
      const attemptOutcome = classifySmtpError(err);
      const errorSummary = sanitizeSmtpErrorSummary(err);
      const exhausted =
        attemptOutcome === "permanent_error" || job.attempts >= maxAttempts;

      const delaySeconds = exhausted
        ? undefined
        : (retryDelaysSeconds[
            Math.min(job.attempts - 1, retryDelaysSeconds.length - 1)
          ] ?? 300);

      const result = await repo.recordAttemptAndCommitOutcome({
        job,
        leaseUntil,
        smtpMessageId: messageId,
        attemptOutcome,
        errorSummary,
        nextStatus: exhausted ? "failed_terminal" : "retrying",
        delaySeconds,
        scrubCiphertext: exhausted,
      });

      return {
        processed: true,
        outcome: result.finalStatus ?? (exhausted ? "failed_terminal" : "retrying"),
        id: job.id,
      };
    }
  }

  /**
   * Drain up to maxBatch due jobs.
   * @param {number} [maxBatch]
   */
  async function runBatch(maxBatch = 10) {
    let count = 0;
    for (let i = 0; i < maxBatch; i += 1) {
      if (stopping) break;
      const result = await processNext();
      if (!result.processed) break;
      count += 1;
    }
    return count;
  }

  function start() {
    if (timer) return;
    stopping = false;
    timer = setInterval(async () => {
      if (running || stopping) return;
      running = true;
      try {
        await runBatch(10);
      } catch (err) {
        logger.error({ err }, "Notification SMTP worker tick failed");
      } finally {
        running = false;
      }
    }, pollIntervalMs);
    timer.unref?.();
  }

  function stop() {
    stopping = true;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (ownsMailer && typeof activeMailer.close === "function") {
      activeMailer.close();
    }
  }

  return {
    processNext,
    runBatch,
    start,
    stop,
  };
}
