import { createPrivateKey, randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { S2S_CONTRACTS } from "@cinema-booking-system/shared/contracts";
import { paymentEventRetryDelay, paymentEventSignature, paymentResultDeliveryLimit } from "@cinema-booking-system/shared/payment-event-wire";


/**
 * @param {{db: import('knex').Knex, coreOrigin: string, apiKey: string, hmacKey: string,
 *   privateKey: string, logger: import('pino').Logger}} options
 */
export function createPaymentResultRelay({ db, coreOrigin, apiKey, hmacKey, privateKey, logger }) {
  const endpoint = new URL("/api/v1/internal/payment-events", coreOrigin);
  const signingKey = privateKey.includes("BEGIN PRIVATE KEY")
    ? createPrivateKey(privateKey.replace(/\\n/g, "\n"))
    : createPrivateKey({ key: Buffer.from(privateKey, "base64"), format: "der", type: "pkcs8" });
  if (signingKey.asymmetricKeyType !== "ed25519") throw new Error("Expected an Ed25519 result relay key");

  async function claim() {
    return db.transaction(async (tx) => {
      const job = await tx("payment_outbox_events")
        .whereIn("event_type", ["payment_attempt_result", "payment_compensation_result"])
        .andWhere((due) => due.where((pending) => pending.where({ status: "pending" })
          .whereRaw("next_retry_at <= clock_timestamp()"))
          .orWhere((expired) => expired.where({ status: "processing" })
            .whereRaw("locked_until <= clock_timestamp()")))
        .orderBy(["next_retry_at", "created_at", "id"]).forUpdate().skipLocked().first();
      if (!job) return null;
      const target = tx("payment_outbox_events").where({ id: job.id });
      if (job.attempts >= paymentResultDeliveryLimit) {
        await target.update({ status: "failed_terminal", claim_token: null, locked_until: null,
          last_error: "delivery_attempts_exhausted", updated_at: tx.raw("clock_timestamp()") });
        return null;
      }
      const [claimed] = await target.update({
        wire_body: job.wire_body ?? Buffer.from(JSON.stringify(job.payload), "utf8"),
        status: "processing",
        claim_token: randomUUID(),
        attempts: job.attempts + 1,
        locked_until: tx.raw("clock_timestamp() + interval '60 seconds'"),
        updated_at: tx.raw("clock_timestamp()"),
      }).returning("*");
      return claimed;
    });
  }

  return async function relayNextResult() {
    const job = await claim();
    if (!job) return false;

    const now = Math.floor(Date.now() / 1000);
    const timestamp = String(now);
    const signal = AbortSignal.timeout(5000);
    let response;
    try {
      const token = await new SignJWT({ scope: S2S_CONTRACTS.PAYMENT_EVENTS_WRITE_SCOPE })
        .setProtectedHeader({ alg: "EdDSA", typ: "JWT" })
        .setIssuer(S2S_CONTRACTS.PAYMENT_SERVICE_ISSUER)
        .setAudience(S2S_CONTRACTS.CORE_SERVICE_AUDIENCE)
        .setJti(randomUUID()).setIssuedAt(now).setExpirationTime(now + S2S_CONTRACTS.MAX_JWT_TTL_SECONDS)
        .sign(signingKey);
      const signature = paymentEventSignature(hmacKey, timestamp, job.event_id, job.wire_body).toString("hex");
      response = await fetch(endpoint, {
        method: "POST", redirect: "error", signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "X-API-Key": apiKey,
          "X-Request-Id": job.request_id,
          "X-Timestamp": timestamp,
          "X-Event-Id": job.event_id,
          "X-Signature": `sha256=${signature}`,
        },
        body: job.wire_body,
      });
    } catch {
      // No response means Core may already have committed the receipt.
    }
    await response?.body?.cancel().catch(() => {});
    const status = response?.status;
    const delivered = status === 204;
    const delay = delivered ? null : paymentEventRetryDelay(job.attempts, status, response?.headers.get("Retry-After"));
    const error = delivered ? null : status === undefined ? (signal.aborted ? "http_timeout" : "network_error") : `http_${status}`;
    const deliveryStatus = delivered ? "delivered" : delay === null ? "failed_terminal" : "pending";
    const updated = await db("payment_outbox_events")
      .where({ id: job.id, status: "processing", claim_token: job.claim_token })
      .whereRaw("locked_until > clock_timestamp()")
      .update({
        status: deliveryStatus,
        claim_token: null,
        locked_until: null,
        last_error: error,
        updated_at: db.raw("clock_timestamp()"),
        ...(delay === null ? {} : { next_retry_at: db.raw("clock_timestamp() + make_interval(secs => ?)", [delay]) }),
      });
    if (updated && deliveryStatus === "failed_terminal") {
      logger.warn({ eventId: job.event_id, requestId: job.request_id, outcome: error }, "Payment event delivery stopped");
    }
    return true;
  };
}
