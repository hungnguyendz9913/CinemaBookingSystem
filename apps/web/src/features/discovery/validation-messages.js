import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { formatRateLimitMessage } from "../auth/validation-messages.js";

/**
 * Map a discovery API error into Vietnamese feedback (`COMMON-05/06/11/12`).
 * @param {any} err
 * @param {{ context?: "movies" | "suggestions" | "detail" | "showtimes" }} [options]
 * @returns {{
 *   kind: "not_found" | "rate_limit" | "validation" | "load_error",
 *   variant: "error" | "warning",
 *   title: string,
 *   message: string,
 *   retryAfterSeconds?: number | null,
 * }}
 */
export function mapDiscoveryApiError(err, { context = "movies" } = {}) {
  const code = err?.code;
  const status = err?.status;

  if (code === ERROR_CODES.RESOURCE_NOT_FOUND || status === 404) {
    return {
      kind: "not_found",
      variant: "warning",
      title: "Không tìm thấy nội dung",
      message:
        context === "detail"
          ? "Phim không tồn tại hoặc đã ngừng chiếu khỏi danh mục công khai."
          : "Không tìm thấy dữ liệu yêu cầu.",
    };
  }

  if (code === ERROR_CODES.RATE_LIMIT_EXCEEDED || status === 429) {
    return {
      kind: "rate_limit",
      variant: "warning",
      title: "Thao tác quá nhanh",
      message: formatRateLimitMessage(
        err?.retryAfterSeconds ?? null,
        context === "suggestions" ? "tìm kiếm gợi ý" : "gửi yêu cầu",
      ),
      retryAfterSeconds: err?.retryAfterSeconds ?? null,
    };
  }

  if (code === ERROR_CODES.VALIDATION_ERROR || status === 422) {
    const firstDetail = Array.isArray(err?.details) ? err.details[0] : null;
    const fieldHint =
      firstDetail?.field === "date"
        ? "Ngày chiếu không hợp lệ (cần đúng định dạng YYYY-MM-DD)."
        : firstDetail?.field === "q"
          ? "Từ khóa tìm kiếm phải dài từ 1 đến 100 ký tự."
          : "Tham số lọc hoặc tìm kiếm không hợp lệ. Hãy kiểm tra lại hoặc xóa bộ lọc.";

    return {
      kind: "validation",
      variant: "warning",
      title: "Bộ lọc không hợp lệ",
      message: fieldHint,
    };
  }

  return {
    kind: "load_error",
    variant: "error",
    title: "Không thể tải dữ liệu",
    message:
      err?.status === 0
        ? err.message
        : "Đã xảy ra lỗi khi tải dữ liệu công khai. Vui lòng thử lại.",
  };
}
