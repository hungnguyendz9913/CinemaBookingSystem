import {
  BOOKING_STATUS_LIST,
  ERROR_CODES,
} from "@cinema-booking-system/shared/contracts";
import {
  formatCinemaDate,
  formatCinemaTime,
  formatVnd,
} from "@cinema-booking-system/shared/formatters";
import { formatRateLimitMessage } from "../auth/validation-messages.js";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const VALID_STATUS_SET = new Set(BOOKING_STATUS_LIST);

export const DEFAULT_BOOKINGS_PAGE_SIZE = 20;

/** @type {Record<string, { label: string, badgeVariant: "warning" | "success" | "error" | "neutral" }>} */
export const BOOKING_STATUS_META = Object.freeze({
  pending: { label: "Đang chờ thanh toán", badgeVariant: "warning" },
  confirmed: { label: "Đã xác nhận", badgeVariant: "success" },
  expired: { label: "Đã hết hạn", badgeVariant: "error" },
  cancelled: { label: "Đã hủy", badgeVariant: "neutral" },
});

/**
 * Parse and sanitize URL search params for `SCR-ACC-02` (`/account/bookings`).
 * @param {URLSearchParams} searchParams
 */
export function parseBookingsSearchParams(searchParams) {
  const rawPage = Number.parseInt(searchParams.get("page") ?? "1", 10);
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;

  const rawStatus = (searchParams.get("status") ?? "").trim();
  const status = VALID_STATUS_SET.has(/** @type {any} */ (rawStatus))
    ? rawStatus
    : "";

  const rawDateFrom = (searchParams.get("dateFrom") ?? "").trim();
  const dateFrom = ISO_DATE_PATTERN.test(rawDateFrom) ? rawDateFrom : "";

  const rawDateTo = (searchParams.get("dateTo") ?? "").trim();
  const dateTo = ISO_DATE_PATTERN.test(rawDateTo) ? rawDateTo : "";

  const hasInvalidDateRange = Boolean(dateFrom && dateTo && dateFrom > dateTo);
  const hasActiveFilters = Boolean(status || dateFrom || dateTo);

  return {
    page,
    pageSize: DEFAULT_BOOKINGS_PAGE_SIZE,
    status,
    dateFrom,
    dateTo,
    hasInvalidDateRange,
    hasActiveFilters,
  };
}

/**
 * Build canonical URLSearchParams for `SCR-ACC-02` preserving filter/page state across Back navigation.
 * @param {{ page?: number, status?: string, dateFrom?: string, dateTo?: string }} filters
 * @returns {URLSearchParams}
 */
export function buildBookingsSearchParams({
  page = 1,
  status = "",
  dateFrom = "",
  dateTo = "",
}) {
  const params = new URLSearchParams();
  if (page > 1) params.set("page", String(page));
  if (status) params.set("status", status);
  if (dateFrom) params.set("dateFrom", dateFrom);
  if (dateTo) params.set("dateTo", dateTo);
  return params;
}

/**
 * Build the `ACC-03` API request path (`/account/bookings?...`) strictly within allowlisted query params.
 * @param {{ page: number, pageSize: number, status?: string, dateFrom?: string, dateTo?: string }} filters
 * @returns {string}
 */
export function buildBookingsApiPath({
  page,
  pageSize,
  status = "",
  dateFrom = "",
  dateTo = "",
}) {
  const params = new URLSearchParams();
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  if (status) params.set("status", status);
  if (dateFrom) params.set("dateFrom", dateFrom);
  if (dateTo) params.set("dateTo", dateTo);
  return `/account/bookings?${params.toString()}`;
}

/**
 * Format showtime instant in canonical ICT (`Asia/Ho_Chi_Minh`) `DD/MM/YYYY HH:mm`.
 * @param {string} isoString
 * @returns {string}
 */
export function formatBookingShowtime(isoString) {
  return `${formatCinemaDate(isoString)} ${formatCinemaTime(isoString)}`;
}

/**
 * Format booking total in VND or clear Vietnamese label when unpriced draft (`totalVnd === null`).
 * @param {number | null | undefined} totalVnd
 * @returns {string}
 */
export function formatBookingTotal(totalVnd) {
  if (typeof totalVnd !== "number" || Number.isNaN(totalVnd)) {
    return "Chưa chốt giá";
  }
  return formatVnd(totalVnd);
}

/**
 * Translate Core / shared Zod validation errors for account fields into clear Vietnamese copy.
 * @param {string} field
 * @param {string | undefined} rawMessage
 * @returns {string}
 */
export function localizeAccountFieldError(field, rawMessage) {
  if (!rawMessage) return "Giá trị không hợp lệ.";
  const msg = rawMessage.toLowerCase();

  if (field === "fullName") {
    if (msg.includes("control") || msg.includes("điều khiển")) {
      return "Họ tên không được chứa ký tự điều khiển.";
    }
    if (msg.includes("150")) {
      return "Họ tên tối đa 150 ký tự.";
    }
    return "Vui lòng nhập họ tên hợp lệ (1–150 ký tự).";
  }

  if (field === "phone") {
    if (msg.includes("30")) {
      return "Số điện thoại tối đa 30 ký tự.";
    }
    if (msg.includes("blank") || msg.includes("khoảng trắng")) {
      return "Số điện thoại không được chỉ gồm khoảng trắng.";
    }
    return "Số điện thoại phải gồm 7–15 chữ số (có thể bắt đầu bằng dấu +).";
  }

  if (field === "newEmail") {
    if (msg.includes("different") || msg.includes("khác email hiện tại")) {
      return "Email mới phải khác email hiện tại.";
    }
    if (msg.includes("255")) {
      return "Email tối đa 255 ký tự.";
    }
    return "Vui lòng nhập địa chỉ email mới hợp lệ.";
  }

  if (field === "currentPassword") {
    if (
      msg.includes("incorrect") ||
      msg.includes("wrong") ||
      msg.includes("không đúng")
    ) {
      return "Mật khẩu hiện tại không đúng.";
    }
    if (msg.includes("72")) {
      return "Mật khẩu tối đa 72 byte UTF-8.";
    }
    return "Vui lòng nhập mật khẩu hiện tại.";
  }

  return rawMessage;
}

