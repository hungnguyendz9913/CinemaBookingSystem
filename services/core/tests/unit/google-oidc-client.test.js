import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { createGoogleOidcClient } from "../../src/services/google-oidc-client.js";

const ISSUER = "https://accounts.google.com";
const CLIENT_ID = "test-google-client-id.apps.googleusercontent.com";
const CLIENT_SECRET = "test-google-client-secret-value";
const CALLBACK_URL = "http://localhost:3000/auth/google/callback";

/** @type {Awaited<ReturnType<typeof generateKeyPair>>} */
let issuerKeys;
/** @type {Awaited<ReturnType<typeof generateKeyPair>>} */
let attackerKeys;
/** @type {import("jose").JWK} */
let issuerPublicJwk;

beforeAll(async () => {
  issuerKeys = await generateKeyPair("RS256");
  attackerKeys = await generateKeyPair("RS256");
  issuerPublicJwk = {
    ...(await exportJWK(issuerKeys.publicKey)),
    kid: "google-test-kid-1",
    alg: "RS256",
    use: "sig",
  };
});

async function signIdToken(
  claims,
  {
    privateKey = issuerKeys.privateKey,
    kid = "google-test-kid-1",
    expiresIn = "5m",
  } = {},
) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid })
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(privateKey);
}

/**
 * In-memory OIDC provider fetch stub exercising real openid-client v6 discovery,
 * PKCE token exchange, JWKS signature validation, and claim verification.
 * @param {{
 *   issuer?: string,
 *   authorizationResponseIssSupported?: boolean,
 *   tokenHandler?: (url: string, options: any) => Response | Promise<Response>,
 *   discoveryHandler?: (url: string, options: any) => Response | Promise<Response>,
 * }} [opts]
 */
