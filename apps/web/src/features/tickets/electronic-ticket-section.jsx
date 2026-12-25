import { Lock, QrCode, RefreshCw } from "lucide-react";
import { Link } from "react-router";
import { Alert } from "../../components/ui/alert.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { EmptyState } from "../../components/ui/empty-state.jsx";
import { Skeleton } from "../../components/ui/skeleton.jsx";
import { cn } from "../../lib/cn.js";
import { ElectronicTicketCard } from "./electronic-ticket-card.jsx";
import { TicketEmailFailureAlert } from "./ticket-delivery-status.jsx";
import { formatEmailDeliveryLabel } from "./ticket-formatters.js";

/**
 * Reusable electronic ticket section intended for DEV-04-05's SCR-BKG-07 (/bookings/:bookingId).
 * Handles loading, empty, error/retry, unauthorized (BOOKING-13), cancelled (BOOKING-08),
 * email-failure (BOOKING-05), Couple 1-QR, and responsive layouts without creating duplicate routes.
 *
 * @param {{
 *   status: "loading" | "ready" | "error" | "unauthorized",
 *   booking?: {
 *     id?: string,
 *     bookingCode?: string,
 *     status?: string,
 *     movieTitle?: string,
 *     cinemaName?: string,
 *     roomName?: string,
 *     scheduledStart?: string,
 *     contactEmail?: string | null,
 *   } | null,
 *   tickets?: Array<{
 *     ticketId: string,
 *     seatType?: string | null,
 *     seatLabels: string[],
 *     qrPayload?: string | null,
 *     status: string,
 *     checkedInAt?: string | null,
 *   }>,
 *   emailStatus?: string | null,
 *   errorMessage?: string,
 *   onRetry?: () => void,
 *   lookupHref?: string,
 *   stacked?: boolean,
 *   className?: string,
 * }} props
 */
export function ElectronicTicketSection({
  status,
  booking = null,
  tickets = [],
  emailStatus = null,
  errorMessage = "Không thể tải thông tin vé điện tử. Vui lòng thử lại.",
  onRetry,
  lookupHref = "/booking-lookup",
  stacked = false,
  className,
}) {
  if (status === "loading") {
    return (
      <section
        aria-busy="true"
        aria-label="Đang tải vé điện tử"
        className={cn("space-y-4", className)}
      >
        <div className="flex items-center gap-2">
          <Skeleton className="h-6 w-48" />
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {[0, 1].map((idx) => (
            <Card key={idx} className="space-y-4 p-5">
              <div className="flex justify-between gap-2">
                <Skeleton className="h-5 w-24" />
                <Skeleton className="h-6 w-20 rounded-full" />
              </div>
              <Skeleton className="mx-auto h-48 w-48 rounded-xl" />
              <Skeleton className="mx-auto h-4 w-40" />
            </Card>
          ))}
        </div>
      </section>
    );
  }

  if (status === "unauthorized") {
    return (
      <section
        aria-label="Yêu cầu xác thực để xem vé điện tử"
        className={cn("space-y-4", className)}
      >
        <Alert
          variant="warning"
          title="Cần xác thực lại quyền truy cập vé điện tử"
        >
          <p>
            Phiên truy cập hoặc quyền xem vé đã hết hạn. Vì lý do bảo mật, mã
            QR điện tử được ẩn cho đến khi bạn xác thực lại đặt chỗ.
          </p>
          <div className="mt-3">
            <Link
              to={lookupHref}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              <Lock aria-hidden="true" className="h-4 w-4" />
              <span>Tra cứu vé</span>
            </Link>
          </div>
        </Alert>
      </section>
    );
  }

  if (status === "error") {
    return (
      <section
        aria-label="Lỗi tải vé điện tử"
        className={cn("space-y-4", className)}
      >
        <Alert variant="error" title="Không thể tải vé điện tử">
          <p>{errorMessage}</p>
          {typeof onRetry === "function" && (
            <div className="mt-3">
              <Button
                type="button"
                variant="outline"
                onClick={onRetry}
                className="min-h-11"
              >
                <RefreshCw aria-hidden="true" className="h-4 w-4" />
                <span>Thử lại</span>
              </Button>
            </div>
          )}
        </Alert>
      </section>
    );
  }

  const bookingCancelled = booking?.status === "cancelled";
  const emailLabel = formatEmailDeliveryLabel(
    emailStatus,
    booking?.contactEmail,
  );

  if (!Array.isArray(tickets) || tickets.length === 0) {
    return (
      <section aria-label="Vé điện tử" className={cn("space-y-4", className)}>
        <EmptyState
          title="Chưa có vé điện tử"
          description="Vé điện tử sẽ xuất hiện tại đây sau khi đặt chỗ được hệ thống xác nhận thành công."
        />
      </section>
    );
  }

  return (
    <section aria-label="Vé điện tử & Mã QR" className={cn("space-y-4", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <QrCode
            aria-hidden="true"
            className="h-5 w-5 text-[var(--primary)]"
          />
          <h2 className="text-lg font-bold text-[var(--foreground)]">
            Vé điện tử ({tickets.length} vé)
          </h2>
        </div>
        {emailLabel && (
          <p className="text-xs text-[var(--muted-foreground)]" aria-live="polite">
            Trạng thái email: <strong className="text-[var(--foreground)]">{emailLabel}</strong>
          </p>
        )}
      </div>

      {bookingCancelled && (
        <Alert variant="error" title="Đặt chỗ đã bị hủy">
          Toàn bộ vé điện tử thuộc đặt chỗ này đã bị vô hiệu hóa và không thể
          sử dụng để vào rạp.
        </Alert>
      )}

      {!bookingCancelled && emailStatus === "failed" && (
        <TicketEmailFailureAlert />
      )}

      <div className={cn("grid grid-cols-1 gap-4", !stacked && "md:grid-cols-2")}>
        {tickets.map((ticket, idx) => (
          <ElectronicTicketCard
            key={ticket.ticketId}
            ticket={ticket}
            booking={booking}
            index={idx}
            forceInvalidated={bookingCancelled}
          />
        ))}
      </div>
    </section>
  );
}
