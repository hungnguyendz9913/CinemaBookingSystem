import { generateKeyPairSync } from "node:crypto";
import { jwtVerify } from "jose";
import { describe, expect, it } from "vitest";
import { S2S_CONTRACTS } from "@cinema-booking-system/shared/contracts";
import {
  computeCanonicalPayloadDigest,
  decryptOutboxSecret,
  encryptOutboxSecret,
  generateVerificationToken,
  hmacSha256Hex,
  parseEncryptionKey,
  scrubOutboxPayload,
  sha256Hex,
} from "../../src/services/payload-crypto.js";
import { signS2sToken } from "../../src/services/s2s-token.js";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const DER_PRIVATE_KEY = privateKey
  .export({ type: "pkcs8", format: "der" })
  .toString("base64");
const PEM_PRIVATE_KEY = privateKey
  .export({ type: "pkcs8", format: "pem" })
  .toString();

describe("Core payload-crypto & S2S Ed25519 token unit tests", () => {
  const keyWithId = `k1:${"ab".repeat(32)}`;
  const keyWithoutId = "cd".repeat(32);

  it("parses encryption keys with and without keyId prefix and rejects invalid keys", () => {
    const parsedWithId = parseEncryptionKey(keyWithId);
    expect(parsedWithId.keyId).toBe("k1");
    expect(parsedWithId.key).toHaveLength(32);

    const parsedDefault = parseEncryptionKey(keyWithoutId);
    expect(parsedDefault.keyId).toBe("default");
    expect(parsedDefault.key).toHaveLength(32);

    expect(() => parseEncryptionKey("short")).toThrow();
  });

  it("encrypts and decrypts sensitive outbox payloads using AES-256-GCM with keyId and AAD", () => {
    const keySpec = parseEncryptionKey(keyWithId);
    const secret = {
      recipientEmail: "guest@example.com",
      fullName: "Nguyen Van A",
      verificationUrl: "http://localhost:3000/verify-email#token=secret-proof",
    };
    const aad = "email_verification.requested:op-123";

    const encrypted = encryptOutboxSecret(secret, keySpec, aad);
    expect(encrypted.alg).toBe("aes-256-gcm");
    expect(encrypted.keyId).toBe("k1");
    expect(JSON.stringify(encrypted)).not.toContain("guest@example.com");
    expect(JSON.stringify(encrypted)).not.toContain("secret-proof");

    const decrypted = decryptOutboxSecret(encrypted, keySpec, aad);
    expect(decrypted).toEqual(secret);
  });

  it("rejects tampered ciphertext, wrong AAD, or mismatched keyId on decrypt", () => {
    const keySpec = parseEncryptionKey(keyWithId);
    const otherKey = parseEncryptionKey(`k2:${"ef".repeat(32)}`);
    const encrypted = encryptOutboxSecret(
      { recipientEmail: "a@b.com", fullName: "A", verificationUrl: "http://localhost:3000/verify-email#token=1" },
      keySpec,
      "aad-1",
    );

    expect(() => decryptOutboxSecret(encrypted, otherKey, "aad-1")).toThrow();
    expect(() => decryptOutboxSecret(encrypted, keySpec, "aad-wrong")).toThrow();

    const tampered = {
      ...encrypted,
      ciphertext: Buffer.from("tampered-bytes").toString("base64"),
    };
    expect(() => decryptOutboxSecret(tampered, keySpec, "aad-1")).toThrow();
  });

  it("scrubs sensitive encrypted data while preserving non-sensitive metadata and payloadDigest", () => {
    const keySpec = parseEncryptionKey(keyWithId);
    const encrypted = encryptOutboxSecret(
      {
        recipientEmail: "pii@example.com",
        fullName: "Secret Name",
        verificationUrl: "http://localhost:3000/verify-email#token=raw123",
      },
      keySpec,
    );
    const payload = {
      version: 1,
      templateType: "email_verification",
      userId: "11111111-1111-4111-8111-111111111111",
      sendBefore: "2026-12-18T00:00:00.000Z",
      expiresInHours: 24,
      payloadDigest: "a".repeat(64),
      encrypted,
    };

    const scrubbed = scrubOutboxPayload(payload, "superseded");
    expect(scrubbed.encrypted).toBeNull();
    expect(scrubbed.payloadDigest).toBe("a".repeat(64));
    expect(scrubbed.templateType).toBe("email_verification");
    expect(scrubbed.scrubReason).toBe("superseded");
    expect(typeof scrubbed.scrubbedAt).toBe("string");
    expect(JSON.stringify(scrubbed)).not.toContain(encrypted.ciphertext);
  });

  it("generates high-entropy URL-safe verification tokens and deterministic SHA-256 / HMAC-SHA256 digests", () => {
    const token1 = generateVerificationToken();
    const token2 = generateVerificationToken();
    expect(token1).not.toBe(token2);
    expect(token1.length).toBeGreaterThanOrEqual(40);
    expect(/^[A-Za-z0-9_-]+$/.test(token1)).toBe(true);

    expect(sha256Hex(token1)).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256Hex(token1)).toBe(sha256Hex(token1));

    const hmac1 = hmacSha256Hex("secret-key", "user@example.com");
    const hmac2 = hmacSha256Hex("other-key", "user@example.com");
    expect(hmac1).toMatch(/^[0-9a-f]{64}$/);
    expect(hmac1).not.toBe(hmac2);
  });

  it("computes deterministic canonical payload digest independent of property order", () => {
    const digestA = computeCanonicalPayloadDigest({
      deliveryId: "11111111-1111-4111-8111-111111111111",
      templateType: "email_verification",
      recipientEmail: "user@example.com",
      userId: "22222222-2222-4222-8222-222222222222",
      sendBefore: "2026-12-18T12:00:00.000Z",
      data: {
        fullName: "Alice",
        verificationUrl: "http://localhost:3000/verify-email#token=abc",
        expiresInHours: 24,
      },
    });
    const digestB = computeCanonicalPayloadDigest({
      sendBefore: "2026-12-18T12:00:00Z",
      data: {
        expiresInHours: 24,
        verificationUrl: "http://localhost:3000/verify-email#token=abc",
        fullName: "Alice",
      },
      userId: "22222222-2222-4222-8222-222222222222",
      recipientEmail: "user@example.com",
      templateType: "email_verification",
      deliveryId: "11111111-1111-4111-8111-111111111111",
    });
    expect(digestA).toBe(digestB);
  });

  it("signs valid Ed25519 S2S JWT from base64 DER private key with required SEC-07 claims", async () => {
    const token = await signS2sToken({
      config: {
        S2S_ED25519_KEY_ID: "core-s2s-v1",
        S2S_ED25519_PRIVATE_KEY: DER_PRIVATE_KEY,
      },
    });

    const { payload, protectedHeader } = await jwtVerify(token, publicKey, {
      algorithms: ["EdDSA"],
      issuer: S2S_CONTRACTS.CORE_SERVICE_ISSUER,
      audience: S2S_CONTRACTS.NOTIFICATION_SERVICE_AUDIENCE,
    });

    expect(protectedHeader.alg).toBe("EdDSA");
    expect(protectedHeader.kid).toBe("core-s2s-v1");
    expect(payload.scope).toBe(S2S_CONTRACTS.NOTIFICATION_WRITE_SCOPE);
    expect(typeof payload.jti).toBe("string");
    expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBeLessThanOrEqual(60);
    expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBeGreaterThan(0);
  });

  it("supports PEM private keys and rejects S2S TTL exceeding 60 seconds", async () => {
    const pemToken = await signS2sToken({
      config: {
        S2S_ED25519_KEY_ID: "core-s2s-pem",
        S2S_ED25519_PRIVATE_KEY: PEM_PRIVATE_KEY,
      },
      ttlSeconds: 45,
    });

    const { payload } = await jwtVerify(pemToken, publicKey, {
      algorithms: ["EdDSA"],
    });
    expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(45);

    await expect(
      signS2sToken({
        config: {
          S2S_ED25519_KEY_ID: "core-s2s-pem",
          S2S_ED25519_PRIVATE_KEY: PEM_PRIVATE_KEY,
        },
        ttlSeconds: 61,
      }),
    ).rejects.toThrow(/60/);
  });
});
