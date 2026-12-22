import { createHash, createPublicKey, timingSafeEqual } from "node:crypto";
import express from "express";
import { jwtVerify } from "jose";
import { z } from "zod";
import { ERROR_CODES, S2S_CONTRACTS } from "@cinema-booking-system/shared/contracts";
import { paymentEventSignature } from "@cinema-booking-system/shared/payment-event-wire";
import { simulatedPaymentEventSchema } from "@cinema-booking-system/shared/schemas";
import { reconcileCompensationEvent } from "../services/payment-reconciliation.js";
import { AppError } from "../errors/app-error.js";

export const paymentEventsPath = "/api/v1/internal/payment-events";
const utf8 = new TextDecoder("utf-8", { fatal: true });
const maxSkewSeconds = 300;

const unauthorized = () => new AppError({
  statusCode: 401,
  code: ERROR_CODES.AUTH_UNAUTHORIZED,
  message: "Invalid payment event authentication",
  headers: { "WWW-Authenticate": "Bearer" },
});

const invalidEvent = () => new AppError({
  statusCode: 422,
  code: ERROR_CODES.VALIDATION_ERROR,
  message: "Invalid payment event",
});

const conflict = () => new AppError({
  statusCode: 409,
  code: ERROR_CODES.CONFLICT,
  message: "Payment event conflicts with a recorded result",
});

/** @param {string} source */
function parsePublicKey(source) {
  const key = source.includes("BEGIN PUBLIC KEY")
    ? createPublicKey(source.replace(/\\n/g, "\n"))
    : createPublicKey({ key: Buffer.from(source, "base64"), type: "spki", format: "der" });
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Expected an Ed25519 Payment public key");
  return key;
}

/**
 * @typedef {import("zod").infer<typeof import("@cinema-booking-system/shared/schemas").simulatedPaymentResultEventSchema>} AttemptResult
 * @typedef {(tx: import("knex").Knex.Transaction, event: AttemptResult, requestId: string) => Promise<void | 409>} ApplyPaymentResult
 */

/**
 * @param {{db: import("knex").Knex, apiKeyHash: string, publicKey: string, hmacKey: string,
 *   bodyLimit: string, clock?: () => Date, applyPaymentResult?: ApplyPaymentResult}} options
 */
export function createPaymentEventRouter({
  db, apiKeyHash, publicKey, hmacKey, bodyLimit, clock = () => new Date(), applyPaymentResult,
}) {
  const router = express.Router();
  const expectedKey = Buffer.from(apiKeyHash, "hex");
  const signingKey = parsePublicKey(publicKey);

  router.post(paymentEventsPath, (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  }, express.raw({ type: "application/json", limit: bodyLimit, inflate: false }), async (req, res) => {
    const authorization = req.get("Authorization");
    const requestId = req.get("X-Request-Id");
    const timestamp = req.get("X-Timestamp");
    const eventId = req.get("X-Event-Id");
    const signature = req.get("X-Signature");
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const keyDigest = createHash("sha256").update(req.get("X-API-Key") ?? "").digest();
    const now = clock();
    const nowSeconds = Math.floor(now.getTime() / 1000);
    if (!authorization?.startsWith("Bearer ") || !requestId?.trim() ||
        !timestamp || !/^\d{1,12}$/.test(timestamp) || Math.abs(nowSeconds - Number(timestamp)) > maxSkewSeconds ||
        !eventId || eventId !== eventId.toLowerCase() || !z.uuid().safeParse(eventId).success ||
        !signature || !/^sha256=[a-f0-9]{64}$/.test(signature) || !timingSafeEqual(keyDigest, expectedKey)) {
      throw unauthorized();
    }

    const verified = await jwtVerify(authorization.slice(7), signingKey, {
      algorithms: ["EdDSA"],
      issuer: S2S_CONTRACTS.PAYMENT_SERVICE_ISSUER,
      audience: S2S_CONTRACTS.CORE_SERVICE_AUDIENCE,
      currentDate: now,
      requiredClaims: ["iat", "exp", "scope"],
    }).catch(() => { throw unauthorized(); });
    const { iat, exp, scope } = verified.payload;
    const scopes = typeof scope === "string" ? scope.split(/\s+/) : scope;
    if (typeof iat !== "number" || typeof exp !== "number" || iat > nowSeconds || exp <= iat ||
        exp - iat > S2S_CONTRACTS.MAX_JWT_TTL_SECONDS || !Array.isArray(scopes) ||
        !scopes.includes(S2S_CONTRACTS.PAYMENT_EVENTS_WRITE_SCOPE) ||
        !timingSafeEqual(Buffer.from(signature.slice(7), "hex"), paymentEventSignature(hmacKey, timestamp, eventId, body))) {
      throw unauthorized();
    }

    let payload;
    try {
      payload = JSON.parse(utf8.decode(body));
    } catch {
      throw invalidEvent();
    }
    if (payload?.eventId !== eventId) throw invalidEvent();

    const status = await db.transaction(async (tx) => {
      const key = { sender_service: S2S_CONTRACTS.PAYMENT_SERVICE_ISSUER, event_id: eventId };
      const digest = createHash("sha256").update(body).digest("hex");
      const [receipt] = await tx("core_inbox_events").insert({ ...key, payload_digest: digest })
        .onConflict(["sender_service", "event_id"]).ignore().returning("id");
      if (!receipt) {
        const existing = await tx("core_inbox_events").where(key).first();
        return existing.payload_digest === digest ? existing.response_status : 409;
      }
      const event = simulatedPaymentEventSchema.parse(payload);
      if (event.type === "payment_attempt_result" && !applyPaymentResult) {
        throw new Error("Payment event disposition unavailable");
      }
      const outcome = (event.type === "payment_compensation_result"
        ? await reconcileCompensationEvent(tx, event)
        : await applyPaymentResult(tx, event, requestId)) ?? 204;
      await tx("core_inbox_events").where({ id: receipt.id }).update({ response_status: outcome });
      return outcome;
    });

    if (status === 409) throw conflict();
    res.status(204).end();
  });

  return router;
}
