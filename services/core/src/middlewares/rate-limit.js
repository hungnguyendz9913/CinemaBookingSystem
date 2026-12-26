import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";
import { hmacSha256Hex } from "../services/payload-crypto.js";

/**
 * Compute Retry-After seconds from express-rate-limit metadata.
 * @param {any} req
 * @param {number} windowMs
 * @returns {number}
 */
function computeRetryAfterSeconds(req, windowMs) {
  const resetTime = req?.rateLimit?.resetTime;
  if (resetTime instanceof Date) {
    return Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000));
  }
  return Math.max(1, Math.ceil(windowMs / 1000));
}

/**
 * Build a standardized express-rate-limit middleware emitting 429 RATE_LIMIT_EXCEEDED + Retry-After.
 * @param {{
 *   windowMs: number,
 *   limit: number,
 *   keyGenerator: (req: import("express").Request) => string,
 *   skip?: (req: import("express").Request) => boolean,
 *   skipSuccessfulRequests?: boolean,
 * }} options
 */
function buildRateLimiter({ windowMs, limit, keyGenerator, skip, skipSuccessfulRequests }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: false,
    legacyHeaders: false,
    passOnStoreError: false,
    skipSuccessfulRequests: Boolean(skipSuccessfulRequests),
    validate: {
      trustProxy: false,
      xForwardedForHeader: false,
      keyGeneratorIpFallback: false,
    },
    keyGenerator,
    skip,
    handler(req, _res, next) {
      const retryAfterSeconds = computeRetryAfterSeconds(req, windowMs);
      next(
        new AppError({
          statusCode: 429,
          code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
          message: "Too many requests. Please try again later.",
          headers: {
            "Retry-After": String(retryAfterSeconds),
          },
        }),
      );
    },
  });
}

/**
 * Create Core IP and shared HMAC-email rate-limiters per design.md §2 & BR-98.
 * @param {ReturnType<import("../config/env.js").parseEnv>} config
 */
