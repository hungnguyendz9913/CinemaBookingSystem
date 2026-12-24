const HTML_ESCAPE_MAP = Object.freeze({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
});

/**
 * Strictly HTML-escape untrusted string data before embedding into HTML templates (SEC-04).
 * @param {string} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/**
 * Validate that a verification link belongs to the configured APP_ORIGIN, targets /verify-email,
 * contains no query string, and carries the proof strictly in the URL fragment.
 * @param {string} rawUrl
 * @param {string} appOrigin
 * @returns {string}
 */
export function validateVerificationUrl(rawUrl, appOrigin) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid verificationUrl format");
  }

  const expectedOrigin = new URL(appOrigin).origin;
  if (parsed.origin !== expectedOrigin) {
    throw new Error("verificationUrl origin does not match APP_ORIGIN");
  }
  if (parsed.pathname !== "/verify-email") {
    throw new Error("verificationUrl path must be /verify-email");
  }
  if (parsed.search.length > 0) {
    throw new Error("verificationUrl must not contain query parameters");
  }
  if (!parsed.hash || parsed.hash.length <= 1) {
    throw new Error("verificationUrl must include a non-empty fragment token");
  }

  return parsed.toString();
}

/** @param {string} rawUrl @param {string} appOrigin */
export function validateActivationUrl(rawUrl, appOrigin) {
  const safeUrl = validateVerificationUrl(rawUrl, appOrigin);
  const url = new URL(safeUrl);
  if (url.username || url.password || !/^#token=[A-Za-z0-9_-]+$/.test(url.hash)) {
    throw new Error("activationUrl must contain a single non-empty token and no URL credentials");
  }
  return safeUrl;
}

/**
 * Build a deterministic RFC-5322 Message-ID preserved across SMTP retries for a logical job.
 * @param {string} deliveryId
 * @param {string} emailFrom
 * @returns {string}
 */
export function buildJobMessageId(deliveryId, emailFrom) {
  const domainPart = emailFrom.includes("@")
    ? emailFrom.split("@").pop().trim().replace(/[^A-Za-z0-9.-]/g, "")
    : "cinema.local";
  const safeDomain = domainPart || "cinema.local";
  return `<notif-${deliveryId}@${safeDomain}>`;
}

/**
 * Render the HTML-escaped email_verification email and plain-text fallback.
 * @param {{
 *   fullName: string,
 *   verificationUrl: string,
 *   expiresInHours: number,
 *   appOrigin: string,
 *   invitation?: boolean,
 * }} params
 */
export function renderEmailVerificationTemplate({
  fullName,
  verificationUrl,
  expiresInHours,
  appOrigin,
  invitation = false,
}) {
  const validateUrl = invitation ? validateActivationUrl : validateVerificationUrl;
  const safeUrl = validateUrl(verificationUrl, appOrigin);
  const escapedName = escapeHtml(fullName);
  const escapedUrl = escapeHtml(safeUrl);
  const hours = Number(expiresInHours);

  const subject = invitation ? "Lời mời kích hoạt tài khoản Cinema Booking System" : "Xác thực tài khoản Cinema Booking System";
  const intro = invitation
    ? "Bạn được mời tham gia vận hành tại Cinema Booking System."
    : "Cảm ơn bạn đã đăng ký tài khoản tại Cinema Booking System.";
  const heading = invitation ? "Kích hoạt tài khoản nhân viên" : "Xác thực tài khoản của bạn";
  const text = [
    `Xin chào ${fullName},`,
    "",
    intro,
    `Vui lòng mở liên kết sau trong vòng ${hours} giờ để xác thực email và thiết lập mật khẩu:`,
    safeUrl,
    "",
    invitation ? "Nếu bạn không nhận ra lời mời, hãy bỏ qua email này." : "Nếu bạn không yêu cầu đăng ký, hãy bỏ qua email này.",
  ].join("\n");

  const html = [
    "<!doctype html>",
    '<html lang="vi">',
    '<body style="font-family: Arial, sans-serif; color: #0F172A; background: #F8FAFC; padding: 24px;">',
    '  <div style="max-width: 560px; margin: 0 auto; background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 8px; padding: 24px;">',
    `    <h1 style="font-size: 20px; margin: 0 0 12px; color: #0F172A;">${heading}</h1>`,
    `    <p style="margin: 0 0 16px;">Xin chào <strong>${escapedName}</strong>,</p>`,
    `    <p style="margin: 0 0 16px;">${intro} Nhấn vào nút bên dưới để xác thực địa chỉ email và thiết lập mật khẩu. Liên kết có hiệu lực trong <strong>${hours} giờ</strong> và chỉ sử dụng một lần.</p>`,
    `    <p style="margin: 0 0 20px;"><a href="${escapedUrl}" style="display: inline-block; background: #B91C1C; color: #FFFFFF; text-decoration: none; padding: 12px 20px; border-radius: 6px; font-weight: 600;">Xác thực email &amp; đặt mật khẩu</a></p>`,
    `    <p style="margin: 0 0 8px; font-size: 13px; color: #475569;">Nếu nút không hoạt động, hãy sao chép và mở liên kết sau trên trình duyệt:</p>`,
    `    <p style="margin: 0 0 16px; font-size: 13px; word-break: break-all;"><a href="${escapedUrl}">${escapedUrl}</a></p>`,
    `    <p style="margin: 0; font-size: 12px; color: #64748B;">Nếu bạn không thực hiện yêu cầu này, bạn có thể bỏ qua email này.</p>`,
    "  </div>",
    "</body>",
    "</html>",
  ].join("\n");

  return { subject, text, html };
}
