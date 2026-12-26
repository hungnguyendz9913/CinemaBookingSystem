import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from "node:crypto";

const ENCRYPTION_KEY_REGEX = /^(?:([A-Za-z0-9_-]+):)?([0-9a-fA-F]{64})$/;
const GCM_IV_BYTES = 12;

/**
 * Parse a 256-bit hex encryption key with optional `<keyId>:` prefix.
 * @param {string} rawKey
 * @returns {{ keyId: string, key: Buffer }}
 */
export function parseEncryptionKey(rawKey) {
  if (typeof rawKey !== "string") {
    throw new Error("Encryption key must be a string");
  }
  const match = ENCRYPTION_KEY_REGEX.exec(rawKey.trim());
  if (!match) {
    throw new Error(
      "Encryption key must be 64 hex characters with optional '<keyId>:' prefix",
    );
  }
  const [, prefix, hex] = match;
  return {
    keyId: prefix || "default",
    key: Buffer.from(hex, "hex"),
  };
}

/**
 * Encrypt a JSON-serializable secret object with AES-256-GCM and optional AAD.
 * @param {Record<string, unknown>} secret
 * @param {{ keyId: string, key: Buffer }} keySpec
 * @param {string} [aad]
 */
export function encryptOutboxSecret(secret, keySpec, aad) {
  const iv = randomBytes(GCM_IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", keySpec.key, iv);
  if (typeof aad === "string" && aad.length > 0) {
    cipher.setAAD(Buffer.from(aad, "utf8"));
  }
  const plaintext = Buffer.from(JSON.stringify(secret), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    alg: "aes-256-gcm",
    keyId: keySpec.keyId,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: encrypted.toString("base64"),
  };
}

/**
 * Decrypt an AES-256-GCM outbox secret envelope verifying keyId, tag, and optional AAD.
 * @param {{ alg: string, keyId: string, iv: string, tag: string, ciphertext: string } | null | undefined} envelope
 * @param {{ keyId: string, key: Buffer }} keySpec
 * @param {string} [aad]
 * @returns {any}
 */
export function decryptOutboxSecret(envelope, keySpec, aad) {
  if (!envelope || typeof envelope !== "object") {
    throw new Error("Missing encrypted outbox payload");
  }
  if (envelope.alg !== "aes-256-gcm") {
    throw new Error(`Unsupported encryption algorithm: ${envelope.alg}`);
  }
  if (envelope.keyId !== keySpec.keyId) {
    throw new Error(`Encryption keyId mismatch: ${envelope.keyId}`);
  }

  const iv = Buffer.from(envelope.iv, "base64");
  const tag = Buffer.from(envelope.tag, "base64");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64");

  const decipher = createDecipheriv("aes-256-gcm", keySpec.key, iv);
  decipher.setAuthTag(tag);
  if (typeof aad === "string" && aad.length > 0) {
    decipher.setAAD(Buffer.from(aad, "utf8"));
  }

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return JSON.parse(decrypted.toString("utf8"));
}

/**
 * Scrub encrypted sensitive fields from an outbox JSONB payload while keeping metadata & digest.
 * @param {Record<string, any>} payload
 * @param {string} reason
 * @returns {Record<string, any>}
 */
export function scrubOutboxPayload(payload, reason) {
  const base = payload && typeof payload === "object" ? { ...payload } : {};
  return {
    ...base,
    encrypted: null,
    scrubbedAt: new Date().toISOString(),
    scrubReason: reason,
  };
}

/**
 * Generate a 256-bit CSPRNG URL-safe single-use verification token.
 * @returns {string}
 */
export function generateVerificationToken() {
  return randomBytes(32).toString("base64url");
}

/**
 * Compute lowercase hex SHA-256 digest.
 * @param {string} value
 * @returns {string}
 */
export function sha256Hex(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Compute lowercase hex HMAC-SHA256 digest.
 * @param {string} key
 * @param {string} value
 * @returns {string}
 */
export function hmacSha256Hex(key, value) {
  return createHmac("sha256", key).update(value, "utf8").digest("hex");
}

/**
 * Recursively sort plain object keys for deterministic JSON serialization across template types.
 * @param {unknown} value
 * @returns {unknown}
 */
function canonicalizeValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (value && typeof value === "object") {
    /** @type {Record<string, unknown>} */
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = canonicalizeValue(/** @type {Record<string, unknown>} */ (value)[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * Compute a deterministic canonical SHA-256 payload digest for notification job idempotency.
 * @param {{
 *   deliveryId: string,
 *   templateType: string,
 *   recipientEmail: string,
 *   userId?: string | null,
 *   sendBefore: string,
 *   data: Record<string, unknown>,
 * }} jobRequest
 * @returns {string}
 */
export function computeCanonicalPayloadDigest(jobRequest) {
  const canonical = JSON.stringify({
    deliveryId: jobRequest.deliveryId,
    templateType: jobRequest.templateType,
    recipientEmail: jobRequest.recipientEmail.trim().toLowerCase(),
    userId: jobRequest.userId ?? null,
    sendBefore: new Date(jobRequest.sendBefore).toISOString(),
    data: canonicalizeValue(jobRequest.data),
  });
  return sha256Hex(canonical);
}
