import QRCode from "qrcode";
import { NOTIFICATION_TEMPLATE_TYPES } from "@cinema-booking-system/shared/contracts";
import {
  formatCinemaDate,
  formatCinemaTime,
} from "@cinema-booking-system/shared/formatters";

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
 * Validate a proof/confirmation link pinned to APP_ORIGIN with no query string and a non-empty fragment token.
 * @param {string} rawUrl
 * @param {string} appOrigin
 * @param {{ fieldLabel: string, exactPath?: string }} options
 * @returns {string}
 */
function validateOriginFragmentUrl(rawUrl, appOrigin, { fieldLabel, exactPath }) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid ${fieldLabel} format`);
  }

  const expectedOrigin = new URL(appOrigin).origin;
  if (parsed.origin !== expectedOrigin) {
    throw new Error(`${fieldLabel} origin does not match APP_ORIGIN`);
  }
  if (exactPath && parsed.pathname !== exactPath) {
    throw new Error(`${fieldLabel} path must be ${exactPath}`);
  }
  if (!exactPath && (!parsed.pathname || parsed.pathname === "/")) {
    throw new Error(`${fieldLabel} must include an application path`);
  }
  if (parsed.search.length > 0) {
    throw new Error(`${fieldLabel} must not contain query parameters`);
  }
  if (!parsed.hash || parsed.hash.length <= 1) {
    throw new Error(`${fieldLabel} must include a non-empty fragment token`);
  }

  return parsed.toString();
}

/**
 * Validate that a verification link belongs to the configured APP_ORIGIN, targets /verify-email,
 * contains no query string, and carries the proof strictly in the URL fragment.
 * @param {string} rawUrl
 * @param {string} appOrigin
 * @returns {string}
 */
export function validateVerificationUrl(rawUrl, appOrigin) {
  return validateOriginFragmentUrl(rawUrl, appOrigin, {
    fieldLabel: "verificationUrl",
    exactPath: "/verify-email",
  });
}

/** @param {string} rawUrl @param {string} appOrigin */
export function validateActivationUrl(rawUrl, appOrigin) {
  const safeUrl = validateOriginFragmentUrl(rawUrl, appOrigin, {
    fieldLabel: "activationUrl",
    exactPath: "/verify-email",
  });
  const url = new URL(safeUrl);
  if (url.username || url.password || !/^#token=[A-Za-z0-9_-]+$/.test(url.hash)) {
    throw new Error("activationUrl must contain a single non-empty token and no URL credentials");
  }
  return safeUrl;
}

/**
 * Validate that a password-reset link belongs to the configured APP_ORIGIN, targets /reset-password,
 * contains no query string, and carries the one-time proof strictly in the URL fragment (`BR-110`, `SEC-08`).
 * @param {string} rawUrl
 * @param {string} appOrigin
 * @returns {string}
 */
export function validatePasswordResetUrl(rawUrl, appOrigin) {
  return validateOriginFragmentUrl(rawUrl, appOrigin, {
    fieldLabel: "resetUrl",
    exactPath: "/reset-password",
  });
}

/**
 * Validate that an email-change confirmation link belongs to APP_ORIGIN, has no query string,
 * and carries its one-time proof strictly in the URL fragment (API Design §7.2, BR-111).
 * @param {string} rawUrl
 * @param {string} appOrigin
 * @returns {string}
 */
export function validateEmailChangeConfirmationUrl(rawUrl, appOrigin) {
  const url = validateOriginFragmentUrl(rawUrl, appOrigin, {
    fieldLabel: "confirmationUrl",
    exactPath: "/account/confirm-email",
  });
  if (!/^#proof=[A-Za-z0-9_-]+$/.test(new URL(url).hash)) {
    throw new Error("confirmationUrl must contain a single proof fragment");
  }
  return url;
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
 * Wrap escaped HTML body content inside the shared Vietnamese Light Mode email frame.
 * @param {{ heading: string, contentHtml: string, footerHtml?: string }} params
 * @returns {string}
 */
function wrapEmailLayout({ heading, contentHtml, footerHtml = "" }) {
  return [
    "<!doctype html>",
    '<html lang="vi">',
    '<body style="font-family: Arial, sans-serif; color: #0F172A; background: #F8FAFC; padding: 24px; margin: 0;">',
    '  <div style="max-width: 600px; margin: 0 auto; background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 8px; padding: 24px;">',
    `    <h1 style="font-size: 20px; margin: 0 0 12px; color: #0F172A;">${heading}</h1>`,
    contentHtml,
    footerHtml,
    "  </div>",
    "</body>",
    "</html>",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Format an ISO instant in Asia/Ho_Chi_Minh as `{ date, time, combined }`.
 * @param {string | Date} instant
 */
function formatLocalizedVietnamInstant(instant) {
  const date = formatCinemaDate(instant);
  const time = formatCinemaTime(instant);
  return { date, time, combined: `${date} lúc ${time}` };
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
  const text = [
    `Xin chào ${fullName},`,
    "",
    intro,
    `Vui lòng mở liên kết sau trong vòng ${hours} giờ để xác thực email và thiết lập mật khẩu:`,
    safeUrl,
    "",
    invitation ? "Nếu bạn không nhận ra lời mời, hãy bỏ qua email này." : "Nếu bạn không yêu cầu đăng ký, hãy bỏ qua email này.",
  ].join("\n");

  const html = wrapEmailLayout({
    heading: invitation ? "Kích hoạt tài khoản nhân viên" : "Xác thực tài khoản của bạn",
    contentHtml: [
      `    <p style="margin: 0 0 16px;">Xin chào <strong>${escapedName}</strong>,</p>`,
      `    <p style="margin: 0 0 16px;">${intro} Nhấn vào nút bên dưới để xác thực địa chỉ email và thiết lập mật khẩu. Liên kết có hiệu lực trong <strong>${hours} giờ</strong> và chỉ sử dụng một lần.</p>`,
      `    <p style="margin: 0 0 20px;"><a href="${escapedUrl}" style="display: inline-block; background: #B91C1C; color: #FFFFFF; text-decoration: none; padding: 12px 20px; border-radius: 6px; font-weight: 600;">Xác thực email &amp; đặt mật khẩu</a></p>`,
      `    <p style="margin: 0 0 8px; font-size: 13px; color: #475569;">Nếu nút không hoạt động, hãy sao chép và mở liên kết sau trên trình duyệt:</p>`,
      `    <p style="margin: 0 0 16px; font-size: 13px; word-break: break-all;"><a href="${escapedUrl}">${escapedUrl}</a></p>`,
    ].join("\n"),
    footerHtml:
      '    <p style="margin: 0; font-size: 12px; color: #64748B;">Nếu bạn không thực hiện yêu cầu này, bạn có thể bỏ qua email này.</p>',
  });

  return { subject, text, html, attachments: [] };
}

/**
 * Render the HTML-escaped Vietnamese electronic ticket email with inline CID PNG QR images (FR-08, DEC-07).
 * @param {{
 *   bookingId: string,
 *   bookingCode: string,
 *   movieTitle: string,
 *   cinemaName: string,
 *   roomName: string,
 *   scheduledStart: string,
 *   tickets: Array<{ ticketId: string, seatLabels: string[], qrPayload: string }>,
 * }} data
 */
export async function renderTicketETicketsTemplate(data) {
  const showtime = formatLocalizedVietnamInstant(data.scheduledStart);
  const safeMovieTitle = escapeHtml(data.movieTitle);
  const safeCinemaName = escapeHtml(data.cinemaName);
  const safeRoomName = escapeHtml(data.roomName);
  const safeBookingCode = escapeHtml(data.bookingCode);
  const safeShowtimeDate = escapeHtml(showtime.date);
  const safeShowtimeTime = escapeHtml(showtime.time);

  /** @type {Array<{ filename: string, content: Buffer, contentType: string, contentDisposition: "inline", cid: string }>} */
  const attachments = [];
  /** @type {string[]} */
  const ticketHtmlBlocks = [];
  /** @type {string[]} */
  const ticketTextLines = [];

  for (let i = 0; i < data.tickets.length; i += 1) {
    const ticket = data.tickets[i];
    const cid = `ticket-qr-${i}@cinema.local`;
    const pngBuffer = await QRCode.toBuffer(ticket.qrPayload, {
      type: "png",
      margin: 4,
      width: 240,
      errorCorrectionLevel: "M",
      color: { dark: "#0F172A", light: "#FFFFFF" },
    });
    attachments.push({
      filename: `ticket-qr-${i + 1}.png`,
      content: pngBuffer,
      contentType: "image/png",
      contentDisposition: "inline",
      cid,
    });

    const isCouple = ticket.seatLabels.length === 2;
    const seatLabelText = ticket.seatLabels.join(", ");
    const safeSeatLabel = escapeHtml(seatLabelText);
    const safeTicketId = escapeHtml(ticket.ticketId);
    const seatTypeNote = isCouple
      ? "Vé ghế đôi — 1 mã QR cho cả cặp ghế"
      : "Vé ghế đơn";

    ticketHtmlBlocks.push(
      [
        '    <div style="border: 1px solid #E2E8F0; border-radius: 8px; padding: 16px; margin: 0 0 16px; background: #F8FAFC;">',
        `      <p style="margin: 0 0 6px; font-weight: 700; color: #0F172A;">Vé #${i + 1} — Ghế: ${safeSeatLabel}</p>`,
        `      <p style="margin: 0 0 12px; font-size: 13px; color: #475569;">${escapeHtml(seatTypeNote)}</p>`,
        `      <div style="background: #FFFFFF; display: inline-block; padding: 12px; border: 1px solid #CBD5E1; border-radius: 6px; margin: 0 0 10px;">`,
        `        <img src="cid:${cid}" alt="Mã QR vé ${safeSeatLabel}" width="200" height="200" style="display: block;" />`,
        "      </div>",
        `      <p style="margin: 0; font-size: 12px; color: #334155; font-family: monospace;">Mã vé: ${safeTicketId}</p>`,
        "    </div>",
      ].join("\n"),
    );

    ticketTextLines.push(
      `- Vé #${i + 1}: Ghế ${seatLabelText} (${seatTypeNote}) | Mã vé: ${ticket.ticketId}`,
    );
  }

  const cleanSubjectTitle = String(data.movieTitle)
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, 80);
  const subject = `Vé điện tử của bạn — ${cleanSubjectTitle} (${showtime.date} ${showtime.time})`;

  const text = [
    "Đặt vé thành công tại Cinema Booking System!",
    "",
    `Mã đặt vé: ${data.bookingCode}`,
    `Phim: ${data.movieTitle}`,
    `Rạp: ${data.cinemaName} — ${data.roomName}`,
    `Suất chiếu: ${showtime.date} ${showtime.time} (giờ Việt Nam)`,
    `Tổng số vé phát hành: ${data.tickets.length}`,
    "",
    "Danh sách vé điện tử:",
    ...ticketTextLines,
    "",
    "Vui lòng xuất trình mã QR đính kèm tại cổng soát vé trước giờ chiếu.",
  ].join("\n");

  const html = wrapEmailLayout({
    heading: "Vé điện tử của bạn đã sẵn sàng",
    contentHtml: [
      '    <div style="background: #FEF2F2; border: 1px solid #FECACA; border-radius: 6px; padding: 14px; margin: 0 0 18px;">',
      `      <p style="margin: 0 0 6px; font-size: 13px; color: #7F1D1D;">Mã đặt vé (dùng khi tra cứu):</p>`,
      `      <p style="margin: 0; font-size: 20px; font-weight: 700; letter-spacing: 0.04em; font-family: monospace; color: #991B1B;">${safeBookingCode}</p>`,
      "    </div>",
      `    <p style="margin: 0 0 6px;"><strong>Phim:</strong> ${safeMovieTitle}</p>`,
      `    <p style="margin: 0 0 6px;"><strong>Rạp &amp; Phòng chiếu:</strong> ${safeCinemaName} — ${safeRoomName}</p>`,
      `    <p style="margin: 0 0 18px;"><strong>Suất chiếu:</strong> ${safeShowtimeDate} lúc ${safeShowtimeTime} (giờ Việt Nam)</p>`,
      ticketHtmlBlocks.join("\n"),
    ].join("\n"),
    footerHtml:
      '    <p style="margin: 0; font-size: 12px; color: #64748B;">Xuất trình mã QR tại rạp để soát vé. Mỗi mã QR chỉ sử dụng một lần cho suất chiếu tương ứng.</p>',
  });

  return { subject, text, html, attachments };
}