function createMockOidcFetch({
  issuer = ISSUER,
  authorizationResponseIssSupported = false,
  tokenHandler,
  discoveryHandler,
} = {}) {
  return async (url, options) => {
    const target = typeof url === "string" ? url : url.toString();

    if (target === `${issuer}/.well-known/openid-configuration`) {
      if (discoveryHandler) return discoveryHandler(target, options);
      return new Response(
        JSON.stringify({
          issuer,
          authorization_endpoint: `${issuer}/o/oauth2/v2/auth`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          response_types_supported: ["code"],
          subject_types_supported: ["public"],
          id_token_signing_alg_values_supported: ["RS256"],
          code_challenge_methods_supported: ["S256"],
          ...(authorizationResponseIssSupported
            ? { authorization_response_iss_parameter_supported: true }
            : {}),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    if (target === `${issuer}/jwks`) {
      return new Response(JSON.stringify({ keys: [issuerPublicJwk] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (target === `${issuer}/token`) {
      if (tokenHandler) return tokenHandler(target, options);
      throw new Error("No tokenHandler provided");
    }

    return new Response("Not Found", { status: 404 });
  };
}

function makeConfig(overrides = {}) {
  return {
    NODE_ENV: "test",
    GOOGLE_OAUTH_ENABLED: true,
    GOOGLE_CLIENT_ID: CLIENT_ID,
    GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
    GOOGLE_CALLBACK_URL: CALLBACK_URL,
    GOOGLE_OIDC_ISSUER: ISSUER,
    GOOGLE_OIDC_TIMEOUT_MS: 5000,
    ...overrides,
  };
}

describe("Google OIDC client adapter (EXT-04, QAS-22, QAS-23)", () => {
  it("generates PKCE S256 verifier and authorization URL with required OIDC parameters", async () => {
    const client = createGoogleOidcClient({
      config: makeConfig(),
      fetchImpl: createMockOidcFetch(),
    });

    const result = await client.buildAuthorizationRequest({
      state: "opaque-state-123",
      nonce: "deterministic-nonce-456",
    });

    expect(result.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    const parsed = new URL(result.authorizationUrl);
    expect(parsed.origin + parsed.pathname).toBe(
      `${ISSUER}/o/oauth2/v2/auth`,
    );
    expect(parsed.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(parsed.searchParams.get("redirect_uri")).toBe(CALLBACK_URL);
    expect(parsed.searchParams.get("response_type")).toBe("code");
    expect(parsed.searchParams.get("scope")).toContain("openid");
    expect(parsed.searchParams.get("scope")).toContain("email");
    expect(parsed.searchParams.get("scope")).toContain("profile");
    expect(parsed.searchParams.get("code_challenge_method")).toBe("S256");
    expect(parsed.searchParams.get("code_challenge")).toBeTruthy();
    expect(parsed.searchParams.get("state")).toBe("opaque-state-123");
    expect(parsed.searchParams.get("nonce")).toBe("deterministic-nonce-456");
  });

  it("exchanges authorization code with PKCE verifier and returns verified identity claims without provider tokens", async () => {
    const idToken = await signIdToken({
      iss: ISSUER,
      aud: CLIENT_ID,
      sub: "google-sub-valid-001",
      nonce: "expected-nonce-1",
      email: "  An.Nguyen@Gmail.COM  ",
      email_verified: true,
      name: "Nguyễn An",
      hd: "gmail.com",
    });

    const client = createGoogleOidcClient({
      config: makeConfig(),
      fetchImpl: createMockOidcFetch({
        tokenHandler: () =>
          new Response(
            JSON.stringify({
              access_token: "google-access-token-must-be-discarded",
              refresh_token: "google-refresh-token-must-be-discarded",
              token_type: "Bearer",
              expires_in: 3600,
              id_token: idToken,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      }),
    });

    const identity = await client.exchangeCodeAndVerify({
      code: "auth-code-123",
      state: "state-123",
      codeVerifier: "a".repeat(43),
      expectedNonce: "expected-nonce-1",
    });

    expect(identity).toEqual({
      subject: "google-sub-valid-001",
      email: "an.nguyen@gmail.com",
      emailVerified: true,
      fullName: "Nguyễn An",
      hostedDomain: "gmail.com",
    });
    expect("accessToken" in identity).toBe(false);
    expect("refreshToken" in identity).toBe(false);
    expect("idToken" in identity).toBe(false);
  });

  it("enforces RFC 9207 iss parameter when discovery advertises authorization_response_iss_parameter_supported", async () => {
    const idToken = await signIdToken({
      iss: ISSUER,
      aud: CLIENT_ID,
      sub: "google-sub-rfc9207",
      nonce: "expected-nonce-iss",
      email: "rfc9207@gmail.com",
      email_verified: true,
      name: "RFC 9207 User",
    });

    const client = createGoogleOidcClient({
      config: makeConfig(),
      fetchImpl: createMockOidcFetch({
        authorizationResponseIssSupported: true,
        tokenHandler: () =>
          new Response(
            JSON.stringify({
              access_token: "at",
              token_type: "Bearer",
              id_token: idToken,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      }),
    });

    const identity = await client.exchangeCodeAndVerify({
      code: "auth-code-iss",
      state: "state-iss",
      iss: ISSUER,
      codeVerifier: "a".repeat(43),
      expectedNonce: "expected-nonce-iss",
    });
    expect(identity.subject).toBe("google-sub-rfc9207");

    await expect(
      client.exchangeCodeAndVerify({
        code: "auth-code-iss",
        state: "state-iss",
        codeVerifier: "a".repeat(43),
        expectedNonce: "expected-nonce-iss",
      }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_OAUTH_INVALID,
    });

    await expect(
      client.exchangeCodeAndVerify({
        code: "auth-code-iss",
        state: "state-iss",
        iss: "https://evil.example.com",
        codeVerifier: "a".repeat(43),
        expectedNonce: "expected-nonce-iss",
      }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_OAUTH_INVALID,
    });
  });

  it("rejects ID token with forged/invalid JWS signature against JWKS as 401 AUTH_OAUTH_INVALID", async () => {
    const badSigToken = await signIdToken(
      {
        iss: ISSUER,
        aud: CLIENT_ID,
        sub: "google-sub-bad-sig",
        nonce: "nonce-sig",
        email: "an@gmail.com",
        email_verified: true,
      },
      { privateKey: attackerKeys.privateKey },
    );

    const client = createGoogleOidcClient({
      config: makeConfig(),
      fetchImpl: createMockOidcFetch({
        tokenHandler: () =>
          new Response(
            JSON.stringify({
              access_token: "at",
              token_type: "Bearer",
              id_token: badSigToken,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      }),
    });

    await expect(
      client.exchangeCodeAndVerify({
        code: "code-1",
        state: "state-1",
        codeVerifier: "a".repeat(43),
        expectedNonce: "nonce-sig",
      }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_OAUTH_INVALID,
    });
  });

  it("rejects ID token with wrong issuer, wrong audience, expired exp, or mismatched nonce as 401 AUTH_OAUTH_INVALID", async () => {
    const badCases = [
      {
        label: "wrong issuer",
        claims: {
          iss: "https://evil.example.com",
          aud: CLIENT_ID,
          sub: "s1",
          nonce: "n1",
          email: "a@gmail.com",
          email_verified: true,
        },
        expiresIn: "5m",
      },
      {
        label: "wrong audience",
        claims: {
          iss: ISSUER,
          aud: "other-client-id",
          sub: "s2",
          nonce: "n1",
          email: "a@gmail.com",
          email_verified: true,
        },
        expiresIn: "5m",
      },
      {
        label: "expired exp",
        claims: {
          iss: ISSUER,
          aud: CLIENT_ID,
          sub: "s3",
          nonce: "n1",
          email: "a@gmail.com",
          email_verified: true,
        },
        expiresIn: "-10m",
      },
      {
        label: "mismatched nonce",
        claims: {
          iss: ISSUER,
          aud: CLIENT_ID,
          sub: "s4",
          nonce: "different-nonce",
          email: "a@gmail.com",
          email_verified: true,
        },
        expiresIn: "5m",
      },
    ];

    for (const testCase of badCases) {
      const idToken = await signIdToken(testCase.claims, {
        expiresIn: testCase.expiresIn,
      });
      const client = createGoogleOidcClient({
        config: makeConfig(),
        fetchImpl: createMockOidcFetch({
          tokenHandler: () =>
            new Response(
              JSON.stringify({
                access_token: "at",
                token_type: "Bearer",
                id_token: idToken,
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            ),
        }),
      });

      await expect(
        client.exchangeCodeAndVerify({
          code: "code-1",
          state: "state-1",
          codeVerifier: "a".repeat(43),
          expectedNonce: "n1",
        }),
        testCase.label,
      ).rejects.toMatchObject({
        statusCode: 401,
        code: ERROR_CODES.AUTH_OAUTH_INVALID,
      });
    }
  });

  it("rejects ID token when email_verified is false, string 'true', or missing (strict boolean check)", async () => {
    for (const emailVerified of [false, "true", 1, undefined]) {
      const claims = {
        iss: ISSUER,
        aud: CLIENT_ID,
        sub: "sub-unverified",
        nonce: "n-ev",
        email: "unverified@gmail.com",
        ...(emailVerified !== undefined ? { email_verified: emailVerified } : {}),
      };
      const idToken = await signIdToken(claims);
      const client = createGoogleOidcClient({
        config: makeConfig(),
        fetchImpl: createMockOidcFetch({
          tokenHandler: () =>
            new Response(
              JSON.stringify({
                access_token: "at",
                token_type: "Bearer",
                id_token: idToken,
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            ),
        }),
      });

      await expect(
        client.exchangeCodeAndVerify({
          code: "code-1",
          state: "state-1",
          codeVerifier: "a".repeat(43),
          expectedNonce: "n-ev",
        }),
      ).rejects.toMatchObject({
        statusCode: 401,
        code: ERROR_CODES.AUTH_OAUTH_INVALID,
      });
    }
  });

  it("permits http:// stub issuer in non-production via allowInsecureRequests and rejects http:// in production", async () => {
    const httpIssuer = "http://google-oidc-stub:4099";
    const devClient = createGoogleOidcClient({
      config: makeConfig({
        NODE_ENV: "test",
        GOOGLE_OIDC_ISSUER: httpIssuer,
      }),
      fetchImpl: createMockOidcFetch({ issuer: httpIssuer }),
    });
    const devReq = await devClient.buildAuthorizationRequest({
      state: "s-http",
      nonce: "n-http",
    });
    expect(devReq.authorizationUrl).toContain(
      "http://google-oidc-stub:4099/o/oauth2/v2/auth",
    );

    expect(() =>
      createGoogleOidcClient({
        config: makeConfig({
          NODE_ENV: "production",
          GOOGLE_OIDC_ISSUER: httpIssuer,
        }),
        fetchImpl: createMockOidcFetch({ issuer: httpIssuer }),
      }),
    ).toThrow(/https:\/\/accounts\.google\.com/i);
  });

  it("maps discovery timeout or network failure to 503 AUTH_OAUTH_UNAVAILABLE without leaking secrets", async () => {
    const client = createGoogleOidcClient({
      config: makeConfig({ GOOGLE_OIDC_TIMEOUT_MS: 50 }),
      fetchImpl: createMockOidcFetch({
        discoveryHandler: async (_url, options) =>
          new Promise((_resolve, reject) => {
            options?.signal?.addEventListener("abort", () => {
              const err = new Error(`aborted ${CLIENT_SECRET}`);
              err.name = "AbortError";
              reject(err);
            });
          }),
      }),
    });

    let thrown;
    try {
      await client.buildAuthorizationRequest({ state: "s-t", nonce: "n-t" });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toMatchObject({
      statusCode: 503,
      code: ERROR_CODES.AUTH_OAUTH_UNAVAILABLE,
    });
    expect(thrown.message).not.toContain(CLIENT_SECRET);
  });

  it("maps token endpoint 5xx outage to 503 AUTH_OAUTH_UNAVAILABLE and 400 invalid_grant to 401 AUTH_OAUTH_INVALID", async () => {
    const outageClient = createGoogleOidcClient({
      config: makeConfig(),
      fetchImpl: createMockOidcFetch({
        tokenHandler: () =>
          new Response("Upstream gateway error", { status: 502 }),
      }),
    });
    await expect(
      outageClient.exchangeCodeAndVerify({
        code: "code-1",
        state: "state-1",
        codeVerifier: "a".repeat(43),
        expectedNonce: "n-1",
      }),
    ).rejects.toMatchObject({
      statusCode: 503,
      code: ERROR_CODES.AUTH_OAUTH_UNAVAILABLE,
    });

    const invalidGrantClient = createGoogleOidcClient({
      config: makeConfig(),
      fetchImpl: createMockOidcFetch({
        tokenHandler: () =>
          new Response(
            JSON.stringify({
              error: "invalid_grant",
              error_description: "Malformed auth code",
            }),
            { status: 400, headers: { "content-type": "application/json" } },
          ),
      }),
    });
    await expect(
      invalidGrantClient.exchangeCodeAndVerify({
        code: "bad-code",
        state: "state-1",
        codeVerifier: "a".repeat(43),
        expectedNonce: "n-1",
      }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_OAUTH_INVALID,
    });
  });
});
