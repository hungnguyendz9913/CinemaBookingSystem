import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { formatRateLimitMessage } from "../auth/validation-messages.js";

/**
 * Translate Zod or Core validation messages for Admin catalog fields into Vietnamese (`ARC-07`).
 * @param {string} field
 * @param {string | undefined} rawMessage
 * @returns {string}
 */
export function localizeCatalogFieldError(field, rawMessage) {
  if (!rawMessage) {
    return "Giá trị không hợp lệ.";
  }
  const msg = rawMessage.toLowerCase();

  if (field === "name") {
    if (msg.includes("control")) {
      return "Tên thể loại không được chứa ký tự điều khiển.";
    }
    if (msg.includes("letter or number")) {
      return "Tên thể loại phải chứa ít nhất một chữ cái hoặc chữ số.";
    }
    if (msg.includes("100") || msg.includes("too_big")) {
      return "Tên thể loại tối đa 100 ký tự.";
    }
    if (msg.includes("already") || msg.includes("tồn tại") || msg.includes("duplicate")) {
      return "Tên thể loại này đã tồn tại.";
    }
    return "Vui lòng nhập tên thể loại hợp lệ (1–100 ký tự).";
  }

  if (field === "title") {
    if (msg.includes("control")) {
      return "Tên phim không được chứa ký tự điều khiển.";
    }
    if (msg.includes("255") || msg.includes("too_big")) {
      return "Tên phim tối đa 255 ký tự.";
    }
    return "Vui lòng nhập tên phim (1–255 ký tự).";
  }

  if (field === "description") {
    if (msg.includes("null")) {
      return "Mô tả phim không hợp lệ.";
    }
    return "Vui lòng nhập mô tả phim (không được để trống).";
  }

  if (field === "durationMinutes") {
    if (msg.includes("32-bit") || msg.includes("2147483647")) {
      return "Thời lượng phim vượt quá giới hạn cho phép.";
    }
    return "Thời lượng phim phải là số nguyên dương (phút).";
  }

  if (field === "genreIds") {
    if (msg.includes("unique")) {
      return "Danh sách thể loại không được trùng lặp.";
    }
    return "Một hoặc nhiều thể loại được chọn không tồn tại.";
  }

  if (field === "posterUrl") {
    return "URL poster phải là link HTTPS Cloudinary đúng cấu hình của nhóm, có phiên bản (v<số>) và không chứa transformation (tối đa 500 ký tự).";
  }

  return rawMessage;
}

/**
 * Map Core catalog API errors to Vietnamese UI feedback descriptors (`OPERATIONS-03`, `COMMON-10/11/12/13`).
 * @param {any} err
 * @param {{ action?: "list" | "create" | "update" | "archive" | "restore" }} [options]
 * @returns {{ variant: "error" | "warning" | "info", title: string, message: string, isUnknownOutcome?: boolean }}
 */
export function mapCatalogApiError(err, { action = "create" } = {}) {
  const code = err?.code;
  const status = err?.status;

  if (code === ERROR_CODES.CATALOG_IN_USE || (status === 409 && action === "archive")) {
    return {
      variant: "warning",
      title: "Không thể lưu trữ phim",
      message:
        "Không thể lưu trữ phim vì đang có suất chiếu mở bán hoặc đang chiếu. Trạng thái phim vẫn được giữ là Đang hoạt động.",
    };
  }

  if (code === ERROR_CODES.CONFLICT || status === 409) {
    return {
      variant: "error",
      title: "Dữ liệu bị trùng hoặc xung đột",
      message:
        err?.message ||
        "Dữ liệu vừa thay đổi hoặc bị trùng. Vui lòng tải lại và kiểm tra trước khi thử lại.",
    };
  }

  if (code === ERROR_CODES.RESOURCE_NOT_FOUND || status === 404) {
    return {
      variant: "error",
      title: "Không tìm thấy dữ liệu",
      message: "Bản ghi không tồn tại hoặc không thuộc quyền truy cập của bạn.",
    };
  }

  if (code === ERROR_CODES.RATE_LIMIT_EXCEEDED || status === 429) {
    return {
      variant: "warning",
      title: "Thao tác quá nhanh",
      message: formatRateLimitMessage(
        err?.retryAfterSeconds,
        "gửi quá nhiều yêu cầu",
      ),
    };
  }

  if (status === 0 || code === "NETWORK_ERROR" || (status >= 500 && action !== "list")) {
    return {
      variant: "warning",
      title: "Chưa xác nhận được kết quả lưu",
      message:
        "Kết nối tới máy chủ bị gián đoạn hoặc quá thời gian chờ. Vui lòng tải lại dữ liệu để kiểm tra trạng thái mới nhất trước khi gửi lại.",
      isUnknownOutcome: true,
    };
  }

  return {
    variant: "error",
    title: "Không thể hoàn tất thao tác",
    message: err?.message || "Đã xảy ra lỗi không mong muốn. Vui lòng thử lại.",
  };
}

/**
 * Map direct poster upload errors (client validation, ADM-16B, or Cloudinary XHR) to Vietnamese messages (#83).
 * @param {any} err
 * @returns {string}
 */
export function mapPosterUploadError(err) {
  const code = err?.code;
  const status = err?.status;

  if (code === "INVALID_TYPE") {
    return "Định dạng tệp không hợp lệ. Vui lòng chọn ảnh JPG, PNG hoặc WebP.";
  }
  if (code === "FILE_EMPTY") {
    return "Tệp ảnh đang rỗng hoặc không hợp lệ. Vui lòng chọn tệp khác.";
  }
  if (code === "FILE_TOO_LARGE") {
    return "Dung lượng ảnh vượt quá giới hạn tối đa 10 MB.";
  }
  if (code === "UPLOAD_ABORTED" || err?.name === "AbortError") {
    return "Đã hủy tải ảnh poster lên.";
  }
  if (code === ERROR_CODES.AUTH_FORBIDDEN || status === 403 || status === 401) {
    return "Bạn không có quyền tải ảnh poster. Vui lòng đăng nhập lại bằng tài khoản Quản trị viên.";
  }
  if (code === ERROR_CODES.RATE_LIMIT_EXCEEDED || status === 429) {
    return formatRateLimitMessage(
      err?.retryAfterSeconds,
      "yêu cầu tải ảnh quá nhiều lần",
    );
  }
  if (status === 503) {
    return "Dịch vụ tải ảnh poster chưa được cấu hình trên máy chủ. Bạn vẫn có thể dán URL Cloudinary thủ công.";
  }
  if (code === "NETWORK_ERROR" || status === 0) {
    return "Không thể kết nối tới dịch vụ tải ảnh. Vui lòng kiểm tra mạng và thử lại.";
  }
  if (code === "INVALID_RESPONSE_URL" || code === "INVALID_SIGNATURE") {
    return "Phản hồi tải ảnh không hợp lệ so với cấu hình Cloudinary của hệ thống.";
  }
  return "Tải ảnh poster thất bại. Vui lòng thử lại hoặc dán URL Cloudinary hợp lệ.";
}