/**
 * Render the HTML-escaped Vietnamese email_change_confirmation email (BR-111, API Design §7.2).
 * @param {{ confirmationUrl: string, mailbox: "current" | "proposed", appOrigin: string }} params
 */
export function renderEmailChangeConfirmationTemplate({
  confirmationUrl,
  mailbox,
  appOrigin,
}) {
  const safeUrl = validateEmailChangeConfirmationUrl(confirmationUrl, appOrigin);
  const escapedUrl = escapeHtml(safeUrl);
  const isCurrent = mailbox === "current";
  const subject = isCurrent
    ? "Xác nhận yêu cầu đổi email từ hộp thư hiện tại"
    : "Xác nhận đổi email từ hộp thư mới";
  const instructions = isCurrent
    ? "Bạn đã yêu cầu thay đổi địa chỉ email cho tài khoản Cinema Booking System. Vui lòng xác nhận từ địa chỉ email hiện tại bằng liên kết dùng một lần bên dưới."
    : "Tài khoản Cinema Booking System đã đăng ký sử dụng địa chỉ email mới này. Vui lòng xác nhận sở hữu hộp thư mới bằng liên kết dùng một lần bên dưới.";

  const description = instructions + " Liên kết có hiệu lực 30 phút từ khi yêu cầu được tạo.";
  const text = [
    subject,
    "",
    description,
    safeUrl,
    "",
    "Nếu bạn không thực hiện yêu cầu này, hãy bỏ qua email và kiểm tra bảo mật tài khoản.",
  ].join("\n");

  const html = wrapEmailLayout({
    heading: escapeHtml(subject),
    contentHtml: [
      `    <p style="margin: 0 0 16px;">${escapeHtml(description)}</p>`,
      `    <p style="margin: 0 0 20px;"><a href="${escapedUrl}" style="display: inline-block; background: #B91C1C; color: #FFFFFF; text-decoration: none; padding: 12px 20px; border-radius: 6px; font-weight: 600;">Xác nhận thay đổi email</a></p>`,
      `    <p style="margin: 0 0 8px; font-size: 13px; color: #475569;">Nếu nút không hoạt động, hãy sao chép và mở liên kết sau:</p>`,
      `    <p style="margin: 0 0 16px; font-size: 13px; word-break: break-all;"><a href="${escapedUrl}">${escapedUrl}</a></p>`,
    ].join("\n"),
    footerHtml:
      '    <p style="margin: 0; font-size: 12px; color: #64748B;">Nếu bạn không thực hiện yêu cầu này, hãy bỏ qua email này và bảo vệ mật khẩu tài khoản của bạn.</p>',
  });

  return { subject, text, html, attachments: [] };
}

