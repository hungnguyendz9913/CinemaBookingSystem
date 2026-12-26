import { describe, expect, it } from "vitest";
import { ERROR_CODE_LIST, ERROR_CODES } from "../src/contracts/index.js";
import {
  errorEnvelopeSchema,
  googleAccountStatusSchema,
  googleAuthorizationResponseSchema,
  googleCallbackRequestSchema,
  googleCallbackResponseSchema,
  googleLinkStartRequestSchema,
  googleOAuthConfigResponseSchema,
  googleSignInStartRequestSchema,
} from "../src/schemas/index.js";

const SAMPLE_SESSION = {
  accessToken: "eyJhbGciOiJIUzI1NiJ9.payload.signature",
  expiresInSeconds: 900,
  user: {
    id: "00000000-0000-4000-8000-000000000001",
    email: "an.nguyen@gmail.com",
    fullName: "Nguyễn An",
    role: "customer",
    cinemaClusterId: null,
    hasLocalPassword: false,
  },
};

describe("Google OAuth contracts and schemas (EXT-04)", () => {
  it("exports all five AUTH_OAUTH_* error codes in ERROR_CODES, ERROR_CODE_LIST, and errorEnvelopeSchema", () => {
    const expectedCodes = [
      "AUTH_OAUTH_INVALID",
      "AUTH_OAUTH_CANCELLED",
      "AUTH_OAUTH_INELIGIBLE",
      "AUTH_OAUTH_LINK_CONFLICT",
      "AUTH_OAUTH_UNAVAILABLE",
    ];

    for (const code of expectedCodes) {
      expect(ERROR_CODES[code]).toBe(code);
      expect(ERROR_CODE_LIST).toContain(code);
      expect(
        errorEnvelopeSchema.safeParse({
          code,
          message: "Thông báo lỗi an toàn",
          requestId: "req-123",
        }).success,
      ).toBe(true);
    }
  });

  it("validates OAU-00 googleOAuthConfigResponseSchema strictly", () => {
    expect(googleOAuthConfigResponseSchema.parse({ enabled: true })).toEqual({
      enabled: true,
    });
    expect(googleOAuthConfigResponseSchema.parse({ enabled: false })).toEqual({
      enabled: false,
    });
    expect(
      googleOAuthConfigResponseSchema.safeParse({
        enabled: true,
        clientId: "should-never-be-exposed",
      }).success,
    ).toBe(false);
    expect(googleOAuthConfigResponseSchema.safeParse({}).success).toBe(false);
  });

  it("validates OAU-01 googleSignInStartRequestSchema as a strict empty object", () => {
    expect(googleSignInStartRequestSchema.parse({})).toEqual({});
    expect(
      googleSignInStartRequestSchema.safeParse({
        returnTo: "/account/profile",
      }).success,
    ).toBe(false);
    expect(
      googleSignInStartRequestSchema.safeParse({ extra: true }).success,
    ).toBe(false);
  });

  it("validates OAU-02 googleLinkStartRequestSchema enforcing untrimmed 1-72 UTF-8 byte currentPassword", () => {
    expect(
      googleLinkStartRequestSchema.parse({
        currentPassword: "  MyPass123!  ",
      }),
    ).toEqual({ currentPassword: "  MyPass123!  " });
    expect(
      googleLinkStartRequestSchema.safeParse({ currentPassword: "" }).success,
    ).toBe(false);
    expect(
      googleLinkStartRequestSchema.safeParse({
        currentPassword: "a".repeat(73),
      }).success,
    ).toBe(false);
    expect(
      googleLinkStartRequestSchema.safeParse({
        currentPassword: "MyPass123!",
        userId: "00000000-0000-4000-8000-000000000001",
      }).success,
    ).toBe(false);
  });

  it("validates OAU-01/OAU-02 googleAuthorizationResponseSchema with valid URL and rejects extra fields", () => {
    const url =
      "https://accounts.google.com/o/oauth2/v2/auth?client_id=abc&state=xyz&code_challenge_method=S256";
    expect(
      googleAuthorizationResponseSchema.parse({
        authorizationUrl: url,
      }),
    ).toEqual({ authorizationUrl: url });
    expect(
      googleAuthorizationResponseSchema.safeParse({
        authorizationUrl: "not-a-url",
      }).success,
    ).toBe(false);
    expect(
      googleAuthorizationResponseSchema.safeParse({
        authorizationUrl: url,
        state: "should-not-leak",
      }).success,
    ).toBe(false);
  });

  it("validates OAU-03 googleCallbackRequestSchema for { state, code } and { state, error } branches", () => {
    expect(
      googleCallbackRequestSchema.parse({
        state: "opaque-state-value-123",
        code: "4/0AeanS0-code-value",
      }),
    ).toEqual({
      state: "opaque-state-value-123",
      code: "4/0AeanS0-code-value",
    });
    expect(
      googleCallbackRequestSchema.parse({
        state: "opaque-state-value-123",
        error: "access_denied",
      }),
    ).toEqual({
      state: "opaque-state-value-123",
      error: "access_denied",
    });
    expect(
      googleCallbackRequestSchema.parse({
        state: "opaque-state-value-123",
        code: "4/0AeanS0-code-value",
        iss: "https://accounts.google.com",
      }),
    ).toEqual({
      state: "opaque-state-value-123",
      code: "4/0AeanS0-code-value",
      iss: "https://accounts.google.com",
    });
    expect(
      googleCallbackRequestSchema.parse({
        state: "opaque-state-value-123",
        error: "access_denied",
        iss: "https://accounts.google.com",
      }),
    ).toEqual({
      state: "opaque-state-value-123",
      error: "access_denied",
      iss: "https://accounts.google.com",
    });
  });

  it("rejects mixed, missing, blank, or unknown-field payloads on googleCallbackRequestSchema", () => {
    expect(
      googleCallbackRequestSchema.safeParse({
        state: "state-1",
        code: "code-1",
        error: "access_denied",
      }).success,
    ).toBe(false);
    expect(
      googleCallbackRequestSchema.safeParse({ state: "state-1" }).success,
    ).toBe(false);
    expect(
      googleCallbackRequestSchema.safeParse({ code: "code-1" }).success,
    ).toBe(false);
    expect(
      googleCallbackRequestSchema.safeParse({
        state: "   ",
        code: "code-1",
      }).success,
    ).toBe(false);
    expect(
      googleCallbackRequestSchema.safeParse({
        state: "state-1",
        code: "code-1",
        returnTo: "/evil",
      }).success,
    ).toBe(false);
    expect(
      googleCallbackRequestSchema.safeParse({
        state: "state-1",
        error: "access_denied",
        errorDescription: "extra",
      }).success,
    ).toBe(false);
  });

  it("validates OAU-03 googleCallbackResponseSchema for sign_in and link discriminated branches", () => {
    expect(
      googleCallbackResponseSchema.parse({
        purpose: "sign_in",
        session: SAMPLE_SESSION,
      }),
    ).toEqual({
      purpose: "sign_in",
      session: SAMPLE_SESSION,
    });
    expect(
      googleCallbackResponseSchema.parse({
        purpose: "link",
        linked: true,
        provider: "google",
        linkedAt: "2026-12-26T10:30:00Z",
      }),
    ).toEqual({
      purpose: "link",
      linked: true,
      provider: "google",
      linkedAt: "2026-12-26T10:30:00Z",
    });
    expect(
      googleCallbackResponseSchema.safeParse({
        purpose: "link",
        linked: true,
        provider: "facebook",
        linkedAt: "2026-12-26T10:30:00Z",
      }).success,
    ).toBe(false);
    expect(
      googleCallbackResponseSchema.safeParse({
        purpose: "sign_in",
        session: SAMPLE_SESSION,
        idToken: "must-never-expose",
      }).success,
    ).toBe(false);
  });

  it("validates googleAccountStatusSchema consistency and forbids provider_subject exposure", () => {
    expect(
      googleAccountStatusSchema.parse({
        linked: false,
        linkedAt: null,
        canLink: true,
      }),
    ).toEqual({
      linked: false,
      linkedAt: null,
      canLink: true,
    });
    expect(
      googleAccountStatusSchema.parse({
        linked: true,
        linkedAt: "2026-12-26T10:30:00Z",
        canLink: false,
      }),
    ).toEqual({
      linked: true,
      linkedAt: "2026-12-26T10:30:00Z",
      canLink: false,
    });
    expect(
      googleAccountStatusSchema.safeParse({
        linked: true,
        linkedAt: null,
        canLink: false,
      }).success,
    ).toBe(false);
    expect(
      googleAccountStatusSchema.safeParse({
        linked: true,
        linkedAt: "2026-12-26T10:30:00Z",
        canLink: true,
      }).success,
    ).toBe(false);
    expect(
      googleAccountStatusSchema.safeParse({
        linked: true,
        linkedAt: "2026-12-26T10:30:00Z",
        canLink: false,
        providerSubject: "google-sub-123",
      }).success,
    ).toBe(false);
  });
});
