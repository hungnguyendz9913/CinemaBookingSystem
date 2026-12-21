import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { sanitizeReturnTo } from "../features/auth/redirect.js";

const SAFE_REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

/** @type {Set<string>} */
const UNAUTHENTICATED_CODES = new Set([
  ERROR_CODES.AUTH_UNAUTHORIZED,
  ERROR_CODES.AUTH_TOKEN_EXPIRED,
  ERROR_CODES.AUTH_SESSION_REVOKED,
  ERROR_CODES.AUTH_TOKEN_REUSED,
  ERROR_CODES.AUTH_REFRESH_INVALID,
]);

/**
 * @typedef {"unauthenticated" | "forbidden" | "session_rejected" | "not_found" | "rate_limited" | "server_error"} FeedbackMode
 */

/**
 * @typedef {{
 *   status: number,
 *   code: string,
 *   requestId: string | null,
 *   retryAfterSeconds: number | null,
 *   isNetworkError: boolean,
 * }} NormalizedApiError
 */

/**
 * @typedef {{
 *   mode: FeedbackMode,
 *   status: "401" | "403" | "404" | "429" | "500",
 *   badge: string,
 *   title: string,
 *   description: string,
 *   alertVariant: "neutral" | "success" | "warning" | "error" | "info",
 *   alertRole: "alert" | "status",
 *   requestId: string | null,
 *   retryAfterSeconds: number | null,
 *   canRetry: boolean,
 *   requiresSignIn: boolean,
 *   shouldSuppressRefresh: boolean,
 * }} ApiErrorFeedbackDescriptor
 */

/**
 * Validate and sanitize a correlation `requestId` before displaying it in UI (`SEC-08`, `OPS-02`).
 * @param {unknown} rawRequestId
 * @returns {string | null}
 */
export function sanitizeRequestId(rawRequestId) {
  if (typeof rawRequestId !== "string") return null;
  const trimmed = rawRequestId.trim();
  if (!SAFE_REQUEST_ID_PATTERN.test(trimmed)) return null;
  return trimmed;
}

/**
 * @param {number} status
 * @returns {string}
 */
function fallbackCodeForStatus(status) {
  if (status === 0) return "NETWORK_ERROR";
  if (status === 401) return ERROR_CODES.AUTH_UNAUTHORIZED;
  if (status === 403) return ERROR_CODES.AUTH_FORBIDDEN;
  if (status === 404) return ERROR_CODES.RESOURCE_NOT_FOUND;
  if (status === 429) return ERROR_CODES.RATE_LIMIT_EXCEEDED;
  return ERROR_CODES.INTERNAL_ERROR;
}

/**
 * @param {unknown} rawSeconds
 * @returns {number | null}
 */
function parsePositiveSeconds(rawSeconds) {
  if (
    typeof rawSeconds === "number" &&
    Number.isFinite(rawSeconds) &&
    rawSeconds > 0
  ) {
    return Math.ceil(rawSeconds);
  }
  return null;
}

/**
 * Normalize an `ApiError`, React Router `ErrorResponse`, `Error`, or unknown value
 * while stripping stack traces, SQL errors, and raw internal messages (`SEC-08`).
 * @param {unknown} error
 * @returns {NormalizedApiError}
 */
export function normalizeApiError(error) {
  const errObj =
    error && typeof error === "object"
      ? /** @type {Record<string, any>} */ (error)
      : null;
  const dataObj =
    errObj?.data && typeof errObj.data === "object"
      ? /** @type {Record<string, any>} */ (errObj.data)
      : null;

  const rawStatus = errObj?.status;
  const status =
    typeof rawStatus === "number" && Number.isFinite(rawStatus)
      ? rawStatus
      : 500;

  const rawCode =
    typeof errObj?.code === "string" && errObj.code
      ? errObj.code
      : typeof dataObj?.code === "string" && dataObj.code
        ? dataObj.code
        : fallbackCodeForStatus(status);

  const requestId = sanitizeRequestId(
    errObj?.requestId ?? dataObj?.requestId ?? null,
  );

  const retryAfterSeconds =
    parsePositiveSeconds(errObj?.retryAfterSeconds) ??
    parsePositiveSeconds(dataObj?.retryAfterSeconds);

  const isNetworkError = status === 0 || rawCode === "NETWORK_ERROR";

  return {
    status,
    code: rawCode,
    requestId,
    retryAfterSeconds,
    isNetworkError,
  };
}

/**
 * Classify a normalized error into an `SCR-SYS-01` / `UF-11` feedback mode.
 * @param {unknown} error
 * @returns {FeedbackMode}
 */
export function classifyFeedbackMode(error) {
  const normalized = normalizeApiError(error);

  if (normalized.code === ERROR_CODES.AUTH_ORIGIN_FORBIDDEN) {
    return "session_rejected";
  }
  if (
    normalized.status === 401 ||
    UNAUTHENTICATED_CODES.has(normalized.code)
  ) {
    return "unauthenticated";
  }
  if (
    normalized.status === 403 ||
    normalized.code === ERROR_CODES.AUTH_FORBIDDEN
  ) {
    return "forbidden";
  }
  if (
    normalized.status === 404 ||
    normalized.code === ERROR_CODES.RESOURCE_NOT_FOUND
  ) {
    return "not_found";
  }
  if (
    normalized.status === 429 ||
    normalized.code === ERROR_CODES.RATE_LIMIT_EXCEEDED
  ) {
    return "rate_limited";
  }
  return "server_error";
}