const CREDENTIAL_CHANGE_NOTICE_COPY = Object.freeze({
  email_changed: {
    subject: "Thông báo thay đổi email tài khoản Cinema Booking System",
    summaryText: (date, time) =>
      `Địa chỉ email của tài khoản Cinema Booking System đã được cập nhật vào ${date} lúc ${time} (giờ Việt Nam).`,
    summaryHtml: (safeDate, safeTime) =>
      `Địa chỉ email của tài khoản Cinema Booking System đã được cập nhật vào <strong>${safeDate}</strong> lúc <strong>${safeTime}</strong> (giờ Việt Nam).`,
    reSignInLine:
      "Tất cả các phiên đăng nhập trước đó đã được thu hồi. Vui lòng đăng nhập lại bằng email mới.",
  },
  password_changed: {
    subject: "Thông báo thay đổi mật khẩu tài khoản Cinema Booking System",
    summaryText: (date, time) =>
      `Mật khẩu của tài khoản Cinema Booking System đã được thay đổi vào ${date} lúc ${time} (giờ Việt Nam).`,
    summaryHtml: (safeDate, safeTime) =>
      `Mật khẩu của tài khoản Cinema Booking System đã được thay đổi vào <strong>${safeDate}</strong> lúc <strong>${safeTime}</strong> (giờ Việt Nam).`,
    reSignInLine:
      "Tất cả các phiên đăng nhập trước đó đã được thu hồi. Vui lòng đăng nhập lại bằng mật khẩu mới.",
  },
  password_reset: {
    subject: "Thông báo đặt lại mật khẩu tài khoản Cinema Booking System",
    summaryText: (date, time) =>
      `Mật khẩu của tài khoản Cinema Booking System đã được đặt lại qua liên kết khôi phục vào ${date} lúc ${time} (giờ Việt Nam).`,
    summaryHtml: (safeDate, safeTime) =>
      `Mật khẩu của tài khoản Cinema Booking System đã được đặt lại qua liên kết khôi phục vào <strong>${safeDate}</strong> lúc <strong>${safeTime}</strong> (giờ Việt Nam).`,
    reSignInLine:
      "Tất cả các phiên đăng nhập trước đó đã được thu hồi. Vui lòng đăng nhập lại bằng mật khẩu mới.",
  },
});

