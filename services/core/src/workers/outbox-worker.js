import { NOTIFICATION_TEMPLATE_TYPES, S2S_CONTRACTS } from "@cinema-booking-system/shared/contracts";
import { createOutboxRepository } from "../repositories/outbox-repository.js";
import {
  decryptOutboxSecret,
  parseEncryptionKey,
} from "../services/payload-crypto.js";
import { signS2sToken } from "../services/s2s-token.js";

export const CORE_OUTBOX_RETRY_DELAYS_SECONDS = Object.freeze([
  15,
  60,
  300,
  900,
  3600,
]);

const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_LEASE_SECONDS = 60;
const DEFAULT_MAX_ATTEMPTS = 6;
const DEFAULT_POLL_INTERVAL_MS = 1000;

/**
 * Parse numeric or HTTP-date Retry-After header seconds when provided by peer.
 * @param {string | null} headerValue
 * @returns {number | null}
 */
function parseRetryAfterSeconds(headerValue) {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    return parsed > 0 ? parsed : null;
  }
  const asDate = Date.parse(trimmed);
  if (!Number.isNaN(asDate)) {
    const diff = Math.ceil((asDate - Date.now()) / 1000);
    return diff > 0 ? diff : null;
  }
  return null;
}

/**
 * Classify HTTP response status per system-architecture.md §5.4 & DEC-10.
 * @param {number} status
 * @returns {"delivered" | "retryable" | "terminal"}
 */
function classifyHttpStatus(status) {
  if (status >= 200 && status < 300) return "delivered";
  if (status === 408 || status === 429 || status >= 500) return "retryable";
  return "terminal";
}

/**
 * Assemble an S2S-06 notification job body from decrypted outbox secret data.
 * Supports generalized multi-template `{ recipientEmail, data }` secrets as well as
 * legacy verification and invitation rows with a top-level proof URL.
 * @param {{ operation_id: string, payload: Record<string, any> }} row
 * @param {Record<string, any>} secret
 */
export function buildNotificationJobBody(row, secret) {
  const data =
    secret && typeof secret.data === "object" && secret.data !== null
      ? secret.data
      : {
          fullName: secret.fullName,
          ...(row.payload.templateType === NOTIFICATION_TEMPLATE_TYPES.OPERATIONAL_INVITATION
            ? { activationUrl: secret.verificationUrl }
            : { verificationUrl: secret.verificationUrl }),
          expiresInHours: row.payload.expiresInHours,
        };

  return {
    deliveryId: row.operation_id,
    templateType: row.payload.templateType,
    recipientEmail: secret.recipientEmail,
    userId: row.payload.userId ?? null,
    sendBefore: row.payload.sendBefore,
    data,
  };
}

/**
 * Create the durable Core → Notification outbox relay worker (AD-04, DEC-10, SEC-07, SEC-08).
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 *   logger: import("pino").Logger,
 *   repository?: ReturnType<typeof createOutboxRepository>,
 *   fetchImpl?: typeof fetch,
 *   timeoutMs?: number,
 *   leaseSeconds?: number,
 *   maxAttempts?: number,
 *   retryDelaysSeconds?: readonly number[],
 *   pollIntervalMs?: number,
 * }} deps
 */