export function createCoreRateLimiters(config) {
  const ipKey = (req) => ipKeyGenerator(req.ip || "127.0.0.1");
  const emailDigest = (req) => {
    const email =
      typeof req.body?.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";
    return hmacSha256Hex(config.RATE_LIMIT_HMAC_KEY, email);
  };
  const emailKey = (req) => `email:${emailDigest(req)}`;
  const loginAccountKey = (req) => `login:${ipKey(req)}:${emailDigest(req)}`;
  const changePasswordIpKey = (req) => `chgpwd:ip:${ipKey(req)}`;
  const changePasswordUserKey = (req) =>
    `chgpwd:user:${/** @type {any} */ (req).auth?.userId ?? ipKey(req)}`;
  const passwordResetRedeemIpKey = (req) => `pwreset-redeem:ip:${ipKey(req)}`;
  const checkoutPrincipal = (req) => req.res.locals.checkoutPrincipal;

  return {
    paymentInitiationLimiter: buildRateLimiter({ windowMs: 60_000, limit: config.PAYMENT_INITIATION_PRINCIPAL_MAX, keyGenerator: checkoutPrincipal }),
    paymentPollLimiter: buildRateLimiter({ windowMs: 60_000, limit: config.PAYMENT_POLL_PRINCIPAL_MAX, keyGenerator: checkoutPrincipal }),
    holdIpLimiter: buildRateLimiter({ windowMs: 60_000, limit: config.HOLD_REQUEST_IP_MAX, keyGenerator: ipKey }),
    holdPrincipalLimiter: buildRateLimiter({ windowMs: 60_000, limit: config.HOLD_REQUEST_PRINCIPAL_MAX,
      keyGenerator: (req) => req.res.locals.checkoutPrincipal }),
    globalIpLimiter: buildRateLimiter({
      windowMs: 60 * 1000,
      limit: config.RATE_LIMIT_GLOBAL_MAX,
      keyGenerator: ipKey,
      skip: (req) => req.path === "/health",
    }),
    loginIpLimiter: buildRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: config.RATE_LIMIT_LOGIN_IP_MAX,
      keyGenerator: ipKey,
    }),
    loginAccountLimiter: buildRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: config.RATE_LIMIT_LOGIN_ACCOUNT_MAX,
      keyGenerator: loginAccountKey,
    }),
    changePasswordIpLimiter: buildRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: config.RATE_LIMIT_LOGIN_IP_MAX,
      keyGenerator: changePasswordIpKey,
    }),
    changePasswordUserLimiter: buildRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: config.RATE_LIMIT_LOGIN_ACCOUNT_MAX,
      keyGenerator: changePasswordUserKey,
    }),
    refreshIpLimiter: buildRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: config.RATE_LIMIT_REFRESH_IP_MAX,
      keyGenerator: ipKey,
    }),
    logoutIpLimiter: buildRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: config.RATE_LIMIT_LOGOUT_IP_MAX,
      keyGenerator: ipKey,
    }),
    registerIpLimiter: buildRateLimiter({
      windowMs: 60 * 60 * 1000,
      limit: config.RATE_LIMIT_REGISTER_IP_MAX,
      keyGenerator: ipKey,
    }),
    resendIpLimiter: buildRateLimiter({
      windowMs: 60 * 60 * 1000,
      limit: config.RATE_LIMIT_RESEND_IP_MAX,
      keyGenerator: ipKey,
    }),
    verifyIpLimiter: buildRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: config.RATE_LIMIT_VERIFY_IP_MAX,
      keyGenerator: ipKey,
    }),
    passwordResetRedeemIpLimiter: buildRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: config.RATE_LIMIT_VERIFY_IP_MAX,
      keyGenerator: passwordResetRedeemIpKey,
    }),
    // Shared across BOTH POST /auth/register and POST /auth/resend-verification
    sharedEmailCooldownLimiter: buildRateLimiter({
      windowMs: config.RATE_LIMIT_EMAIL_COOLDOWN_SECONDS * 1000,
      limit: 1,
      keyGenerator: emailKey,
    }),
    sharedEmailHourlyLimiter: buildRateLimiter({
      windowMs: 60 * 60 * 1000,
      limit: config.RATE_LIMIT_EMAIL_HOURLY_MAX,
      keyGenerator: emailKey,
    }),
    suggestionsIpLimiter: buildRateLimiter({
      windowMs: 60 * 1000,
      limit: config.RATE_LIMIT_SUGGESTIONS_MAX,
      keyGenerator: ipKey,
    }),
    bookingLookupIpLimiter: buildRateLimiter({
      windowMs: 60_000,
      limit: config.RATE_LIMIT_BOOKING_LOOKUP_IP_MAX,
      keyGenerator: ipKey,
    }),
    bookingOtpSendIpLimiter: buildRateLimiter({
      windowMs: 60 * 60_000,
      limit: config.RATE_LIMIT_BOOKING_OTP_SEND_IP_MAX,
      keyGenerator: ipKey,
    }),
    bookingOtpVerifyIpLimiter: buildRateLimiter({
      windowMs: 15 * 60_000,
      limit: config.RATE_LIMIT_BOOKING_OTP_VERIFY_IP_MAX,
      keyGenerator: ipKey,
    }),
    checkInIpLimiter: buildRateLimiter({
      windowMs: 60_000,
      limit: config.RATE_LIMIT_CHECKIN_IP_MAX,
      keyGenerator: ipKey,
    }),
    checkInUserLimiter: buildRateLimiter({
      windowMs: 60_000,
      limit: config.RATE_LIMIT_CHECKIN_USER_MAX,
      keyGenerator: (req) => {
        const userId = /** @type {any} */ (req).auth?.userId;
        return userId ? `checkin-user:${userId}` : ipKey(req);
      },
    }),
    emailChangeReauthIpLimiter: buildRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: config.RATE_LIMIT_LOGIN_IP_MAX,
      keyGenerator: ipKey,
      skipSuccessfulRequests: true,
    }),
    emailChangeReauthAccountLimiter: buildRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: config.RATE_LIMIT_LOGIN_ACCOUNT_MAX,
      keyGenerator: (req) =>
        `email-change-reauth:${ipKey(req)}:${/** @type {any} */ (req).auth?.userId ?? "anon"}`,
      skipSuccessfulRequests: true,
    }),
    emailChangeConfirmIpLimiter: buildRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: config.RATE_LIMIT_REFRESH_IP_MAX,
      keyGenerator: ipKey,
    }),
    emailChangeConfirmFailLimiter: buildRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: config.RATE_LIMIT_VERIFY_IP_MAX,
      keyGenerator: (req) =>
        `email-change-confirm:${ipKey(req)}:${/** @type {any} */ (req).auth?.userId ?? "anon"}`,
      skipSuccessfulRequests: true,
    }),
    oauthStartIpLimiter: buildRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: config.RATE_LIMIT_OAUTH_START_IP_MAX,
      keyGenerator: (req) => `oauth-start:ip:${ipKey(req)}`,
    }),
    oauthCallbackIpLimiter: buildRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: config.RATE_LIMIT_OAUTH_CALLBACK_IP_MAX,
      keyGenerator: (req) => `oauth-callback:ip:${ipKey(req)}`,
    }),
    oauthLinkReauthIpLimiter: buildRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: config.RATE_LIMIT_LOGIN_IP_MAX,
      keyGenerator: (req) => `oauth-link-reauth:ip:${ipKey(req)}`,
      skipSuccessfulRequests: true,
    }),
    oauthLinkReauthAccountLimiter: buildRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: config.RATE_LIMIT_LOGIN_ACCOUNT_MAX,
      keyGenerator: (req) =>
        `oauth-link-reauth:${ipKey(req)}:${/** @type {any} */ (req).auth?.userId ?? "anon"}`,
      skipSuccessfulRequests: true,
    }),
    posterUploadUserLimiter: buildRateLimiter({
      windowMs: 60 * 1000,
      limit: config.RATE_LIMIT_POSTER_UPLOAD_USER_MAX,
      keyGenerator: (req) =>
        `poster-upload:user:${/** @type {any} */ (req).auth?.userId ?? ipKey(req)}`,
    }),
  };
}