/**
 * Map an arbitrary API, router, or runtime error into a safe Vietnamese UI descriptor
 * (`SCR-SYS-01`, `SEC-03`, `SEC-05`, `SEC-08`, `COMMON-05/11/12`, `AUTH-08..10`).
 * @param {unknown} error
 * @param {{ allowRetry?: boolean }} [options]
 * @returns {ApiErrorFeedbackDescriptor}
 */
export function mapApiErrorToFeedback(error, { allowRetry = true } = {}) {
  const normalized = normalizeApiError(error);
  const mode = classifyFeedbackMode(normalized);

  if (mode === "unauthenticated") {
    return {
      mode,
      status: "401",
      badge: "AUTH-08 · Cần đăng nhập",
      title: "Phiên đăng nhập đã hết hạn hoặc chưa xác thực",
      description:
        "Vui lòng đăng nhập lại để tiếp tục truy cập nội dung và thao tác được bảo vệ.",
      alertVariant: "warning",
      alertRole: "alert",
      requestId: normalized.requestId,
      retryAfterSeconds: null,
      canRetry: false,
      requiresSignIn: true,
      shouldSuppressRefresh: false,
    };
  }

  if (mode === "session_rejected") {
    return {
      mode,
      status: "403",
      badge: "AUTH-10 · Phiên bị từ chối",
      title: "Không thể xác minh phiên đăng nhập",
      description:
        "Yêu cầu làm mới phiên đã bị từ chối theo chính sách bảo mật. Vui lòng đăng nhập lại từ trang chính thức.",
      alertVariant: "error",
      alertRole: "alert",
      requestId: normalized.requestId,
      retryAfterSeconds: null,
      canRetry: false,
      requiresSignIn: true,
      shouldSuppressRefresh: true,
    };
  }

  if (mode === "forbidden") {
    return {
      mode,
      status: "403",
      badge: "AUTH-09 · Không đủ quyền",
      title: "Không có quyền truy cập",
      description:
        "Tài khoản hiện tại không có quyền truy cập trang hoặc tác vụ này. Hệ thống không tự chuyển hướng lặp lại.",
      alertVariant: "warning",
      alertRole: "alert",
      requestId: normalized.requestId,
      retryAfterSeconds: null,
      canRetry: false,
      requiresSignIn: false,
      shouldSuppressRefresh: true,
    };
  }

  if (mode === "not_found") {
    return {
      mode,
      status: "404",
      badge: "COMMON-12 · Không tìm thấy",
      title: "Không tìm thấy trang hoặc tài nguyên",
      description:
        "Đường dẫn hoặc tài nguyên bạn truy cập không tồn tại hoặc nằm ngoài phạm vi được phép xem.",
      alertVariant: "neutral",
      alertRole: "status",
      requestId: normalized.requestId,
      retryAfterSeconds: null,
      canRetry: false,
      requiresSignIn: false,
      shouldSuppressRefresh: false,
    };
  }

  if (mode === "rate_limited") {
    const waitGuidance =
      normalized.retryAfterSeconds !== null
        ? `Bạn đã gửi quá nhiều yêu cầu trong thời gian ngắn. Vui lòng chờ ${normalized.retryAfterSeconds} giây trước khi thử lại.`
        : "Bạn đã gửi quá nhiều yêu cầu trong thời gian ngắn. Vui lòng chờ một lúc trước khi thử lại.";
    return {
      mode,
      status: "429",
      badge: "COMMON-11 · Tạm giới hạn",
      title: "Tạm thời giới hạn thao tác",
      description: waitGuidance,
      alertVariant: "warning",
      alertRole: "status",
      requestId: normalized.requestId,
      retryAfterSeconds: normalized.retryAfterSeconds,
      canRetry: Boolean(allowRetry),
      requiresSignIn: false,
      shouldSuppressRefresh: false,
    };
  }

  return {
    mode: "server_error",
    status: "500",
    badge: "COMMON-05 · Lỗi hệ thống",
    title: "Đã xảy ra lỗi hệ thống",
    description: normalized.isNetworkError
      ? "Không thể kết nối tới máy chủ lúc này. Vui lòng kiểm tra kết nối mạng và thử lại."
      : "Không thể hoàn tất hiển thị dữ liệu lúc này. Vui lòng thử lại hoặc quay về trang được phép.",
    alertVariant: "error",
    alertRole: "alert",
    requestId: normalized.requestId,
    retryAfterSeconds: null,
    canRetry: Boolean(allowRetry),
    requiresSignIn: false,
    shouldSuppressRefresh: false,
  };
}

/**
 * Build a safe `/sign-in` target preserving only validated internal `returnTo` paths (`SEC-05`, `UF-11`).
 * @param {string | { pathname?: string, search?: string, hash?: string } | null | undefined} locationLike
 * @returns {string}
 */
export function buildSafeSignInTarget(locationLike) {
  const rawTarget =
    typeof locationLike === "string"
      ? locationLike
      : locationLike && typeof locationLike === "object"
        ? `${locationLike.pathname ?? ""}${locationLike.search ?? ""}${locationLike.hash ?? ""}`
        : "";
  const safe = sanitizeReturnTo(rawTarget);
  return safe ? `/sign-in?returnTo=${encodeURIComponent(safe)}` : "/sign-in";
}

/**
 * Determine whether browser history has an in-app previous entry safe for `navigate(-1)`.
 * @param {{ state?: { idx?: unknown } | null } | null | undefined} [historyLike]
 * @returns {boolean}
 */
export function canSafelyGoBack(
  historyLike = typeof window !== "undefined" ? window.history : undefined,
) {
  const idx = historyLike?.state?.idx;
  return typeof idx === "number" && Number.isFinite(idx) && idx > 0;
}
