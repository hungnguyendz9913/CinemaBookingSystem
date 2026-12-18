import { describe, expect, it } from "vitest";
import {
  computePayloadDigest,
  decryptPayloadFromBytes,
  encryptPayloadToBytes,
  parseEncryptionKey,
} from "../../src/services/payload-crypto.js";

describe("Notification AES-256-GCM payload-crypto unit tests", () => {
  const keyWithId = `notif-k1:${"ab".repeat(32)}`;
  const keyWithoutId = "cd".repeat(32);

  it("parses encryption keys with and without keyId prefix and rejects malformed keys", () => {
    const withId = parseEncryptionKey(keyWithId);
    expect(withId.keyId).toBe("notif-k1");
    expect(withId.key).toHaveLength(32);

    const noId = parseEncryptionKey(keyWithoutId);
    expect(noId.keyId).toBe("default");
    expect(noId.key).toHaveLength(32);

    expect(() => parseEncryptionKey("not-hex")).toThrow();
    expect(() => parseEncryptionKey("k1:1234")).toThrow();
  });

  it("encrypts sensitive job payload to BYTEA Buffer omitting plaintext secrets", () => {
    const keySpec = parseEncryptionKey(keyWithId);
    const payload = {
      recipientEmail: "customer@example.com",
      data: {
        fullName: "Nguyen Van A",
        verificationUrl: "http://localhost:3000/verify-email#token=top-secret-proof",
        expiresInHours: 24,
      },
    };

    const bytes = encryptPayloadToBytes(
      payload,
      keySpec,
      "11111111-1111-4111-8111-111111111111:email_verification",
    );
    expect(Buffer.isBuffer(bytes)).toBe(true);
    const serialized = bytes.toString("utf8");
    expect(serialized).toContain("aes-256-gcm");
    expect(serialized).toContain("notif-k1");
    expect(serialized).not.toContain("customer@example.com");
    expect(serialized).not.toContain("top-secret-proof");
    expect(serialized).not.toContain("Nguyen Van A");
  });

  it("decrypts BYTEA Buffer back to the exact payload object with matching key and AAD", () => {
    const keySpec = parseEncryptionKey(keyWithId);
    const aad = "22222222-2222-4222-8222-222222222222:email_verification";
    const payload = {
      recipientEmail: "alice@example.com",
      data: {
        fullName: "Alice <script>",
        verificationUrl: "http://localhost:3000/verify-email#token=abc123",
        expiresInHours: 24,
      },
    };

    const bytes = encryptPayloadToBytes(payload, keySpec, aad);
    expect(decryptPayloadFromBytes(bytes, keySpec, aad)).toEqual(payload);
  });

  it("rejects mismatched keyId or wrong 256-bit key on decrypt", () => {
    const keySpecA = parseEncryptionKey(keyWithId);
    const keySpecWrongId = parseEncryptionKey(`notif-k2:${"ab".repeat(32)}`);
    const keySpecWrongKey = parseEncryptionKey(`notif-k1:${"ef".repeat(32)}`);
    const bytes = encryptPayloadToBytes(
      { recipientEmail: "a@b.com", data: {} },
      keySpecA,
      "aad-1",
    );

    expect(() => decryptPayloadFromBytes(bytes, keySpecWrongId, "aad-1")).toThrow();
    expect(() => decryptPayloadFromBytes(bytes, keySpecWrongKey, "aad-1")).toThrow();
  });

  it("rejects tampered ciphertext or authentication tag", () => {
    const keySpec = parseEncryptionKey(keyWithId);
    const bytes = encryptPayloadToBytes(
      { recipientEmail: "a@b.com", data: {} },
      keySpec,
      "aad-1",
    );
    const parsed = JSON.parse(bytes.toString("utf8"));

    const tamperedCipher = Buffer.from(
      JSON.stringify({
        ...parsed,
        ciphertext: Buffer.from("corrupted").toString("base64"),
      }),
      "utf8",
    );
    expect(() => decryptPayloadFromBytes(tamperedCipher, keySpec, "aad-1")).toThrow();

    const tamperedTag = Buffer.from(
      JSON.stringify({
        ...parsed,
        tag: Buffer.alloc(16, 0).toString("base64"),
      }),
      "utf8",
    );
    expect(() => decryptPayloadFromBytes(tamperedTag, keySpec, "aad-1")).toThrow();
  });

  it("rejects decryption when AAD does not match (cross-job swap defense)", () => {
    const keySpec = parseEncryptionKey(keyWithId);
    const bytes = encryptPayloadToBytes(
      { recipientEmail: "a@b.com", data: {} },
      keySpec,
      "job-1:email_verification",
    );

    expect(() =>
      decryptPayloadFromBytes(bytes, keySpec, "job-2:email_verification"),
    ).toThrow();
  });

  it("rejects null, empty, or invalid JSON buffers cleanly", () => {
    const keySpec = parseEncryptionKey(keyWithId);
    expect(() => decryptPayloadFromBytes(null, keySpec, "aad")).toThrow();
    expect(() =>
      decryptPayloadFromBytes(Buffer.from(""), keySpec, "aad"),
    ).toThrow();
    expect(() =>
      decryptPayloadFromBytes(Buffer.from("{not-json"), keySpec, "aad"),
    ).toThrow();
  });

  it("computes deterministic canonical SHA-256 payload digest and detects payload conflicts", () => {
    const base = {
      deliveryId: "11111111-1111-4111-8111-111111111111",
      templateType: "email_verification",
      recipientEmail: "User@Example.COM",
      userId: "22222222-2222-4222-8222-222222222222",
      sendBefore: "2026-12-18T12:00:00Z",
      data: {
        fullName: "Alice",
        verificationUrl: "http://localhost:3000/verify-email#token=abc",
        expiresInHours: 24,
      },
    };
    const reordered = {
      data: {
        expiresInHours: 24,
        verificationUrl: "http://localhost:3000/verify-email#token=abc",
        fullName: "Alice",
      },
      sendBefore: "2026-12-18T12:00:00.000Z",
      userId: "22222222-2222-4222-8222-222222222222",
      recipientEmail: "user@example.com",
      templateType: "email_verification",
      deliveryId: "11111111-1111-4111-8111-111111111111",
    };
    const modified = {
      ...base,
      data: {
        ...base.data,
        verificationUrl: "http://localhost:3000/verify-email#token=different",
      },
    };

    const digest1 = computePayloadDigest(base);
    const digest2 = computePayloadDigest(reordered);
    const digest3 = computePayloadDigest(modified);

    expect(digest1).toMatch(/^[0-9a-f]{64}$/);
    expect(digest1).toBe(digest2);
    expect(digest1).not.toBe(digest3);
  });
});
