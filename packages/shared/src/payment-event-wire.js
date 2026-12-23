import { createHmac } from "node:crypto";

/**
 * Authentication proof for the exact JSON bytes in API Design §7.2.
 * @param {string} key
 * @param {string} timestamp
 * @param {string} eventId
 * @param {Buffer} body
 */
export function paymentEventSignature(key, timestamp, eventId, body) {
  return createHmac("sha256", key)
    .update(`${timestamp}\n${eventId}\n`, "ascii")
    .update(body)
    .digest();
}

const retryDelays = [15, 60, 300, 900, 3600];
export const paymentResultDeliveryLimit = retryDelays.length + 1;

/** @param {number} attempt @param {number} [status] @param {string|null} [retryAfter] */
export function paymentEventRetryDelay(attempt, status, retryAfter, now = Date.now()) {
  const scheduledDelay = retryDelays[attempt - 1];
  if (scheduledDelay === undefined || (status !== undefined && status !== 408 && status !== 429 && status < 500)) {
    return null;
  }
  const peerDelay = !retryAfter ? 0 : /^\d+$/.test(retryAfter)
    ? Number(retryAfter) : Math.ceil((Date.parse(retryAfter) - now) / 1000);
  return Number.isSafeInteger(peerDelay) && peerDelay <= 2_147_483_647
    ? Math.max(scheduledDelay, peerDelay) : scheduledDelay;
}
