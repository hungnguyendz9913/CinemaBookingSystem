import { createPrivateKey, randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { S2S_CONTRACTS } from "@cinema-booking-system/shared/contracts";

/**
 * Parse an Ed25519 private key from PEM or base64-encoded PKCS#8 DER.
 * @param {string} rawKey
 */
export function loadEd25519PrivateKey(rawKey) {
  const trimmed = rawKey.trim();
  const key = trimmed.includes("BEGIN PRIVATE KEY")
    ? createPrivateKey(trimmed.replace(/\\n/g, "\n"))
    : createPrivateKey({
        key: Buffer.from(trimmed, "base64"),
        format: "der",
        type: "pkcs8",
      });
  if (key.asymmetricKeyType !== "ed25519") {
    throw new Error("Expected an Ed25519 private key");
  }
  return key;
}

/**
 * Sign a short-lived Ed25519 S2S JWT (exp - iat <= 60s) per SEC-07 & system-architecture.md §5.3.
 * @param {{
 *   config: { S2S_ED25519_KEY_ID: string, S2S_ED25519_PRIVATE_KEY: string },
 *   audience?: string,
 *   scope?: string,
 *   ttlSeconds?: number,
 *   nowEpochSeconds?: number,
 * }} params
 * @returns {Promise<string>}
 */
export async function signS2sToken({
  config,
  audience = S2S_CONTRACTS.NOTIFICATION_SERVICE_AUDIENCE,
  scope = S2S_CONTRACTS.NOTIFICATION_WRITE_SCOPE,
  ttlSeconds = S2S_CONTRACTS.MAX_JWT_TTL_SECONDS,
  nowEpochSeconds = Math.floor(Date.now() / 1000),
}) {
  if (
    !Number.isInteger(ttlSeconds) ||
    ttlSeconds <= 0 ||
    ttlSeconds > S2S_CONTRACTS.MAX_JWT_TTL_SECONDS
  ) {
    throw new Error(
      `S2S JWT ttlSeconds must be an integer between 1 and ${S2S_CONTRACTS.MAX_JWT_TTL_SECONDS}`,
    );
  }

  const privateKey = loadEd25519PrivateKey(config.S2S_ED25519_PRIVATE_KEY);

  return new SignJWT({ scope })
    .setProtectedHeader({
      alg: "EdDSA",
      kid: config.S2S_ED25519_KEY_ID,
      typ: "JWT",
    })
    .setIssuer(S2S_CONTRACTS.CORE_SERVICE_ISSUER)
    .setAudience(audience)
    .setJti(randomUUID())
    .setIssuedAt(nowEpochSeconds)
    .setExpirationTime(nowEpochSeconds + ttlSeconds)
    .sign(privateKey);
}
