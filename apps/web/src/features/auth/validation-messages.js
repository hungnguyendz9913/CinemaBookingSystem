import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";

/**
 * Translate Zod / shared schema English validation messages into clear Vietnamese copy (ARC-07).
 * @param {"email" | "fullName" | "password" | "confirmPassword" | "currentPassword" | "newPassword" | "confirmNewPassword" | string} field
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

  if (field === "currentPassword") {
    if (
      msg.includes("required") ||
      msg.includes("too_small") ||
      msg.includes("expected string")
    ) {
      return "Vui lòng nhập mật khẩu hiện tại.";
    }
    return rawMessage;
  }

  if (field === "password" || field === "newPassword") {
    if (msg.includes("different from current")) {
      return "Mật khẩu mới phải khác mật khẩu hiện tại.";
    }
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

  if (field === "confirmPassword" || field === "confirmNewPassword") {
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
 * Map Core auth API errors into safe Vietnamese UI alerts (SEC-08, ui-states.md AUTH-*, EXT-AUTH-*).
 * @param {any} err
 * @param {"login" | "register" | "resend" | "verify" | "change_password" | "forgot_password" | "reset_password" | "google_oauth" | "google_link"} context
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
          : context === "change_password"
            ? "thử đổi mật khẩu"
            : context === "forgot_password"
              ? "gửi yêu cầu khôi phục mật khẩu"
              : context === "reset_password"
                ? "thử đặt lại mật khẩu"
                : context === "google_oauth"
                  ? "thử xác thực Google"
                  : context === "google_link"
                    ? "thử liên kết tài khoản Google"
                    : "gửi yêu cầu";
    return {
      variant: /** @type {"warning"} */ ("warning"),
      title: "Tạm thời giới hạn thao tác",
      message: formatRateLimitMessage(err?.retryAfterSeconds, actionLabel),
      retryAfterSeconds: err?.retryAfterSeconds ?? 60,
    };
  }

  if (code === ERROR_CODES.AUTH_OAUTH_CANCELLED) {
    return {
      variant: /** @type {"info"} */ ("info"),
      title: "Đã hủy xác thực Google",
      message:
        "Bạn đã hủy quá trình xác thực với Google. Tài khoản và phiên hiện tại không có thay đổi nào.",
    };
  }

  if (code === ERROR_CODES.AUTH_OAUTH_INVALID) {
    return {
      variant: /** @type {"error"} */ ("error"),
      title: "Phiên xác thực Google không hợp lệ",
      message:
        "Yêu cầu xác thực Google không hợp lệ, đã hết hạn hoặc đã được sử dụng. Vui lòng thử lại từ đầu.",
    };
  }

  if (code === ERROR_CODES.AUTH_OAUTH_INELIGIBLE) {
    return {
      variant: /** @type {"error"} */ ("error"),
      title: "Không thể đăng nhập bằng Google",
      message:
        "Không thể đăng nhập bằng tài khoản Google này. Vui lòng đăng nhập bằng email và mật khẩu hiện có hoặc đăng ký tài khoản bằng xác thực email.",
    };
  }

  if (code === ERROR_CODES.AUTH_OAUTH_LINK_CONFLICT) {
    return {
      variant: /** @type {"error"} */ ("error"),
      title: "Không thể liên kết tài khoản Google",
      message:
        "Tài khoản Google này không khớp với email tài khoản hiện tại hoặc đã được liên kết trước đó. Tài khoản và phiên đăng nhập hiện tại của bạn vẫn được giữ nguyên.",
    };
  }

  if (code === ERROR_CODES.AUTH_OAUTH_UNAVAILABLE) {
    return {
      variant: /** @type {"warning"} */ ("warning"),
      title: "Đăng nhập Google tạm thời không khả dụng",
      message:
        "Dịch vụ xác thực Google hiện tạm thời không khả dụng. Vui lòng thử lại sau hoặc sử dụng email và mật khẩu.",
    };
  }

  if (context === "google_link") {
    if (
      code === ERROR_CODES.AUTH_SESSION_REVOKED ||
      code === ERROR_CODES.AUTH_UNAUTHORIZED ||
      code === ERROR_CODES.AUTH_TOKEN_EXPIRED ||
      code === ERROR_CODES.AUTH_TOKEN_REUSED
    ) {
      return {
        variant: /** @type {"error"} */ ("error"),
        title: "Phiên đăng nhập đã thay đổi hoặc hết hiệu lực",
        message:
          "Phiên đăng nhập của bạn đã kết thúc trước khi hoàn tất liên kết Google. Vui lòng đăng nhập lại và thử lại.",
      };
    }
    if (code === ERROR_CODES.AUTH_INVALID_CREDENTIALS || status === 401) {
      return {
        variant: /** @type {"error"} */ ("error"),
        title: "Mật khẩu hiện tại không đúng",
        message:
          "Mật khẩu hiện tại bạn nhập không chính xác. Phiên đăng nhập hiện tại của bạn vẫn được giữ nguyên.",
      };
    }
    if (code === ERROR_CODES.AUTH_FORBIDDEN || status === 403) {
      return {
        variant: /** @type {"error"} */ ("error"),
        title: "Không thể liên kết tài khoản Google",
        message:
          "Tài khoản hiện tại không đủ điều kiện để liên kết thêm tài khoản Google.",
      };
    }
  }

  if (context === "change_password") {
    if (code === ERROR_CODES.AUTH_INVALID_CREDENTIALS || status === 401) {
      if (
        code === ERROR_CODES.AUTH_SESSION_REVOKED ||
        code === ERROR_CODES.AUTH_UNAUTHORIZED ||
        code === ERROR_CODES.AUTH_TOKEN_EXPIRED
      ) {
        return {
          variant: /** @type {"error"} */ ("error"),
          title: "Phiên đăng nhập đã kết thúc",
          message:
            "Phiên đăng nhập của bạn đã hết hạn hoặc bị thu hồi. Vui lòng đăng nhập lại.",
        };
      }
      return {
        variant: /** @type {"error"} */ ("error"),
        title: "Mật khẩu hiện tại không đúng",
        message:
          "Mật khẩu hiện tại bạn nhập không chính xác. Vui lòng kiểm tra lại và thử lại.",
      };
    }
    if (code === ERROR_CODES.AUTH_FORBIDDEN || status === 403) {
      return {
        variant: /** @type {"error"} */ ("error"),
        title: "Không thể đổi mật khẩu cục bộ",
        message:
          "Tài khoản này đang đăng nhập bằng Google và hiện chưa có mật khẩu cục bộ để thay đổi.",
      };
    }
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

  if (context === "reset_password") {
    if (code === ERROR_CODES.AUTH_VERIFICATION_INVALID || status === 400) {
      return {
        variant: /** @type {"error"} */ ("error"),
        title: "Liên kết đặt lại mật khẩu không hợp lệ",
        message:
          "Liên kết đặt lại mật khẩu không hợp lệ, đã được sử dụng, đã bị thay thế hoặc đã hết hạn.",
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
