import { afterEach, describe, expect, it } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import {
  buildBookingsApiPath,
  buildBookingsSearchParams,
  formatBookingTotal,
  localizeAccountFieldError,
  mapAccountApiError,
  parseBookingsSearchParams,
  resolveAccountReadAlert,
} from "../../src/features/account/helpers.js";
import {
  clearPendingEmailChangeProof,
  extractEmailChangeProofFromHash,
  getPendingEmailChangeProof,
  setPendingEmailChangeProof,
} from "../../src/features/account/proof-store.js";

describe("Customer account helpers & RAM-only proof store (DEV-03-01, QA-01)", () => {
  afterEach(() => {
    clearPendingEmailChangeProof();
  });

  it("extracts #proof=<raw> tokens safely and rejects empty fragments", () => {
    expect(extractEmailChangeProofFromHash("#proof=abcDEF123_-")).toBe(
      "abcDEF123_-",
    );
    expect(extractEmailChangeProofFromHash("#foo=1&proof=token_99")).toBe(
      "token_99",
    );
    expect(extractEmailChangeProofFromHash("#raw_fallback_token")).toBe(
      "raw_fallback_token",
    );
    expect(extractEmailChangeProofFromHash("")).toBeNull();
    expect(extractEmailChangeProofFromHash("#proof=   ")).toBeNull();
    expect(extractEmailChangeProofFromHash("#other=only")).toBeNull();
  });

  it("stores and clears email-change proof strictly in RAM without touching Web Storage", () => {
    expect(getPendingEmailChangeProof()).toBeNull();
    setPendingEmailChangeProof("secret-proof-value");
    expect(getPendingEmailChangeProof()).toBe("secret-proof-value");
    if (typeof window !== "undefined") {
      expect(window.localStorage.length).toBe(0);
      expect(window.sessionStorage.length).toBe(0);
    }
    clearPendingEmailChangeProof();
    expect(getPendingEmailChangeProof()).toBeNull();
  });

  it("parses and sanitizes booking history URL filters including invalid date ranges", () => {
    const valid = parseBookingsSearchParams(
      new URLSearchParams(
        "page=2&status=confirmed&dateFrom=2026-12-01&dateTo=2026-12-31",
      ),
    );
    expect(valid).toEqual({
      page: 2,
      pageSize: 20,
      status: "confirmed",
      dateFrom: "2026-12-01",
      dateTo: "2026-12-31",
      hasInvalidDateRange: false,
      hasActiveFilters: true,
    });

    const reversed = parseBookingsSearchParams(
      new URLSearchParams(
        "dateFrom=2026-12-31&dateTo=2026-12-01&page=abc&status=bogus",
      ),
    );
    expect(reversed.page).toBe(1);
    expect(reversed.status).toBe("");
    expect(reversed.hasInvalidDateRange).toBe(true);
    expect(reversed.hasActiveFilters).toBe(true);
  });

  it("serializes booking history URL params and API query paths cleanly", () => {
    const params = buildBookingsSearchParams({
      page: 1,
      status: "cancelled",
      dateFrom: "2026-12-10",
      dateTo: "",
    });
    expect(params.toString()).toBe("status=cancelled&dateFrom=2026-12-10");

    expect(
      buildBookingsApiPath({
        page: 3,
        pageSize: 20,
        status: "confirmed",
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
      }),
    ).toBe(
      "/account/bookings?page=3&pageSize=20&status=confirmed&dateFrom=2026-12-01&dateTo=2026-12-20",
    );
  });

  it("formats priced booking totals in VND and unpriced drafts as Vietnamese fallback", () => {
    expect(formatBookingTotal(180000)).toMatch(/180[.,]000/);
    expect(formatBookingTotal(0)).toMatch(/0/);
    expect(formatBookingTotal(null)).toBe("Chưa chốt giá");
  });

  it("localizes account validation errors into Vietnamese copy", () => {
    expect(localizeAccountFieldError("fullName", "Too small")).toMatch(
      /họ tên/i,
    );
    expect(localizeAccountFieldError("phone", "Invalid phone")).toMatch(
      /số điện thoại/i,
    );
    expect(localizeAccountFieldError("newEmail", "must be different")).toMatch(
      /khác email hiện tại/i,
    );
    expect(
      localizeAccountFieldError(
        "currentPassword",
        "Current password is incorrect",
      ),
    ).toMatch(/mật khẩu hiện tại không đúng/i);
  });

  it("maps account API errors for 429, 409, 403, 422 proof invalid, and COMMON-13 unknown outcomes", () => {
    const rateLimited = mapAccountApiError(
      {
        status: 429,
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
        retryAfterSeconds: 45,
      },
      "email-change",
    );
    expect(rateLimited.variant).toBe("warning");
    expect(rateLimited.message).toContain("45 giây");

    const conflict = mapAccountApiError(
      { status: 409, code: ERROR_CODES.CONFLICT },
      "email-change",
    );
    expect(conflict.variant).toBe("error");
    expect(conflict.message).toMatch(/đã được sử dụng/i);

    const invalidProof = mapAccountApiError(
      { status: 422, code: ERROR_CODES.AUTH_VERIFICATION_INVALID },
      "email-confirm",
    );
    expect(invalidProof.message).toMatch(/không hợp lệ/i);

    const malformedProof = mapAccountApiError(
      { status: 422, code: ERROR_CODES.VALIDATION_ERROR },
      "email-confirm",
    );
    expect(malformedProof.title).toMatch(/liên kết xác nhận không hợp lệ/i);
    expect(malformedProof.message).toMatch(/không hợp lệ/i);

    const unknownNet = mapAccountApiError(
      { status: 0, code: "NETWORK_ERROR" },
      "profile-save",
    );
    expect(unknownNet.unknownOutcome).toBe(true);

    const unknown500 = mapAccountApiError(
      { status: 503, code: ERROR_CODES.INTERNAL_ERROR },
      "email-confirm",
    );
    expect(unknown500.unknownOutcome).toBe(true);
  });

  it("maps 403 AUTH_FORBIDDEN on email change to Google-only Vietnamese explanation", () => {
    const forbidden = mapAccountApiError(
      { status: 403, code: ERROR_CODES.AUTH_FORBIDDEN },
      "email-change",
    );
    expect(forbidden.message).toMatch(/mật khẩu cục bộ/i);
  });

  it("resolves active, expired 429, generic error, and idle account read alerts", () => {
    const active = mapAccountApiError(
      { status: 429, code: ERROR_CODES.RATE_LIMIT_EXCEEDED, retryAfterSeconds: 5 },
      "profile-load",
    );
    expect(
      resolveAccountReadAlert(active, true, { status: 429, retryAfterSeconds: 5 }, "profile-load"),
    ).toMatchObject({
      variant: "warning",
      title: "Tạm thời giới hạn thao tác",
      message: expect.stringMatching(/5 giây/),
    });

    const expiredProfile = resolveAccountReadAlert(
      null,
      true,
      { status: 429, code: ERROR_CODES.RATE_LIMIT_EXCEEDED, retryAfterSeconds: 2 },
      "profile-load",
    );
    expect(expiredProfile).toMatchObject({
      variant: "info",
      title: "Có thể thử lại",
      message: expect.stringMatching(/Bạn có thể thử lại ngay/),
    });
    expect(expiredProfile?.message).not.toMatch(/sau \d+ giây/i);

    const genericBookings = resolveAccountReadAlert(
      null,
      true,
      { status: 500 },
      "bookings-load",
    );
    expect(genericBookings).toMatchObject({
      variant: "error",
      title: "Không thể tải lịch sử đặt vé",
    });

    expect(resolveAccountReadAlert(null, false, null, "profile-load")).toBeNull();
  });
});