export function createOutboxWorker({
  db,
  config,
  logger,
  repository,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  leaseSeconds = DEFAULT_LEASE_SECONDS,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  retryDelaysSeconds = CORE_OUTBOX_RETRY_DELAYS_SECONDS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
}) {
  const repo = repository ?? createOutboxRepository(db);
  const outboxKeySpec = parseEncryptionKey(config.OUTBOX_ENCRYPTION_KEY);
  const notificationEndpoint = `${config.NOTIFICATION_SERVICE_URL.replace(/\/+$/, "")}/api/v1/internal/notifications/jobs`;

  /** @type {ReturnType<typeof setInterval> | null} */
  let timer = null;
  let running = false;
  let stopping = false;

  /**
   * Process a single due outbox job end-to-end.
   */
  async function processNext() {
    const claimedResult = await repo.claimNextNotificationEvent({
      leaseSeconds,
      maxAttempts,
    });
    if (claimedResult.kind === "empty") {
      return { processed: false, outcome: "idle" };
    }
    if (claimedResult.kind === "short_circuit") {
      return {
        processed: true,
        outcome: claimedResult.outcome,
        id: claimedResult.id,
      };
    }

    const { row, leaseUntil } = claimedResult;
    const aad = `${row.event_type}:${row.operation_id}`;

    let secret;
    try {
      secret = decryptOutboxSecret(row.payload.encrypted, outboxKeySpec, aad);
    } catch {
      await repo.commitClaimedOutcome({
        row,
        leaseUntil,
        nextStatus: "failed_terminal",
        lastError: "payload_decrypt_failed",
        scrubReason: "payload_decrypt_failed",
      });
      return { processed: true, outcome: "failed_terminal", id: row.id };
    }

    const body = buildNotificationJobBody(row, secret);

    let responseStatus = null;
    let retryAfterHeader = null;
    let transportError = null;

    try {
      const s2sJwt = await signS2sToken({
        config,
        audience: S2S_CONTRACTS.NOTIFICATION_SERVICE_AUDIENCE,
        scope: S2S_CONTRACTS.NOTIFICATION_WRITE_SCOPE,
      });

      const response = await fetchImpl(notificationEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-Key": config.NOTIFICATION_S2S_API_KEY,
          Authorization: `Bearer ${s2sJwt}`,
          "X-Request-Id": row.request_id,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      responseStatus = response.status;
      retryAfterHeader = response.headers?.get?.("retry-after") ?? null;
    } catch (err) {
      transportError =
        err && typeof err === "object" && "name" in err && err.name === "TimeoutError"
          ? "http_timeout"
          : "network_error";
    }

    if (responseStatus !== null) {
      const kind = classifyHttpStatus(responseStatus);
      if (kind === "delivered") {
        await repo.commitClaimedOutcome({
          row,
          leaseUntil,
          nextStatus: "delivered",
          lastError: null,
          scrubReason: "delivered",
        });
        return { processed: true, outcome: "delivered", id: row.id };
      }

      if (kind === "terminal") {
        const errCode = `http_${responseStatus}`;
        await repo.commitClaimedOutcome({
          row,
          leaseUntil,
          nextStatus: "failed_terminal",
          lastError: errCode,
          scrubReason: errCode,
        });
        return { processed: true, outcome: "failed_terminal", id: row.id };
      }
    }

    const errorLabel = transportError ?? `http_${responseStatus ?? "unknown"}`;

    if (row.attempts >= maxAttempts) {
      await repo.commitClaimedOutcome({
        row,
        leaseUntil,
        nextStatus: "failed_terminal",
        lastError: errorLabel,
        scrubReason: "max_attempts_exceeded",
      });
      return { processed: true, outcome: "failed_terminal", id: row.id };
    }

    const baseDelay =
      retryDelaysSeconds[
        Math.min(row.attempts - 1, retryDelaysSeconds.length - 1)
      ] ?? 3600;
    const peerDelay = parseRetryAfterSeconds(retryAfterHeader);
    const delaySeconds = peerDelay ? Math.max(baseDelay, peerDelay) : baseDelay;

    const sendBeforeMs = row.payload?.sendBefore
      ? new Date(row.payload.sendBefore).getTime()
      : Number.POSITIVE_INFINITY;

    if (Date.now() + delaySeconds * 1000 >= sendBeforeMs) {
      await repo.commitClaimedOutcome({
        row,
        leaseUntil,
        nextStatus: "failed_terminal",
        lastError: "expired_before_retry",
        scrubReason: "expired",
      });
      return { processed: true, outcome: "expired", id: row.id };
    }

    await repo.commitClaimedOutcome({
      row,
      leaseUntil,
      nextStatus: "pending",
      lastError: errorLabel,
      delaySeconds,
    });
    return { processed: true, outcome: "retrying", id: row.id };
  }

  /**
   * Drain up to maxBatch due outbox rows.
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
        logger.error({ err }, "Core outbox worker tick failed");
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
  }

  return {
    processNext,
    runBatch,
    start,
    stop,
  };
}
