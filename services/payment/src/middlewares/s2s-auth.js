import { createHash, createPublicKey, timingSafeEqual } from "node:crypto";
import { jwtVerify } from "jose";
import {
  ERROR_CODES,
  S2S_CONTRACTS,
} from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";

/**
 * Load an Ed25519 public key from PEM or base64-encoded SPKI DER.
 * @param {string} rawKey
 */
export function loadEd25519PublicKey(rawKey) {
  const trimmed = rawKey.trim();
  const key = trimmed.includes("BEGIN PUBLIC KEY")
    ? createPublicKey(trimmed.replace(/\\n/g, "\n"))
    : createPublicKey({
        key: Buffer.from(trimmed, "base64"),
        format: "der",
        type: "spki",
      });
  if (key.asymmetricKeyType !== "ed25519") {
    throw new Error("Expected an Ed25519 public key");
  }
  return key;
}

function s2sUnauthorized(
  message = "Invalid service authentication credentials",
) {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.AUTH_UNAUTHORIZED,
    message,
    headers: { "WWW-Authenticate": "Bearer" },
  });
}

function hasRequiredScope(scopeClaim, requiredScope) {
  if (typeof scopeClaim === "string") {
    return scopeClaim.split(/\s+/).includes(requiredScope);
  }
  if (Array.isArray(scopeClaim)) {
    return scopeClaim.includes(requiredScope);
  }
  return false;
}

/**
 * Create SEC-07 dual-factor S2S auth middleware (constant-time X-API-Key + Ed25519 JWT + X-Request-Id).
 * Runs strictly BEFORE inbox deduplication per system-architecture.md §5.3–5.4.
 * @param {Pick<ReturnType<import("../config/env.js").parseEnv>, "CORE_PAYMENT_API_KEY_HASH" | "CORE_S2S_ED25519_PUBLIC_KEY">} config
 * @param {{ requiredScope?: string }} [options]
 * @returns {import("express").RequestHandler}
 */
export function createS2sAuthMiddleware(
  config,
  { requiredScope = S2S_CONTRACTS.PAYMENT_WRITE_SCOPE } = {},
) {
  const expectedApiKeyHash = Buffer.from(
    config.CORE_PAYMENT_API_KEY_HASH,
    "hex",
  );
  const publicKey = loadEd25519PublicKey(config.CORE_S2S_ED25519_PUBLIC_KEY);

  return async function s2sAuthMiddleware(req, _res, next) {
    try {
      const apiKeyHeader = req.headers["x-api-key"];
      const rawApiKey =
        typeof apiKeyHeader === "string" ? apiKeyHeader.trim() : "";
      if (!rawApiKey) {
        next(s2sUnauthorized());
        return;
      }

      const providedHash = createHash("sha256")
        .update(rawApiKey, "utf8")
        .digest();
      if (
        providedHash.length !== expectedApiKeyHash.length ||
        !timingSafeEqual(providedHash, expectedApiKeyHash)
      ) {
        next(s2sUnauthorized());
        return;
      }

      const authHeader = req.headers.authorization;
      if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
        next(s2sUnauthorized());
        return;
      }
      const token = authHeader.slice("Bearer ".length).trim();
      if (!token) {
        next(s2sUnauthorized());
        return;
      }

      let payload;
      try {
        const verified = await jwtVerify(token, publicKey, {
          algorithms: ["EdDSA"],
          issuer: S2S_CONTRACTS.CORE_SERVICE_ISSUER,
          audience: S2S_CONTRACTS.PAYMENT_SERVICE_AUDIENCE,
          requiredClaims: ["iss", "aud", "iat", "exp"],
        });
        payload = verified.payload;
      } catch {
        next(s2sUnauthorized());
        return;
      }

      const iat = typeof payload.iat === "number" ? payload.iat : 0;
      const exp = typeof payload.exp === "number" ? payload.exp : 0;
      if (
        iat > Math.floor(Date.now() / 1000) ||
        exp <= iat ||
        exp - iat > S2S_CONTRACTS.MAX_JWT_TTL_SECONDS
      ) {
        next(s2sUnauthorized());
        return;
      }

      if (!hasRequiredScope(payload.scope, requiredScope)) {
        next(
          new AppError({
            statusCode: 403,
            code: ERROR_CODES.AUTH_FORBIDDEN,
            message: "Service token lacks required scope",
          }),
        );
        return;
      }

      const rawReqId = req.headers["x-request-id"];
      if (typeof rawReqId !== "string" || rawReqId.trim().length === 0) {
        next(
          new AppError({
            statusCode: 400,
            code: ERROR_CODES.BAD_REQUEST,
            message: "Missing required X-Request-Id header",
          }),
        );
        return;
      }

      /** @type {any} */ (req).s2s = Object.freeze({
        senderService: String(payload.iss),
        scope: payload.scope,
        jti: typeof payload.jti === "string" ? payload.jti : null,
      });

      next();
    } catch (err) {
      next(err);
    }
  };
}