/**
 * Map Core account API errors into safe Vietnamese UI alerts, flagging `COMMON-13` unknown mutation outcomes.
 * @param {any} err
 * @param {"profile-load" | "profile-save" | "email-change" | "email-confirm" | "bookings-load"} context
 */
export function mapAccountApiError(err, context) {
  const code = err?.code;
  const status = err?.status;

  if (code === ERROR_CODES.RATE_LIMIT_EXCEEDED || status === 429) {
    const actionLabel = {
      "profile-load": "tải hồ sơ",
      "profile-save": "lưu hồ sơ",
      "bookings-load": "tải lịch sử đặt vé",
      "email-confirm": "thử xác nhận đổi email",
      "email-change": "gửi yêu cầu đổi email",
    }[context];
    return {
      variant: /** @type {"warning"} */ ("warning"),
      title: "Tạm thời giới hạn thao tác",
      message: formatRateLimitMessage(err?.retryAfterSeconds, actionLabel),
      retryAfterSeconds: err?.retryAfterSeconds ?? 60,
      unknownOutcome: false,
    };
  }

  if (code === ERROR_CODES.CONFLICT || status === 409) {
    return {
      variant: /** @type {"error"} */ ("error"),
      title: "Email mới không còn khả dụng",
      message:
        context === "email-confirm"
          ? "Địa chỉ email mới đã được sử dụng bởi một tài khoản khác. Yêu cầu đổi email đã được đóng và tài khoản của bạn vẫn giữ nguyên email hiện tại."
          : "Địa chỉ email mới đã được sử dụng bởi một tài khoản khác. Vui lòng chọn một địa chỉ email khác.",
      unknownOutcome: false,
    };
  }

  if (code === ERROR_CODES.AUTH_FORBIDDEN || status === 403) {
    return {
      variant: /** @type {"error"} */ ("error"),
      title: "Không khả dụng cho tài khoản này",
      message:
        context === "email-change" || context === "email-confirm"
          ? "Tài khoản chỉ đăng nhập bằng Google (chưa có mật khẩu cục bộ) không thể đổi email theo quy trình này."
          : "Bạn không có quyền thực hiện thao tác này.",
      unknownOutcome: false,
    };
  }

  if (
    code === ERROR_CODES.AUTH_VERIFICATION_INVALID ||
    (context === "email-confirm" &&
      (code === ERROR_CODES.VALIDATION_ERROR || status === 422))
  ) {
    return {
      variant: /** @type {"error"} */ ("error"),
      title: "Liên kết xác nhận không hợp lệ",
      message:
        "Liên kết xác nhận không hợp lệ, đã được sử dụng, đã bị thay thế hoặc đã hết hạn.",
      unknownOutcome: false,
    };
  }

  const isMutation =
    context === "profile-save" ||
    context === "email-change" ||
    context === "email-confirm";
  const isUncertain =
    status === 0 ||
    code === "NETWORK_ERROR" ||
    (typeof status === "number" && status >= 500);

  if (isMutation && isUncertain) {
    return {
      variant: /** @type {"warning"} */ ("warning"),
      title: "Chưa thể xác nhận kết quả thao tác",
      message:
        "Kết nối tới máy chủ bị gián đoạn trước khi nhận phản hồi. Vui lòng tải lại trạng thái tài khoản mới nhất trước khi gửi lại yêu cầu.",
      unknownOutcome: true,
    };
  }

  return {
    variant: /** @type {"error"} */ ("error"),
    title: "Không thể hoàn tất yêu cầu",
    message:
      "Hệ thống tạm thời không thể xử lý yêu cầu lúc này. Vui lòng thử lại sau.",
    unknownOutcome: false,
  };
}

/**
 * Resolve the read-error or rate-limit banner for `SCR-ACC-01` / `SCR-ACC-02`
 * using the active session-scoped read guard as the sole source for wait copy (`COMMON-05`, `COMMON-11`).
 * @param {{ variant: "warning" | "error" | "info" | "neutral" | "success", title: string, message: string } | null} activeReadAlert
 * @param {boolean} isError
 * @param {any} queryError
 * @param {"profile-load" | "bookings-load"} context
 * @returns {{ variant: "warning" | "error" | "info", title: string, message: string } | null}
 */
export function resolveAccountReadAlert(
  activeReadAlert,
  isError,
  queryError,
  context,
) {
  if (activeReadAlert) {
    return {
      variant: "warning",
      title: activeReadAlert.title,
      message: activeReadAlert.message,
    };
  }
  if (!isError) return null;
  const mapped = mapAccountApiError(queryError, context);
  if (mapped.retryAfterSeconds) {
    return {
      variant: "info",
      title: "Có thể thử lại",
      message: "Lần tải trước gặp giới hạn tần suất. Bạn có thể thử lại ngay.",
    };
  }
  return {
    variant: "error",
    title:
      context === "profile-load"
        ? "Không thể tải thông tin hồ sơ"
        : "Không thể tải lịch sử đặt vé",
    message:
      context === "profile-load"
        ? "Hệ thống tạm thời chưa tải được dữ liệu hồ sơ của bạn. Vui lòng thử lại."
        : "Hệ thống tạm thời chưa tải được danh sách đặt vé của bạn. Vui lòng thử lại.",
  };
}