/**
 * Render the HTML-escaped Vietnamese credential_change_notice email with zero credential proofs (BR-109, BR-110, BR-111).
 * @param {{ change: "email_changed" | "password_changed" | "password_reset", changedAt: string }} data
 */
export function renderCredentialChangeNoticeTemplate(data) {
  const localized = formatLocalizedVietnamInstant(data.changedAt);
  const copy = CREDENTIAL_CHANGE_NOTICE_COPY[data.change];
  if (!copy) {
    throw new Error(`Unsupported credential_change_notice change: ${data.change}`);
  }
  const safeDate = escapeHtml(localized.date);
  const safeTime = escapeHtml(localized.time);
  const subject = copy.subject;
  const text = [
    "Thông báo bảo mật tài khoản",
    "",
    copy.summaryText(localized.date, localized.time),
    copy.reSignInLine,
    "",
    "Nếu bạn không thực hiện thay đổi này, vui lòng liên hệ bộ phận hỗ trợ rạp ngay lập tức.",
  ].join("\n");

  const html = wrapEmailLayout({
    heading: "Thông báo bảo mật tài khoản",
    contentHtml: [
      `    <p style="margin: 0 0 12px;">${copy.summaryHtml(safeDate, safeTime)}</p>`,
      `    <p style="margin: 0 0 12px;">${escapeHtml(copy.reSignInLine)}</p>`,
    ].join("\n"),
    footerHtml:
      '    <p style="margin: 0; font-size: 12px; color: #64748B;">Nếu bạn không thực hiện thay đổi này, vui lòng liên hệ bộ phận hỗ trợ ngay lập tức.</p>',
  });

  return { subject, text, html, attachments: [] };
}

