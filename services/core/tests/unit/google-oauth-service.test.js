import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { fullNameSchema } from "@cinema-booking-system/shared/schemas";
import {
  buildClearOAuthFlowCookieOptions,
  buildOAuthFlowCookieOptions,
  decryptPkceVerifier,
  deriveOAuthNonce,
  encryptPkceVerifier,
  isAuthoritativeGoogleEmail,
  sanitizeGoogleFullName,
} from "../../src/services/google-oauth-service.js";
import {
  parseEncryptionKey,
  sha256Hex,
} from "../../src/services/payload-crypto.js";

const FLOW_KEY = parseEncryptionKey(`g1:${"cd".repeat(32)}`);
const OTHER_KEY = parseEncryptionKey(`g2:${"ef".repeat(32)}`);

describe("Google OAuth pure domain helpers (EXT-04, BR-104, D2)", () => {
  it("derives deterministic HMAC nonces bound to flowId and stateHash without persisting plaintext nonce", () => {
    const flowId = randomUUID();
    const stateHash = sha256Hex("opaque-state-a");
    const nonceA = deriveOAuthNonce(FLOW_KEY, flowId, stateHash);
    const nonceB = deriveOAuthNonce(FLOW_KEY, flowId, stateHash);
    const nonceOtherState = deriveOAuthNonce(
      FLOW_KEY,
      flowId,
      sha256Hex("opaque-state-b"),
    );
    const nonceOtherFlow = deriveOAuthNonce(FLOW_KEY, randomUUID(), stateHash);
    const nonceOtherKey = deriveOAuthNonce(OTHER_KEY, flowId, stateHash);

    expect(nonceA).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(nonceA).toBe(nonceB);
    expect(nonceA).not.toBe(nonceOtherState);
    expect(nonceA).not.toBe(nonceOtherFlow);
    expect(nonceA).not.toBe(nonceOtherKey);
  });

  it("encrypts and decrypts ONLY pkceCodeVerifier with AES-256-GCM bound to AAD oauth_flow:<flowId>:<stateHash>", () => {
    const flowId = randomUUID();
    const stateHash = sha256Hex("state-pkce-1");
    const verifier = "pkce_verifier_secret_value_0123456789abcdefghijk";

    const ciphertext = encryptPkceVerifier(verifier, FLOW_KEY, flowId, stateHash);
    expect(Buffer.isBuffer(ciphertext)).toBe(true);
    expect(ciphertext.toString("utf8")).not.toContain(verifier);
    expect(ciphertext.toString("utf8")).not.toContain("nonce");

    const decrypted = decryptPkceVerifier(ciphertext, FLOW_KEY, flowId, stateHash);
    expect(decrypted).toBe(verifier);
  });

  it("rejects tampered PKCE ciphertext, wrong AAD (flowId/stateHash), or wrong key", () => {
    const flowId = randomUUID();
    const stateHash = sha256Hex("state-pkce-2");
    const ciphertext = encryptPkceVerifier(
      "verifier-secret-value-12345678901234567890123",
      FLOW_KEY,
      flowId,
      stateHash,
    );

    expect(() =>
      decryptPkceVerifier(ciphertext, OTHER_KEY, flowId, stateHash),
    ).toThrow();
    expect(() =>
      decryptPkceVerifier(ciphertext, FLOW_KEY, randomUUID(), stateHash),
    ).toThrow();
    expect(() =>
      decryptPkceVerifier(
        ciphertext,
        FLOW_KEY,
        flowId,
        sha256Hex("other-state"),
      ),
    ).toThrow();

    const parsed = JSON.parse(ciphertext.toString("utf8"));
    const tamperedBytes = Buffer.from(parsed.ciphertext, "base64");
    tamperedBytes[0] ^= 0xff;
    parsed.ciphertext = tamperedBytes.toString("base64");
    const tampered = Buffer.from(JSON.stringify(parsed), "utf8");
    expect(() =>
      decryptPkceVerifier(tampered, FLOW_KEY, flowId, stateHash),
    ).toThrow();
  });

  it("authorizes @gmail.com addresses under BR-104 Google email-authority rules", () => {
    expect(
      isAuthoritativeGoogleEmail({
        email: "customer.demo@gmail.com",
        hostedDomain: null,
      }),
    ).toBe(true);
    expect(
      isAuthoritativeGoogleEmail({
        email: "UPPER.CASE@GMAIL.COM",
        hostedDomain: undefined,
      }),
    ).toBe(true);
  });

  it("authorizes managed Google Workspace addresses only when hd strictly matches the email domain", () => {
    expect(
      isAuthoritativeGoogleEmail({
        email: "staff.member@acme-cinema.vn",
        hostedDomain: "acme-cinema.vn",
      }),
    ).toBe(true);
    expect(
      isAuthoritativeGoogleEmail({
        email: "user@Acme-Cinema.VN",
        hostedDomain: "  ACME-CINEMA.VN ",
      }),
    ).toBe(true);
    expect(
      isAuthoritativeGoogleEmail({
        email: "user@sub.acme-cinema.vn",
        hostedDomain: "acme-cinema.vn",
      }),
    ).toBe(false);
    expect(
      isAuthoritativeGoogleEmail({
        email: "user@other.vn",
        hostedDomain: "acme-cinema.vn",
      }),
    ).toBe(false);
  });

  it("rejects non-authoritative non-Gmail emails without matching hd under BR-104", () => {
    expect(
      isAuthoritativeGoogleEmail({
        email: "user@yahoo.com",
        hostedDomain: null,
      }),
    ).toBe(false);
    expect(
      isAuthoritativeGoogleEmail({
        email: "user@company.example",
        hostedDomain: "",
      }),
    ).toBe(false);
    expect(
      isAuthoritativeGoogleEmail({
        email: "user@googlemail.com",
        hostedDomain: null,
      }),
    ).toBe(false);
  });

  it("sanitizes Google display names removing control chars, clamping to 150 chars, and falling back safely", () => {
    expect(
      sanitizeGoogleFullName("  Nguyễn\u0007  Văn\tAn  ", "an@gmail.com"),
    ).toBe("Nguyễn Văn An");

    const longName = sanitizeGoogleFullName("Á".repeat(220), "a@gmail.com");
    expect(longName.length).toBeLessThanOrEqual(150);
    expect(fullNameSchema.safeParse(longName).success).toBe(true);

    const fromEmail = sanitizeGoogleFullName(
      "   \u0000\u001f  ",
      "minh.tran@gmail.com",
    );
    expect(fullNameSchema.safeParse(fromEmail).success).toBe(true);
    expect(fromEmail).toBe("minh.tran");

    const singleCharEmail = sanitizeGoogleFullName("A", "x@gmail.com");
    expect(fullNameSchema.safeParse(singleCharEmail).success).toBe(true);
    expect(singleCharEmail.length).toBeGreaterThanOrEqual(2);
  });

  it("builds strict google_oauth_flow cookie options matching SEC-02 / doc/api-design.md §4.5", () => {
    expect(buildOAuthFlowCookieOptions({ COOKIE_SECURE: true })).toEqual({
      httpOnly: true,
      sameSite: "strict",
      path: "/api/v1/auth",
      secure: true,
      maxAge: 10 * 60 * 1000,
    });

    const cleared = buildClearOAuthFlowCookieOptions({ COOKIE_SECURE: false });
    expect(cleared).toMatchObject({
      httpOnly: true,
      sameSite: "strict",
      path: "/api/v1/auth",
      secure: false,
      maxAge: 0,
    });
    expect(cleared.expires).toBeInstanceOf(Date);
    expect(cleared.expires.getTime()).toBe(0);
  });
});
