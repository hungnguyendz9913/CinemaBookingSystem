import * as client from "openid-client";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { emailSchema } from "@cinema-booking-system/shared/schemas";
import { AppError } from "../errors/app-error.js";

const DISCOVERY_CACHE_TTL_MS = 60 * 60 * 1000;
const PRODUCTION_GOOGLE_ISSUER = "https://accounts.google.com";

export const OAUTH_INVALID_MESSAGE =
  "Phiên xác thực Google không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.";

export const OAUTH_UNAVAILABLE_MESSAGE =
  "Đăng nhập hoặc liên kết bằng Google hiện tạm thời không khả dụng. Vui lòng thử lại sau hoặc dùng email và mật khẩu.";

function oauthInvalidError() {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.AUTH_OAUTH_INVALID,
    message: OAUTH_INVALID_MESSAGE,
  });
}

function oauthUnavailableError() {
  return new AppError({
    statusCode: 503,
    code: ERROR_CODES.AUTH_OAUTH_UNAVAILABLE,
    message: OAUTH_UNAVAILABLE_MESSAGE,
  });
}

/**
 * Determine whether an OIDC library / fetch error represents a transient upstream
 * outage, timeout, or network failure (`503`) rather than an invalid token/grant (`401`).
 * @param {any} err
 * @returns {boolean}
 */
function isUpstreamUnavailableError(err) {
  if (!err || typeof err !== "object") return false;
  if (typeof err.status === "number" && err.status >= 500) {
    return true;
  }
  const name = String(err.name ?? "");
  if (name === "AbortError" || name === "TimeoutError" || name === "TypeError") {
    return true;
  }
  const code = String(err.code ?? "");
  if (
    code === "OAUTH_TIMEOUT" ||
    code === "UND_ERR_CONNECT_TIMEOUT" ||
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "ETIMEDOUT" ||
    code === "ECONNRESET"
  ) {
    return true;
  }
  // openid-client wraps non-JSON 5xx responses as OAUTH_RESPONSE_IS_NOT_CONFORM
  // or ResponseBodyError with response/status attached.
  if (
    err.response &&
    typeof err.response.status === "number" &&
    err.response.status >= 500
  ) {
    return true;
  }
  if (err.cause && err.cause !== err) {
    return isUpstreamUnavailableError(err.cause);
  }
  return false;
}

/**
 * Thin adapter around `openid-client` v6 enforcing PKCE S256, non-repudiation JWKS
 * signature verification, strict `email_verified === true`, bounded timeouts, and
 * non-leaking error mapping (`AD-11`, `QAS-22`, `QAS-23`, `SEC-08`).
 *
 * @typedef {{
 *   buildAuthorizationRequest: (input: { state: string, nonce: string }) => Promise<{ codeVerifier: string, authorizationUrl: string }>,
 *   exchangeCodeAndVerify: (input: { code: string, state: string, iss?: string, codeVerifier: string, expectedNonce: string }) => Promise<{
 *     subject: string,
 *     email: string,
 *     emailVerified: true,
 *     fullName: string | null,
 *     hostedDomain: string | null,
 *   }>,
 * }} GoogleOidcClient
 *
 * @param {{
 *   config: {
 *     NODE_ENV: string,
 *     GOOGLE_OAUTH_ENABLED?: boolean,
 *     GOOGLE_CLIENT_ID?: string,
 *     GOOGLE_CLIENT_SECRET?: string,
 *     GOOGLE_CALLBACK_URL?: string,
 *     GOOGLE_OIDC_ISSUER?: string,
 *     GOOGLE_OIDC_TIMEOUT_MS?: number,
 *   },
 *   fetchImpl?: client.CustomFetch,
 * }} deps
 * @returns {GoogleOidcClient}
 */