/**
 * Render the HTML-escaped Vietnamese password_reset email and plain-text fallback (`BR-110`, `SEC-04/08`).
 * @param {{
 *   fullName: string,
 *   resetUrl: string,
 *   expiresInMinutes: number,
 *   appOrigin: string,
 * }} params
 */
export function renderPasswordResetTemplate({
  fullName,
  resetUrl,
  expiresInMinutes,
  appOrigin,
}) {
  const safeUrl = validatePasswordResetUrl(resetUrl, appOrigin);
  const escapedName = escapeHtml(fullName);
  const escapedUrl = escapeHtml(safeUrl);
  const minutes = Number(expiresInMinutes);

  const subject = "Đặt lại mật khẩu tài khoản Cinema Booking System";
  const text = [
    `Xin chào ${fullName},`,
    "",
    "Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản Cinema Booking System của bạn.",
    `Vui lòng mở liên kết dùng một lần sau trong vòng ${minutes} phút để đặt lại mật khẩu:`,
    safeUrl,
    "",
    "Sau khi đặt lại mật khẩu thành công, tất cả phiên đăng nhập trước đó sẽ bị thu hồi và bạn cần đăng nhập lại.",
    "Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này — mật khẩu hiện tại của bạn vẫn giữ nguyên.",
  ].join("\n");

  const html = wrapEmailLayout({
    heading: "Đặt lại mật khẩu tài khoản",
    contentHtml: [
      `    <p style="margin: 0 0 16px;">Xin chào <strong>${escapedName}</strong>,</p>`,
      `    <p style="margin: 0 0 16px;">Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản Cinema Booking System của bạn. Liên kết bên dưới chỉ sử dụng một lần và có hiệu lực trong <strong>${minutes} phút</strong>.</p>`,
      `    <p style="margin: 0 0 20px;"><a href="${escapedUrl}" style="display: inline-block; background: #B91C1C; color: #FFFFFF; text-decoration: none; padding: 12px 20px; border-radius: 6px; font-weight: 600;">Đặt lại mật khẩu</a></p>`,
      `    <p style="margin: 0 0 8px; font-size: 13px; color: #475569;">Nếu nút không hoạt động, hãy sao chép và mở liên kết sau trên trình duyệt:</p>`,
      `    <p style="margin: 0 0 16px; font-size: 13px; word-break: break-all;"><a href="${escapedUrl}">${escapedUrl}</a></p>`,
    ].join("\n"),
    footerHtml:
      '    <p style="margin: 0; font-size: 12px; color: #64748B;">Nếu bạn không thực hiện yêu cầu này, bạn có thể bỏ qua email này một cách an toàn.</p>',
  });

  return { subject, text, html, attachments: [] };
}

