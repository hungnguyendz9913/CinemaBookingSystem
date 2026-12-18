import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";

/**
 * Translate Zod / shared schema English validation messages into clear Vietnamese copy (ARC-07).
 * @param {"email" | "fullName" | "password" | "confirmPassword" | string} field
 * @param {string | undefined} rawMessage
 * @returns {string}
 */
export function localizeFieldError(field, rawMessage) {
  if (!rawMessage) return "Giá trị không hợp lệ.";
  const msg = rawMessage.toLowerCase();

  if (field === "email") {
    if (msg.includes("too_big") || msg.includes("255")) {
      return "Email tối đa 255 ký tự.";
    }
    return "Địa chỉ email không hợp lệ.";
  }

  if (field === "fullName") {
    if (msg.includes("control")) {
      return "Họ tên không được chứa ký tự điều khiển.";
    }
    if (msg.includes("150")) {
      return "Họ tên tối đa 150 ký tự.";
    }
    return "Họ tên phải có tối thiểu 2 ký tự.";
  }

  if (field === "password") {
    if (msg.includes("match email") || msg.includes("full name")) {
      return "Mật khẩu không được trùng với email hoặc họ tên của tài khoản.";
    }
    if (msg.includes("72")) {
      return "Mật khẩu tối đa 72 byte UTF-8.";
    }
    if (msg.includes("8")) {
      return "Mật khẩu phải có ít nhất 8 byte UTF-8.";
    }
    if (msg.includes("required")) {
      return "Vui lòng nhập mật khẩu.";
    }
    return rawMessage;
  }

  if (field === "confirmPassword") {
    return rawMessage;
  }

  return rawMessage;
}

/**
 * Format server rate-limit guidance for `COMMON-11`.
 * @param {number | null | undefined} retryAfterSeconds
 * @param {string} actionLabel
 */
export function formatRateLimitMessage(retryAfterSeconds, actionLabel) {
  if (typeof retryAfterSeconds === "number" && retryAfterSeconds > 0) {
    return `Bạn đã ${actionLabel} quá nhiều lần. Vui lòng thử lại sau ${retryAfterSeconds} giây.`;
  }
  return `Bạn đã ${actionLabel} quá nhiều lần. Vui lòng chờ một lúc rồi thử lại.`;
}

/**
 * Map Core auth API errors into safe Vietnamese UI alerts (SEC-08, ui-states.md AUTH-*).
 * @param {any} err
 * @param {"login" | "register" | "resend" | "verify"} context
 */
export function mapAuthApiError(err, context) {
  const code = err?.code;
  const status = err?.status;

  if (code === ERROR_CODES.RATE_LIMIT_EXCEEDED || status === 429) {
    const actionLabel =
      context === "login"
        ? "thử đăng nhập"
        : context === "verify"
          ? "thử xác thực"
          : "gửi yêu cầu";
    return {
      variant: /** @type {"warning"} */ ("warning"),
      title: "Tạm thời giới hạn thao tác",
      message: formatRateLimitMessage(err?.retryAfterSeconds, actionLabel),
      retryAfterSeconds: err?.retryAfterSeconds ?? 60,
    };
  }

  if (context === "login") {
    if (code === ERROR_CODES.AUTH_ACCOUNT_LOCKED || status === 403) {
      return {
        variant: /** @type {"error"} */ ("error"),
        title: "Tài khoản đang bị khóa",
        message:
          "Tài khoản của bạn hiện đang bị khóa. Vui lòng liên hệ quản trị viên để được hỗ trợ.",
      };
    }
    if (code === ERROR_CODES.AUTH_INVALID_CREDENTIALS || status === 401) {
      return {
        variant: /** @type {"error"} */ ("error"),
        title: "Không thể đăng nhập",
        message:
          "Email hoặc mật khẩu không đúng, hoặc tài khoản chưa được xác thực email. Vui lòng kiểm tra lại thông tin hoặc mở liên kết xác thực trong hộp thư.",
      };
    }
  }

  if (context === "verify") {
    if (code === ERROR_CODES.AUTH_VERIFICATION_INVALID || status === 400) {
      return {
        variant: /** @type {"error"} */ ("error"),
        title: "Liên kết xác thực không hợp lệ",
        message:
          "Liên kết xác thực không hợp lệ, đã được sử dụng, đã bị thay thế hoặc đã hết hạn.",
      };
    }
  }

  return {
    variant: /** @type {"error"} */ ("error"),
    title: "Không thể hoàn tất thao tác",
    message:
      "Hệ thống tạm thời không thể xử lý yêu cầu lúc này. Vui lòng thử lại sau.",
  };
}
