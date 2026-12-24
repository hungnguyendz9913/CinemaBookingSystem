import {
  createCipheriv,
  createDecipheriv,
  createHash,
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
 * Encrypt sensitive notification job payload as AES-256-GCM JSON envelope stored in BYTEA.
 * @param {Record<string, unknown>} payload
 * @param {{ keyId: string, key: Buffer }} keySpec
 * @param {string} [aad]
 * @returns {Buffer}
 */
export function encryptPayloadToBytes(payload, keySpec, aad) {
  const iv = randomBytes(GCM_IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", keySpec.key, iv);
  if (typeof aad === "string" && aad.length > 0) {
    cipher.setAAD(Buffer.from(aad, "utf8"));
  }
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return Buffer.from(
    JSON.stringify({
      alg: "aes-256-gcm",
      keyId: keySpec.keyId,
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      ciphertext: encrypted.toString("base64"),
    }),
    "utf8",
  );
}

/**
 * Decrypt a BYTEA AES-256-GCM notification payload verifying keyId, auth tag, and AAD.
 * @param {Buffer | Uint8Array | null | undefined} rawBytes
 * @param {{ keyId: string, key: Buffer }} keySpec
 * @param {string} [aad]
 * @returns {any}
 */
export function decryptPayloadFromBytes(rawBytes, keySpec, aad) {
  if (!rawBytes || rawBytes.length === 0) {
    throw new Error("Missing notification payload ciphertext");
  }
  const buffer = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes);
  const envelope = JSON.parse(buffer.toString("utf8"));

  if (!envelope || typeof envelope !== "object") {
    throw new Error("Malformed notification payload envelope");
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
 * Recursively sort plain object keys for deterministic canonical JSON serialization.
 * Preserves array order and primitive values.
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
      sorted[key] = canonicalizeValue(
        /** @type {Record<string, unknown>} */ (value)[key],
      );
    }
    return sorted;
  }
  return value;
}

/**
 * Compute deterministic canonical SHA-256 hex digest for notification_inbox_events deduplication.
 * Preserves exact #20 email_verification digest parity while supporting all multi-template payloads.
 * @param {{
 *   deliveryId: string,
 *   templateType: string,
 *   recipientEmail: string,
 *   userId?: string | null,
 *   sendBefore: string,
 *   data: Record<string, unknown>
 * }} body
 * @returns {string}
 */
export function computePayloadDigest(body) {
  const canonical = JSON.stringify({
    deliveryId: body.deliveryId,
    templateType: body.templateType,
    recipientEmail: body.recipientEmail.trim().toLowerCase(),
    userId: body.userId ?? null,
    sendBefore: new Date(body.sendBefore).toISOString(),
    data: canonicalizeValue(body.data),
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}
