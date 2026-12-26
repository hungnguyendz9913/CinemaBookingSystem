import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { normalizeApiError } from "../../lib/api-error.js";

export const ADMISSION_PHASES = Object.freeze({
  READY: "ready",
  INCOMPLETE_INPUT: "incomplete_input",
  VERIFYING: "verifying",
  ADMITTED: "admitted",
  INVALID_QR: "invalid_qr",
  WRONG_SHOWTIME: "wrong_showtime",
  DUPLICATE: "duplicate",
  CANCELLED: "cancelled",
  CUTOFF: "cutoff",
  UNKNOWN_OUTCOME: "unknown_outcome",
  CONCURRENT_CANCELLED: "concurrent_cancelled",
  RATE_LIMITED: "rate_limited",
  ERROR: "error",
});

/**
 * Validate trimmed QR input length locally before dispatching `OPS-11` (`ADMISSION-02`).
 * @param {unknown} rawValue
 * @returns {{ valid: boolean, qrPayload: string }}
 */
export function validateQrInputBeforeSubmit(rawValue) {
  const qrPayload = typeof rawValue === "string" ? rawValue.trim() : "";
  if (qrPayload.length === 0 || qrPayload.length > 128) {
    return { valid: false, qrPayload: "" };
  }
  return { valid: true, qrPayload };
}

/**
 * Extract an optional field message from Core's `ErrorEnvelope.details`.
 * @param {unknown} error
 * @param {string} field
 * @returns {string | null}
 */
function extractErrorDetail(error, field) {
  if (!error || typeof error !== "object") return null;
  const details = /** @type {{ details?: unknown }} */ (error).details;
  if (!Array.isArray(details)) return null;
  const match = details.find(
    (entry) =>
      entry &&
      typeof entry === "object" &&
      entry.field === field &&
      typeof entry.message === "string",
  );
  return match ? match.message : null;
}

/**
 * Map a Core `OPS-11` error into a safe, non-color-only Vietnamese admission outcome (`ADMISSION-05`–`11`).
 * Never exposes internal state IDs, stack traces, or raw private fields (`SEC-08`).
 * @param {unknown} error
 * @param {{ reconciling?: boolean }} [options]
 */
