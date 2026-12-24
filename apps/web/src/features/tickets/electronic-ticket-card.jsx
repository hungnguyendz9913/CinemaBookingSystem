import {
  formatCinemaDate,
  formatCinemaTime,
} from "@cinema-booking-system/shared";
import { Calendar, CheckCircle2, MapPin, Ticket } from "lucide-react";
import { Badge } from "../../components/ui/badge.jsx";
import { Card } from "../../components/ui/card.jsx";
import { cn } from "../../lib/cn.js";
import {
  formatTicketSeatPresentation,
  getTicketStatusMeta,
} from "./ticket-formatters.js";
import { TicketQrCode } from "./ticket-qr-code.jsx";

/**
 * Individual electronic ticket card for SCR-BKG-07 (supports Regular, VIP, Couple 1-QR, checked_in, cancelled).
 * @param {{
 *   ticket: {
 *     ticketId: string,
 *     seatType?: string | null,
 *     seatLabels: string[],
 *     qrPayload?: string | null,
 *     status: "valid" | "checked_in" | "cancelled" | string,
 *     checkedInAt?: string | null,
 *   },
 *   booking?: {
 *     movieTitle?: string,
 *     cinemaName?: string,
 *     roomName?: string,
 *     scheduledStart?: string,
 *     status?: string,
 *   } | null,
 *   index?: number,
 *   forceInvalidated?: boolean,
 *   className?: string,
 * }} props
 */
export function ElectronicTicketCard({
  ticket,
  booking,
  index = 0,
  forceInvalidated = false,
  className,
}) {
  const effectiveStatus =
    forceInvalidated || booking?.status === "cancelled"
      ? "cancelled"
      : ticket.status;
  const isCancelled = effectiveStatus === "cancelled";
  const isCheckedIn = effectiveStatus === "checked_in";
  const statusMeta = getTicketStatusMeta(effectiveStatus);
  const { isCouple, seatLabelText, seatTypeNote } =
    formatTicketSeatPresentation(ticket);

  const showtimeDate = booking?.scheduledStart
    ? formatCinemaDate(booking.scheduledStart)
    : "";
  const showtimeTime = booking?.scheduledStart
    ? formatCinemaTime(booking.scheduledStart)
    : "";
  const checkedInTime = ticket.checkedInAt
    ? `${formatCinemaDate(ticket.checkedInAt)} ${formatCinemaTime(ticket.checkedInAt)}`
    : null;

  return (
    <Card
      as="article"
      className={cn(
        "flex min-w-0 flex-col justify-between gap-4 border-[var(--border-subtle)] bg-[var(--card)] p-4 sm:p-5",
        isCancelled && "opacity-90",
        className,
      )}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
              <Ticket aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span>Vé #{index + 1}</span>
            </p>
            <h3 className="mt-0.5 text-lg font-bold text-[var(--foreground)]">
              {seatLabelText}
            </h3>
            <p className="text-xs text-[var(--muted-foreground)]">
              {seatTypeNote}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {isCouple && <Badge variant="neutral">Ghế đôi</Badge>}
            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
          </div>
        </div>

        {booking && (
          <div className="space-y-1 border-y border-[var(--border-subtle)] py-2.5 text-xs text-[var(--muted-foreground)]">
            {booking.movieTitle && (
              <p className="font-semibold text-[var(--foreground)]">
                {booking.movieTitle}
              </p>
            )}
            {(booking.cinemaName || booking.roomName) && (
              <p className="flex items-center gap-1.5">
                <MapPin aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {[booking.cinemaName, booking.roomName]
                    .filter(Boolean)
                    .join(" • ")}
                </span>
              </p>
            )}
            {showtimeDate && showtimeTime && (
              <p className="flex items-center gap-1.5">
                <Calendar aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {showtimeDate} • {showtimeTime}
                </span>
              </p>
            )}
          </div>
        )}

        {isCheckedIn && (
          <p className="flex items-center gap-1.5 rounded-lg bg-[var(--info-bg)] px-3 py-2 text-xs font-medium text-[var(--info-fg)]">
            <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" />
            <span>
              {checkedInTime
                ? `Đã soát vé vào rạp lúc ${checkedInTime}`
                : "Vé đã được soát tại cổng vào rạp"}
            </span>
          </p>
        )}
      </div>

      <TicketQrCode
        qrPayload={ticket.qrPayload}
        ticketId={ticket.ticketId}
        seatLabels={ticket.seatLabels}
        invalidated={isCancelled}
        invalidatedReason="Vé đã bị hủy — mã QR đã vô hiệu hóa và không thể dùng để soát vé."
      />
    </Card>
  );
}
