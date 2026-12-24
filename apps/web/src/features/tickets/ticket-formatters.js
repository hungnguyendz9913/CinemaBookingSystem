export const EMAIL_STATUS_LABELS = Object.freeze({
  not_queued: "Chưa xếp hàng gửi",
  queued: "Đã xếp hàng gửi",
  submitted: "Máy chủ email đã tiếp nhận",
  failed: "Gửi email thất bại",
  unknown: "Chưa xác minh được",
});

export const BOOKING_05_REASSURANCE_MESSAGE =
  "Email gửi vé chưa thể hoàn tất, nhưng đặt chỗ và vé điện tử đã phát hành của bạn vẫn hợp lệ. Bạn có thể xem trực tiếp vé điện tử tại trang chi tiết đặt chỗ hoặc tra cứu bằng mã đặt chỗ.";

/**
 * Format the Vietnamese email delivery label matching established SCR-BKG-05 copy.
 * @param {string | null | undefined} emailStatus
 * @param {string | null | undefined} [recipientEmail]
 * @returns {string}
 */
export function formatEmailDeliveryLabel(emailStatus, recipientEmail) {
  if (!emailStatus) return "";
  if (emailStatus === "queued" && recipientEmail) {
    return `${EMAIL_STATUS_LABELS.queued} tới ${recipientEmail}`;
  }
  return (
    EMAIL_STATUS_LABELS[
      /** @type {keyof typeof EMAIL_STATUS_LABELS} */ (emailStatus)
    ] ?? EMAIL_STATUS_LABELS.unknown
  );
}

/**
 * Resolve badge variant and Vietnamese label for an electronic ticket status.
 * @param {string} status
 * @returns {{ label: string, variant: "success" | "info" | "error" | "neutral" }}
 */
export function getTicketStatusMeta(status) {
  if (status === "valid") {
    return { label: "Hợp lệ", variant: "success" };
  }
  if (status === "checked_in") {
    return { label: "Đã soát vé", variant: "info" };
  }
  if (status === "cancelled") {
    return { label: "Đã hủy", variant: "error" };
  }
  return { label: "Chưa xác định", variant: "neutral" };
}

/**
 * Format Vietnamese seat-unit description distinguishing 1-QR Couple pairs (DEC-07).
 * @param {{ seatType?: string | null, seatLabels?: string[] }} ticket
 * @returns {{ isCouple: boolean, seatLabelText: string, seatTypeNote: string }}
 */
export function formatTicketSeatPresentation(ticket) {
  const labels = Array.isArray(ticket?.seatLabels) ? ticket.seatLabels : [];
  const isCouple = ticket?.seatType === "couple" || labels.length === 2;
  const seatLabelText = labels.join(", ");
  let seatTypeNote = "Ghế thường";
  if (isCouple) {
    seatTypeNote = "Ghế đôi • 1 mã QR cho cả cặp ghế";
  } else if (ticket?.seatType === "vip") {
    seatTypeNote = "Ghế VIP";
  }
  return { isCouple, seatLabelText, seatTypeNote };
}
