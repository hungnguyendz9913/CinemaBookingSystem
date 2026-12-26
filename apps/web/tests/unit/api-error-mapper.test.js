import { describe, expect, it } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import {
  buildSafeSignInTarget,
  canSafelyGoBack,
  classifyFeedbackMode,
  mapApiErrorToFeedback,
  normalizeApiError,
  sanitizeRequestId,
} from "../../src/lib/api-error.js";

describe("api-error mapper & safe recovery helpers", () => {
  it("classifies 401 authentication errors into unauthenticated mode with sign-in recovery", () => {
    const cases = [
      { status: 401, code: ERROR_CODES.AUTH_UNAUTHORIZED },
      { status: 401, code: ERROR_CODES.AUTH_TOKEN_EXPIRED },
      { status: 401, code: ERROR_CODES.AUTH_SESSION_REVOKED },
      { status: 401, code: ERROR_CODES.AUTH_TOKEN_REUSED },
      { status: 401, code: ERROR_CODES.AUTH_REFRESH_INVALID },
      { status: 401 },
    ];

    for (const input of cases) {
      expect(classifyFeedbackMode(input)).toBe("unauthenticated");
      const feedback = mapApiErrorToFeedback(input);
      expect(feedback.mode).toBe("unauthenticated");
      expect(feedback.status).toBe("401");
      expect(feedback.requiresSignIn).toBe(true);
      expect(feedback.alertRole).toBe("alert");
      expect(feedback.shouldSuppressRefresh).toBe(false);
    }
  });

  it("distinguishes 403 AUTH_FORBIDDEN (AUTH-09) from 403 AUTH_ORIGIN_FORBIDDEN (AUTH-10) and suppresses refresh loops", () => {
    const forbidden = mapApiErrorToFeedback({
      status: 403,
      code: ERROR_CODES.AUTH_FORBIDDEN,
      requestId: "req-403-role",
    });
    expect(forbidden.mode).toBe("forbidden");
    expect(forbidden.status).toBe("403");
    expect(forbidden.shouldSuppressRefresh).toBe(true);
    expect(forbidden.requiresSignIn).toBe(false);
    expect(forbidden.alertRole).toBe("alert");
    expect(JSON.stringify(forbidden)).not.toMatch(/AUTH-\d+|COMMON-\d+/);

    const originRejected = mapApiErrorToFeedback({
      status: 403,
      code: ERROR_CODES.AUTH_ORIGIN_FORBIDDEN,
      requestId: "req-403-origin",
    });
    expect(originRejected.mode).toBe("session_rejected");
    expect(originRejected.status).toBe("403");
    expect(originRejected.shouldSuppressRefresh).toBe(true);
    expect(originRejected.requiresSignIn).toBe(true);
    expect(originRejected.alertRole).toBe("alert");
    expect(JSON.stringify(originRejected)).not.toMatch(/AUTH-\d+|COMMON-\d+/);
  });

  it("produces identical neutral 404 COMMON-12 feedback for missing, wrong-owner, and cross-cluster resources", () => {
    const missingRoute = mapApiErrorToFeedback({
      status: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
    });
    const crossClusterResource = mapApiErrorToFeedback({
      status: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: "Showtime belongs to Cluster B",
      requestId: "req-cluster-b",
    });
    const privateBooking = mapApiErrorToFeedback({
      status: 404,
      data: { code: ERROR_CODES.RESOURCE_NOT_FOUND },
      message: "Booking owned by other.user@cinema.local",
    });

    expect(missingRoute.mode).toBe("not_found");
    expect(crossClusterResource.mode).toBe("not_found");
    expect(privateBooking.mode).toBe("not_found");
    expect(crossClusterResource.title).toBe(missingRoute.title);
    expect(crossClusterResource.description).toBe(missingRoute.description);
    expect(privateBooking.description).toBe(missingRoute.description);
    expect(crossClusterResource.description).not.toMatch(/Cluster B|other\.user/i);
    expect(missingRoute.alertRole).toBe("status");
  });

  it("maps 429 RATE_LIMIT_EXCEEDED (COMMON-11) with and without Retry-After", () => {
    const withRetryAfter = mapApiErrorToFeedback({
      status: 429,
      code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
      retryAfterSeconds: 45,
    });
    expect(withRetryAfter.mode).toBe("rate_limited");
    expect(withRetryAfter.status).toBe("429");
    expect(withRetryAfter.description).toContain("45 giây");
    expect(withRetryAfter.retryAfterSeconds).toBe(45);
    expect(withRetryAfter.canRetry).toBe(true);
    expect(withRetryAfter.alertRole).toBe("status");
    expect(JSON.stringify(withRetryAfter)).not.toMatch(/AUTH-\d+|COMMON-\d+/);

    const withoutRetryAfter = mapApiErrorToFeedback({
      status: 429,
      code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
    });
    expect(withoutRetryAfter.mode).toBe("rate_limited");
    expect(withoutRetryAfter.retryAfterSeconds).toBeNull();
    expect(withoutRetryAfter.description).not.toContain("null");
  });

  it("maps 500, 502, 504, NETWORK_ERROR, and raw JS Errors into safe server_error feedback without leaking internals", () => {
    const sqlLeakError = new Error(
      "SELECT * FROM users WHERE password_hash = '$2b$12$secret' at /srv/app/db.js:42:9",
    );
    sqlLeakError.stack = "Error: secret\n    at Object.<anonymous> (/srv/app/db.js:42:9)";

    const inputs = [
      sqlLeakError,
      { status: 500, code: ERROR_CODES.INTERNAL_ERROR, message: "pg_hba.conf error" },
      { status: 502, message: "Bad Gateway: upstream http://core:4000" },
      { status: 504, message: "Gateway Timeout" },
      { status: 0, code: "NETWORK_ERROR", message: "Failed to fetch" },
      null,
      undefined,
    ];

    for (const input of inputs) {
      const feedback = mapApiErrorToFeedback(input);
      expect(feedback.mode).toBe("server_error");
      expect(feedback.status).toBe("500");
      expect(feedback.canRetry).toBe(true);
      expect(feedback.alertRole).toBe("alert");
      const serialized = JSON.stringify(feedback);
      expect(serialized).not.toMatch(/AUTH-\d+|COMMON-\d+/);
      expect(serialized).not.toMatch(/SELECT \*|password_hash|pg_hba|srv\/app|Bad Gateway/i);
    }

    const networkFeedback = mapApiErrorToFeedback({
      status: 0,
      code: "NETWORK_ERROR",
    });
    expect(networkFeedback.description).toMatch(/kết nối/i);
  });

  it("respects allowRetry: false option when contextual retry is unavailable", () => {
    const feedback = mapApiErrorToFeedback(
      { status: 500, code: ERROR_CODES.INTERNAL_ERROR },
      { allowRetry: false },
    );
    expect(feedback.canRetry).toBe(false);
  });

  it("normalizes React Router ErrorResponse-like objects cleanly", () => {
    const route404 = normalizeApiError({
      status: 404,
      statusText: "Not Found",
      internal: true,
      data: { code: ERROR_CODES.RESOURCE_NOT_FOUND, requestId: "req-router-1" },
    });
    expect(route404).toMatchObject({
      status: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      requestId: "req-router-1",
      isNetworkError: false,
    });
    expect(classifyFeedbackMode(route404)).toBe("not_found");
  });

  it("sanitizes requestId using strict allowlist and rejects unsafe payloads", () => {
    expect(sanitizeRequestId("  req-abc_123:45.6  ")).toBe("req-abc_123:45.6");
    expect(sanitizeRequestId("<script>alert(1)</script>")).toBeNull();
    expect(sanitizeRequestId("req with spaces")).toBeNull();
    expect(sanitizeRequestId("x".repeat(65))).toBeNull();
    expect(sanitizeRequestId(12345)).toBeNull();
    expect(sanitizeRequestId("")).toBeNull();
  });

  it("builds safe /sign-in targets with sanitized internal returnTo and blocks open redirects or auth loops", () => {
    expect(
      buildSafeSignInTarget({
        pathname: "/account/bookings",
        search: "?tab=upcoming",
        hash: "#list",
      }),
    ).toBe("/sign-in?returnTo=%2Faccount%2Fbookings%3Ftab%3Dupcoming%23list");

    expect(buildSafeSignInTarget("/operations/showtimes")).toBe(
      "/sign-in?returnTo=%2Foperations%2Fshowtimes",
    );

    expect(buildSafeSignInTarget("https://evil.example/phish")).toBe("/sign-in");
    expect(buildSafeSignInTarget("//evil.example/phish")).toBe("/sign-in");
    expect(buildSafeSignInTarget("/sign-in")).toBe("/sign-in");
    expect(buildSafeSignInTarget("/forbidden")).toBe("/sign-in");
    expect(buildSafeSignInTarget("/register")).toBe("/sign-in");
    expect(buildSafeSignInTarget("/verify-email")).toBe("/sign-in");
    expect(
      buildSafeSignInTarget("/auth/google/callback?code=secret&state=opaque"),
    ).toBe("/sign-in");
    expect(buildSafeSignInTarget(undefined)).toBe("/sign-in");
  });

  it("determines whether history supports safe Back navigation", () => {
    expect(canSafelyGoBack({ state: { idx: 2 } })).toBe(true);
    expect(canSafelyGoBack({ state: { idx: 1 } })).toBe(true);
    expect(canSafelyGoBack({ state: { idx: 0 } })).toBe(false);
    expect(canSafelyGoBack({ state: null })).toBe(false);
    expect(canSafelyGoBack(undefined)).toBe(false);
  });

  it("preserves only sanitized requestId values in mapped feedback descriptors", () => {
    const valid = mapApiErrorToFeedback({
      status: 500,
      code: ERROR_CODES.INTERNAL_ERROR,
      requestId: "req-safe-99",
    });
    expect(valid.requestId).toBe("req-safe-99");

    const unsafe = mapApiErrorToFeedback({
      status: 500,
      code: ERROR_CODES.INTERNAL_ERROR,
      requestId: "bad request id <script>",
    });
    expect(unsafe.requestId).toBeNull();
  });

  it("falls back safely when HTTP 403 or 404 lacks an explicit ErrorEnvelope code", () => {
    expect(classifyFeedbackMode({ status: 403 })).toBe("forbidden");
    expect(classifyFeedbackMode({ status: 404 })).toBe("not_found");
    expect(normalizeApiError({ status: 403 }).code).toBe(ERROR_CODES.AUTH_FORBIDDEN);
    expect(normalizeApiError({ status: 404 }).code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);
  });
});