export function mapCheckInErrorToOutcome(error, { reconciling = false } = {}) {
  const normalized = normalizeApiError(error);

  if (normalized.code === ERROR_CODES.TICKET_INVALID) {
    return {
      phase: ADMISSION_PHASES.INVALID_QR,
      keepPendingIntent: false,
      feedback: {
        code: normalized.code,
        variant: /** @type {const} */ ("error"),
        badgeLabel: "Vé không hợp lệ",
        title: "Không nhận diện được mã QR vé",
        description:
          "Mã QR không tồn tại hoặc không thuộc vé hợp lệ nào. Vui lòng kiểm tra lại vé và quét lại.",
        requestId: normalized.requestId,
      },
    };
  }

  if (normalized.code === ERROR_CODES.TICKET_WRONG_SHOWTIME) {
    return {
      phase: ADMISSION_PHASES.WRONG_SHOWTIME,
      keepPendingIntent: false,
      feedback: {
        code: normalized.code,
        variant: /** @type {const} */ ("warning"),
        badgeLabel: "Sai suất chiếu",
        title: "Vé không thuộc suất chiếu đang chọn",
        description:
          "Vé này không áp dụng cho suất chiếu hiện tại. Vui lòng kiểm tra lại thông tin suất chiếu trên vé.",
        requestId: normalized.requestId,
      },
    };
  }

  if (normalized.code === ERROR_CODES.TICKET_ALREADY_CHECKED_IN) {
    return {
      phase: ADMISSION_PHASES.DUPLICATE,
      keepPendingIntent: false,
      feedback: {
        code: normalized.code,
        variant: /** @type {const} */ ("warning"),
        badgeLabel: "Đã soát trước đó",
        title: "Vé đã được soát trước đó — Không ghi nhận lần hai",
        description:
          "Vé này đã hoàn tất soát vé vào rạp trước đó và không thể xác nhận lại.",
        priorCheckInAt: extractErrorDetail(error, "checkedInAt"),
        priorCheckedInBy: extractErrorDetail(error, "checkedInBy"),
        priorSeatLabels: extractErrorDetail(error, "seatLabels"),
        requestId: normalized.requestId,
      },
    };
  }

  if (normalized.code === ERROR_CODES.TICKET_CANCELLED) {
    return {
      phase: reconciling
        ? ADMISSION_PHASES.CONCURRENT_CANCELLED
        : ADMISSION_PHASES.CANCELLED,
      keepPendingIntent: false,
      feedback: {
        code: normalized.code,
        variant: /** @type {const} */ ("error"),
        badgeLabel: reconciling ? "Vé vừa bị hủy" : "Vé đã hủy",
        title: reconciling
          ? "Đặt chỗ vừa được hủy trước khi soát vé"
          : "Vé hoặc đặt chỗ đã bị hủy",
        description: reconciling
          ? "Thao tác hủy vé đã hoàn tất trước yêu cầu soát vé này nên không thể cho vào rạp."
          : "Vé này thuộc đặt chỗ đã hủy hoặc chưa được xác nhận nên không hợp lệ để vào rạp.",
        requestId: normalized.requestId,
      },
    };
  }

  if (normalized.code === ERROR_CODES.SHOWTIME_CLOSED) {
    return {
      phase: ADMISSION_PHASES.CUTOFF,
      keepPendingIntent: false,
      feedback: {
        code: normalized.code,
        variant: /** @type {const} */ ("warning"),
        badgeLabel: "Hết giờ soát vé",
        title: "Đã đóng cổng soát vé cho suất chiếu này",
        description:
          "Suất chiếu đã đến giờ bắt đầu hoặc không còn ở trạng thái mở bán nên không thể tiếp tục soát vé.",
        requestId: normalized.requestId,
      },
    };
  }

  if (
    normalized.status === 429 ||
    normalized.code === ERROR_CODES.RATE_LIMIT_EXCEEDED
  ) {
    const waitGuidance =
      normalized.retryAfterSeconds !== null
        ? `Quét quá nhanh. Vui lòng chờ ${normalized.retryAfterSeconds} giây trước khi thử lại.`
        : "Quét quá nhanh. Vui lòng chờ một lát trước khi thử lại.";
    return {
      phase: ADMISSION_PHASES.RATE_LIMITED,
      keepPendingIntent: Boolean(reconciling),
      feedback: {
        code: normalized.code,
        variant: /** @type {const} */ ("warning"),
        badgeLabel: "Tạm giới hạn quét",
        title: "Tạm thời giới hạn thao tác soát vé",
        description: reconciling
          ? `${waitGuidance} Hãy dùng nút Kiểm tra lại trạng thái sau khi hết thời gian chờ.`
          : waitGuidance,
        retryAfterSeconds: normalized.retryAfterSeconds,
        requestId: normalized.requestId,
      },
    };
  }

  if (
    normalized.isNetworkError ||
    normalized.status === 408 ||
    normalized.status === 504 ||
    normalized.status >= 500
  ) {
    return {
      phase: ADMISSION_PHASES.UNKNOWN_OUTCOME,
      keepPendingIntent: true,
      feedback: {
        code: normalized.code,
        variant: /** @type {const} */ ("warning"),
        badgeLabel: "Chưa rõ kết quả",
        title: "Chưa xác nhận được kết quả soát vé",
        description:
          "Kết nối bị gián đoạn khi gửi yêu cầu. Hãy kiểm tra lại trạng thái vé trước khi quét vé mới để tránh soát trùng.",
        requestId: normalized.requestId,
      },
    };
  }

  return {
    phase: ADMISSION_PHASES.ERROR,
    keepPendingIntent: false,
    feedback: {
      code: normalized.code,
      variant: /** @type {const} */ ("error"),
      badgeLabel: "Không thể soát vé",
      title: "Yêu cầu soát vé không hợp lệ",
      description:
        "Không thể xử lý mã QR này. Vui lòng kiểm tra lại thao tác và thử lại.",
      requestId: normalized.requestId,
    },
  };
}

/**
 * @typedef {{
 *   phase: string,
 *   qrInput: string,
 *   pendingIntent: { qrPayload: string, idempotencyKey: string } | null,
 *   activeAttemptId: number | null,
 *   reconciling: boolean,
 *   result: any,
 *   feedback: {
 *     code: string | null,
 *     variant: "neutral" | "success" | "warning" | "error" | "info",
 *     badgeLabel: string,
 *     title: string,
 *     description: string,
 *     priorCheckInAt?: string | null,
 *     priorCheckedInBy?: string | null,
 *     priorSeatLabels?: string | null,
 *     retryAfterSeconds?: number | null,
 *     requestId?: string | null,
 *   } | null,
 * }} AdmissionState
 */

