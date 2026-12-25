import { useRef } from "react";
import { Link, useLocation, useParams } from "react-router";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { useAuthSession } from "../auth/auth-context.jsx";
import { ApiError } from "../auth/api.js";
import { OperationalCancellation } from "./cancellation.jsx";
import { formatVnd } from "@cinema-booking-system/shared/formatters";
import { Alert } from "../../components/ui/alert.jsx";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { Skeleton } from "../../components/ui/skeleton.jsx";
import { bookingStatusLabels } from "../booking-lookup/booking-display.js";
import { formatBusinessTime, showtimesPath, titleClass } from "../showtimes/data.js";
import { bookingsPath, operationalError, refundLabels, useOperationalBookingQuery } from "./data.js";

const ticketLabels = { valid: "Hợp lệ", checked_in: "Đã soát vé", cancelled: "Đã vô hiệu hóa" };

export function OperationalBookingDetail() {
  const { user } = useAuthSession();
  const { bookingId } = useParams();
  const { state } = useLocation();
  const listSearch = typeof state?.listSearch === "string" && state.listSearch.startsWith("?") ? state.listSearch : "";
  const query = useOperationalBookingQuery(bookingsPath + "/" + encodeURIComponent(bookingId));
  const detail = query.data;
  const headingRef = useRef(null);

  return (
    <section className="min-w-0 space-y-5">
      <Link className="text-sm font-semibold text-primary hover:underline" to={bookingsPath + listSearch}>Về danh sách đặt chỗ</Link>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 ref={headingRef} tabIndex={-1} className={titleClass}>Chi tiết đặt chỗ</h1>
        {!query.isError && detail && (
          <Button size="compact" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
            {detail.refundStatus === "required" ? "Kiểm tra hoàn tiền" : "Làm mới đặt chỗ"}
          </Button>
        )}
      </header>
      {query.isPending && <div role="status" aria-label="Đang tải đặt chỗ"><Skeleton className="h-52" /></div>}
      {query.isError && <Alert variant="error" title={operationalError(query.error)}>
        {!(query.error instanceof ApiError && [403, 404].includes(query.error.status)) && <Button onClick={() => void query.refetch()}>Thử lại</Button>}
      </Alert>}
      {detail && user?.role === ROLES.ADMIN && (
        <OperationalCancellation key={detail.bookingId} detail={detail} refresh={query.refetch} unavailable={query.isError} fallbackFocusRef={headingRef} />
      )}
      {!query.isError && detail && (
        <>
          <Card className="space-y-3">
            <h2 className="break-all text-lg font-semibold">{detail.bookingCode}</h2>
            <div className="flex flex-wrap items-center gap-2">
              <Badge>{bookingStatusLabels[detail.status]}</Badge>
              {detail.refundStatus !== "none" && <Badge variant="info">{refundLabels[detail.refundStatus]}</Badge>}
            </div>
            <p><strong>Tổng tiền</strong> {formatVnd(detail.totalVnd)}</p>
            {detail.cancelledAt && <p>Hủy lúc {formatBusinessTime(detail.cancelledAt)}</p>}
          </Card>
          <div className="grid min-w-0 gap-4 xl:grid-cols-2">
            <Card className="space-y-2">
              <h2 className="font-semibold">Phim và suất chiếu</h2>
              <Link className="text-primary hover:underline" to={`${showtimesPath}/${detail.showtime.id}`}>{detail.showtime.movie.title}</Link>
              <p>{formatBusinessTime(detail.showtime.scheduledStart)} · {detail.showtime.format.toUpperCase()}</p>
              <p>{detail.showtime.cinema.name} · {detail.showtime.room.name}</p>
            </Card>
            <Card className="min-w-0 space-y-2">
              <h2 className="font-semibold">Thông tin liên hệ</h2>
              <p className="break-words">{detail.maskedName ?? "—"}</p>
              {detail.maskedEmail && <p className="break-words">{detail.maskedEmail}</p>}
            </Card>
            <Card className="space-y-2">
              <h2 className="font-semibold">Ghế và bắp nước</h2>
              {detail.seats.length === 0 && detail.concessions.length === 0 && <p>Chưa có ghế hoặc combo.</p>}
              <ul className="space-y-1">
                {detail.seats.map((seat) => <li key={seat.seatLabels.join(",")}>{seat.seatLabels.join(", ")} · {formatVnd(seat.amountVnd)}</li>)}
                {detail.concessions.map((combo, index) => <li key={`${combo.name}:${index}`}>{combo.quantity} × {combo.name} · {formatVnd(combo.unitPriceVnd)}</li>)}
              </ul>
            </Card>
            <Card className="space-y-2">
              <h2 className="font-semibold">Vé đã phát hành</h2>
              {detail.tickets.length === 0 && <p>Chưa có vé.</p>}
              <ul className="space-y-2">
                {detail.tickets.map((ticket) => <li key={ticket.ticketId} className="flex flex-wrap items-center gap-2">
                  <span>{ticket.seatLabels.join(", ")}</span><Badge>{ticketLabels[ticket.status]}</Badge>
                  {ticket.checkedInAt && <span>{formatBusinessTime(ticket.checkedInAt)}</span>}
                </li>)}
              </ul>
            </Card>
          </div>
        </>
      )}
    </section>
  );
}
