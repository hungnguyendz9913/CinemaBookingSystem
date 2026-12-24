import { Alert } from "../../components/ui/alert.jsx";
import { cn } from "../../lib/cn.js";
import {
  BOOKING_05_REASSURANCE_MESSAGE,
  formatEmailDeliveryLabel,
} from "./ticket-formatters.js";

/**
 * Independent BOOKING-05 reassurance notice shown when email delivery fails on valid issued tickets.
 * Never exposes unapproved resend or export actions.
 * @param {{ className?: string }} [props]
 */
export function TicketEmailFailureAlert({ className } = {}) {
  return (
    <Alert
      variant="warning"
      title="Không thể gửi email vé điện tử"
      className={className}
    >
      {BOOKING_05_REASSURANCE_MESSAGE}
    </Alert>
  );
}

/**
 * Reusable ticket issuance & email delivery status display (SCR-BKG-05 & SCR-BKG-07, BOOKING-04/05).
 * Does not import QR rendering so SCR-BKG-05 stays lean and never displays QR codes.
 * @param {{
 *   confirmed: boolean,
 *   tickets?: { available?: boolean, count?: number, emailStatus?: string | null } | null,
 *   recipientEmail?: string | null,
 *   hasDetailLink?: boolean,
 *   inlineRowsOnly?: boolean,
 *   className?: string,
 * }} props
 */
export function TicketDeliveryStatus({
  confirmed,
  tickets,
  recipientEmail,
  hasDetailLink = false,
  inlineRowsOnly = false,
  className,
}) {
  if (!confirmed) return null;

  const available = tickets?.available === true;
  const count = Number(tickets?.count ?? 0);
  const emailStatus = tickets?.emailStatus ?? null;
  const emailLabel = formatEmailDeliveryLabel(emailStatus, recipientEmail);
  const ticketStateLabel = available
    ? hasDetailLink
      ? "Đã phát hành (xem mã QR chi tiết tại trang Vé điện tử)"
      : "Đã phát hành"
    : "Chưa có vé điện tử";

  const rows = (
    <>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-[var(--border-subtle)] py-2 text-sm">
        <dt className="font-semibold">Vé điện tử QR</dt>
        <dd className="min-w-0 break-words">
          <span>{ticketStateLabel}</span>
          {available && count > 0 && (
            <span className="ml-2 inline-flex items-center rounded-full bg-[var(--secondary)] px-2.5 py-0.5 text-xs font-semibold text-[var(--secondary-foreground)]">
              {count} vé điện tử
            </span>
          )}
        </dd>
      </div>
      {emailLabel && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
          <dt className="font-semibold">Email xác nhận</dt>
          <dd className="min-w-0 break-words">{emailLabel}</dd>
        </div>
      )}
    </>
  );

  if (inlineRowsOnly) {
    return rows;
  }

  return (
    <div className={cn("space-y-3", className)}>
      <dl
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--background)] px-4 py-2"
        aria-live="polite"
      >
        {rows}
      </dl>
      {available && emailStatus === "failed" && <TicketEmailFailureAlert />}
    </div>
  );
}