export function createGoogleOidcClient({ config, fetchImpl }) {
  const issuerString = (
    config.GOOGLE_OIDC_ISSUER ?? PRODUCTION_GOOGLE_ISSUER
  ).replace(/\/+$/, "");
  const issuerUrl = new URL(issuerString);

  if (
    config.NODE_ENV === "production" &&
    issuerString !== PRODUCTION_GOOGLE_ISSUER
  ) {
    throw new Error(
      `GOOGLE_OIDC_ISSUER must be ${PRODUCTION_GOOGLE_ISSUER} in production`,
    );
  }

  const allowInsecure =
    config.NODE_ENV !== "production" && issuerUrl.protocol === "http:";
  const timeoutSeconds = Math.max(
    0.05,
    (config.GOOGLE_OIDC_TIMEOUT_MS ?? 5000) / 1000,
  );

  /** @type {{ promise: Promise<client.Configuration>, expiresAt: number } | null} */
  let cachedDiscovery = null;

  async function getConfiguration() {
    const now = Date.now();
    if (cachedDiscovery && cachedDiscovery.expiresAt > now) {
      return cachedDiscovery.promise;
    }

    const clientId = config.GOOGLE_CLIENT_ID;
    const clientSecret = config.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret || !config.GOOGLE_CALLBACK_URL) {
      throw oauthUnavailableError();
    }

    /** @type {Array<(cfg: client.Configuration) => void>} */
    const execute = [client.enableNonRepudiationChecks];
    if (allowInsecure) {
      execute.push(client.allowInsecureRequests);
    }

    /** @type {client.DiscoveryRequestOptions} */
    const discoveryOptions = {
      timeout: timeoutSeconds,
      execute,
    };
    if (fetchImpl) {
      discoveryOptions[client.customFetch] = fetchImpl;
    }

    const promise = client
      .discovery(
        issuerUrl,
        clientId,
        undefined,
        client.ClientSecretPost(clientSecret),
        discoveryOptions,
      )
      .catch(() => {
        cachedDiscovery = null;
        throw oauthUnavailableError();
      });

    cachedDiscovery = {
      promise,
      expiresAt: now + DISCOVERY_CACHE_TTL_MS,
    };

    return promise;
  }

  return {
    async buildAuthorizationRequest({ state, nonce }) {
      const oidcConfig = await getConfiguration();
      const callbackUrl = config.GOOGLE_CALLBACK_URL;
      if (!callbackUrl) {
        throw oauthUnavailableError();
      }
      const codeVerifier = client.randomPKCECodeVerifier();
      const codeChallenge = await client.calculatePKCECodeChallenge(codeVerifier);
      const url = client.buildAuthorizationUrl(oidcConfig, {
        redirect_uri: callbackUrl,
        scope: "openid email profile",
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
        state,
        nonce,
        prompt: "select_account",
      });
      return {
        codeVerifier,
        authorizationUrl: url.toString(),
      };
    },

    async exchangeCodeAndVerify({
      code,
      state,
      iss,
      codeVerifier,
      expectedNonce,
    }) {
      const oidcConfig = await getConfiguration();
      const callbackUrlString = config.GOOGLE_CALLBACK_URL;
      if (!callbackUrlString) {
        throw oauthUnavailableError();
      }

      const callbackUrl = new URL(callbackUrlString);
      callbackUrl.searchParams.set("code", code);
      callbackUrl.searchParams.set("state", state);
      if (typeof iss === "string" && iss.length > 0) {
        callbackUrl.searchParams.set("iss", iss);
      }

      let tokens;
      try {
        tokens = await client.authorizationCodeGrant(oidcConfig, callbackUrl, {
          pkceCodeVerifier: codeVerifier,
          expectedState: state,
          expectedNonce,
          idTokenExpected: true,
        });
      } catch (err) {
        if (err instanceof AppError) throw err;
        if (isUpstreamUnavailableError(err)) {
          throw oauthUnavailableError();
        }
        throw oauthInvalidError();
      }

      // Extract only minimal verified identity claims and discard provider tokens immediately.
      const claims = tokens.claims();
      if (!claims || typeof claims !== "object") {
        throw oauthInvalidError();
      }

      const subject =
        typeof claims.sub === "string" ? claims.sub.trim() : "";
      if (subject.length === 0 || subject.length > 255) {
        throw oauthInvalidError();
      }

      // Strict boolean verification (reject false, "true", 1, null, undefined).
      if (claims.email_verified !== true) {
        throw oauthInvalidError();
      }

      const parsedEmail = emailSchema.safeParse(claims.email);
      if (!parsedEmail.success) {
        throw oauthInvalidError();
      }

      const rawHd = /** @type {unknown} */ (claims.hd);
      const hostedDomain =
        typeof rawHd === "string" && rawHd.trim().length > 0
          ? rawHd.trim().toLowerCase()
          : null;

      const rawName = /** @type {unknown} */ (claims.name);
      const fullName = typeof rawName === "string" ? rawName : null;

      return {
        subject,
        email: parsedEmail.data,
        emailVerified: /** @type {const} */ (true),
        fullName,
        hostedDomain,
      };
    },
  };
}