/** @param {string} otp */
function renderBookingLookupOtpTemplate(otp) {
  const subject = "Mã xác minh tra cứu vé";
  const instruction = "Nhập mã này tại trang Tra cứu vé. Mã hết hạn sau 10 phút kể từ lúc yêu cầu.";
  return {
    subject,
    text: `${subject}: ${otp}\n\n${instruction}`,
    html: wrapEmailLayout({
      heading: subject,
      contentHtml: `<p><strong>${escapeHtml(otp)}</strong></p><p>${instruction}</p>`,
      footerHtml: "",
    }),
    attachments: [],
  };
}

/** Extensible template renderer registry for approved S2S-06 notifications. */
export const TEMPLATE_RENDERERS = Object.freeze({
  [NOTIFICATION_TEMPLATE_TYPES.EMAIL_VERIFICATION]: async ({
    data,
    appOrigin,
  }) =>
    renderEmailVerificationTemplate({
      fullName: data.fullName,
      verificationUrl: data.verificationUrl,
      expiresInHours: data.expiresInHours,
      appOrigin,
    }),
  [NOTIFICATION_TEMPLATE_TYPES.OPERATIONAL_INVITATION]: async ({ data, appOrigin }) =>
    renderEmailVerificationTemplate({
      fullName: data.fullName,
      verificationUrl: data.activationUrl,
      expiresInHours: data.expiresInHours,
      appOrigin,
      invitation: true,
    }),
  [NOTIFICATION_TEMPLATE_TYPES.PASSWORD_RESET]: async ({
    data,
    appOrigin,
  }) =>
    renderPasswordResetTemplate({
      fullName: data.fullName,
      resetUrl: data.resetUrl,
      expiresInMinutes: data.expiresInMinutes,
      appOrigin,
    }),
  [NOTIFICATION_TEMPLATE_TYPES.TICKET_E_TICKETS]: async ({ data }) =>
    renderTicketETicketsTemplate(data),
  [NOTIFICATION_TEMPLATE_TYPES.BOOKING_LOOKUP_OTP]: async ({ data }) =>
    renderBookingLookupOtpTemplate(data.otp),
  [NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION]: async ({
    data,
    appOrigin,
  }) =>
    renderEmailChangeConfirmationTemplate({
      confirmationUrl: data.confirmationUrl,
      mailbox: data.mailbox,
      appOrigin,
    }),
  [NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE]: async ({ data }) =>
    renderCredentialChangeNoticeTemplate(data),
});

/**
 * Dispatch rendering for an approved notification template type.
 * @param {{ templateType: string, data: any, appOrigin: string }} params
 * @returns {Promise<{ subject: string, text: string, html: string, attachments?: Array<any> }>}
 */
export async function renderNotificationTemplate({
  templateType,
  data,
  appOrigin,
}) {
  const renderer =
    /** @type {Record<string, (args: { data: any, appOrigin: string }) => Promise<any>>} */ (
      TEMPLATE_RENDERERS
    )[templateType];
  if (typeof renderer !== "function") {
    throw new Error(`Unsupported notification template: ${templateType}`);
  }
  return renderer({ data, appOrigin });
}