/**
 * Create the initial `ADMISSION-01` state.
 * @returns {AdmissionState}
 */
export function createInitialAdmissionState() {
  return {
    phase: ADMISSION_PHASES.READY,
    qrInput: "",
    pendingIntent: null,
    activeAttemptId: null,
    reconciling: false,
    result: null,
    feedback: null,
  };
}

/**
 * Pure reducer managing `ADMISSION-01` through `ADMISSION-11` transitions.
 * @param {AdmissionState} state
 * @param {any} action
 * @returns {AdmissionState}
 */
export function admissionReducer(state, action) {
  const hasUnresolvedIntent = Boolean(state.pendingIntent);

  switch (action.type) {
    case "SET_INPUT": {
      if (state.phase === ADMISSION_PHASES.VERIFYING || hasUnresolvedIntent) {
        return state;
      }
      const nextValue = typeof action.value === "string" ? action.value : "";
      if (state.phase === ADMISSION_PHASES.INCOMPLETE_INPUT) {
        return {
          ...state,
          phase: ADMISSION_PHASES.READY,
          qrInput: nextValue,
          feedback: null,
        };
      }
      return {
        ...state,
        qrInput: nextValue,
      };
    }

    case "SUBMIT_INCOMPLETE":
      if (state.phase === ADMISSION_PHASES.VERIFYING || hasUnresolvedIntent) {
        return state;
      }
      return {
        ...state,
        phase: ADMISSION_PHASES.INCOMPLETE_INPUT,
        reconciling: false,
        feedback: {
          code: null,
          variant: "warning",
          badgeLabel: "Thiếu mã QR",
          title: "Chưa nhập đầy đủ mã QR vé",
          description: "Vui lòng quét hoặc nhập đầy đủ mã QR vé trước khi xác nhận.",
          requestId: null,
        },
      };

    case "START_VERIFY":
      if (state.phase === ADMISSION_PHASES.VERIFYING) {
        return state;
      }
      if (hasUnresolvedIntent && !action.reconciling) {
        return state;
      }
      return {
        ...state,
        phase: ADMISSION_PHASES.VERIFYING,
        reconciling: Boolean(action.reconciling),
        activeAttemptId: action.attemptId ?? state.activeAttemptId,
        pendingIntent: {
          qrPayload: action.qrPayload,
          idempotencyKey: action.idempotencyKey,
        },
        result: null,
        feedback: {
          code: null,
          variant: "info",
          badgeLabel: "Đang kiểm tra",
          title: action.reconciling
            ? "Đang kiểm tra lại trạng thái soát vé…"
            : "Đang xác minh mã QR vé…",
          description: "Vui lòng chờ hệ thống xác nhận kết quả trước khi quét vé tiếp theo.",
          requestId: null,
        },
      };

    case "ADMIT_SUCCESS":
      if (
        action.attemptId !== undefined &&
        state.activeAttemptId !== null &&
        action.attemptId !== state.activeAttemptId
      ) {
        return state;
      }
      return {
        ...state,
        phase: ADMISSION_PHASES.ADMITTED,
        qrInput: "",
        pendingIntent: null,
        activeAttemptId: null,
        reconciling: false,
        result: action.payload,
        feedback: {
          code: null,
          variant: "success",
          badgeLabel: "Đã soát vé",
          title: action.payload?.replayed
            ? "Đã xác nhận vé đã được soát trước đó"
            : "Soát vé thành công — Cho phép vào rạp",
          description:
            "Vé đã được ghi nhận vào rạp. Không hỗ trợ hoàn tác soát vé.",
          requestId: null,
        },
      };

    case "ADMIT_ERROR": {
      if (
        action.attemptId !== undefined &&
        state.activeAttemptId !== null &&
        action.attemptId !== state.activeAttemptId
      ) {
        return state;
      }
      const outcome = mapCheckInErrorToOutcome(action.error, {
        reconciling: state.reconciling,
      });
      return {
        ...state,
        phase: outcome.phase,
        qrInput: outcome.keepPendingIntent ? state.qrInput : "",
        pendingIntent: outcome.keepPendingIntent ? state.pendingIntent : null,
        activeAttemptId: null,
        reconciling: false,
        result: null,
        feedback: outcome.feedback,
      };
    }

    case "RESET_FOR_NEXT_SCAN":
      if (state.phase === ADMISSION_PHASES.VERIFYING || hasUnresolvedIntent) {
        return state;
      }
      return createInitialAdmissionState();

    default:
      return state;
  }
}
