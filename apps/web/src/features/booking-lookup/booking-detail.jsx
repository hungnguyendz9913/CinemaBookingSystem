import { formatCinemaDate, formatCinemaTime, formatVnd } from "@cinema-booking-system/shared/formatters";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import { Alert } from "../../components/ui/alert.jsx";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { Skeleton } from "../../components/ui/skeleton.jsx";
import { useAuthSession } from "../auth/auth-context.jsx";
import { ElectronicTicketSection } from "../tickets/index.js";
import { clearBookingAccess, readBookingAccess } from "./booking-access.js";
import { CancellationAction, CancellationDialog, CancellationRefund } from "./booking-cancellation.jsx";
import { bookingStatusLabels } from "./booking-display.js";
import { useBookingDetail } from "./use-booking-detail.js";

const bookingIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const seatTypeLabels = { regular: "Ghế thường", vip: "Ghế VIP", couple: "Ghế đôi" };

function DetailRecovery() {
  return (
    <Card role="region" aria-label="Khôi phục quyền xem đặt chỗ" className="mx-auto mt-6 max-w-[480px]">
      <Alert variant="warning" title="Xác minh lại để xem đặt chỗ">
        <p>Không thể mở thông tin đặt chỗ. Vui lòng tra cứu và xác minh lại.</p>
      </Alert>
      <Link className="mt-3 inline-flex min-h-11 items-center font-semibold underline" to="/booking-lookup">Quay lại tra cứu vé</Link>
    </Card>
  );
}

function BookingSnapshot({ booking, action }) {
  return (
    <Card role="region" className="min-w-0 space-y-4 p-5 sm:p-6" aria-labelledby="showtime-payment-title">
      <h2 id="showtime-payment-title" className="text-xl font-bold sm:text-2xl">Thông tin suất chiếu &amp; Thanh toán</h2>
      <div className="space-y-1 break-words">
        <h3 className="text-sm font-semibold text-[var(--muted-foreground)]">Phim &amp; Suất chiếu</h3>
        <p className="text-lg font-bold">{booking.movieTitle} ({booking.format.toUpperCase()} • {booking.durationMinutes} phút)</p>
        <p>{booking.cinemaName} — {booking.roomName}</p>
        <p className="text-[var(--muted-foreground)]">{formatCinemaDate(booking.scheduledStart)} — {formatCinemaTime(booking.scheduledStart)}</p>
      </div>
      <div className="space-y-1 border-y border-[var(--border-subtle)] py-4 break-words">
        <h3 className="text-sm font-semibold text-[var(--muted-foreground)]">Ghế &amp; Bắp nước</h3>
        {booking.seats.map((seat) => (
          <p key={seat.seatLabels.join(",")}>{seatTypeLabels[seat.seatType]}: {seat.seatLabels.join(", ")} ({formatVnd(seat.amountVnd)})</p>
        ))}
        {booking.concessions.map((combo, index) => (
          <p key={`${combo.name}-${index}`}>{combo.quantity}× {combo.name} ({formatVnd(combo.quantity * combo.unitPriceVnd)})</p>
        ))}
      </div>
      <div className="space-y-1">
        <p className="text-lg font-bold">Tổng thanh toán: {formatVnd(booking.totalVnd)}</p>
        <p className="text-sm text-[var(--muted-foreground)]">Giá đã lưu tại thời điểm đặt vé</p>
      </div>
      {booking.status === "cancelled" && <CancellationRefund refundStatus={booking.refundStatus} totalVnd={booking.totalVnd} />}
      <div className="space-y-1 border border-[var(--border-subtle)] bg-[var(--muted)] p-3 break-words">
        <h3 className="text-sm font-semibold text-[var(--muted-foreground)]">Người nhận vé</h3>
        <p>{[booking.maskedName, booking.maskedEmail].filter(Boolean).join(" • ") || "Không có thông tin người nhận"}</p>
      </div>
      {action}
    </Card>
  );
}

function BookingDetails({ bookingId, authority, origin, onDenied }) {
  const from = useLocation().state?.from;
  const result = useBookingDetail(bookingId, authority, onDenied);
  const [dialogOpen, setDialogOpen] = useState(false);
  const closeDialog = useCallback(() => setDialogOpen(false), []);
  const heading = useRef(null);
  const moveFocusAfterSubmit = useRef(false);
  useEffect(() => {
    if (!dialogOpen && moveFocusAfterSubmit.current) {
      heading.current?.focus();
      moveFocusAfterSubmit.current = false;
    }
  }, [dialogOpen]);

  function submitCancellation() {
    if (dialogOpen) {
      moveFocusAfterSubmit.current = true;
      closeDialog();
    } else {
      heading.current?.focus();
    }
    void result.cancel();
  }

  const booking = result.booking;
  const { kind } = authority;
  const historyUrl = origin === "history" && typeof from === "string" && from.startsWith("/account/bookings?")
    ? from
    : "/account/bookings";
  const back = origin === "result"
    ? { to: `/checkout/${bookingId}/result`, label: "Quay lại kết quả đặt vé" }
    : origin === "history" || kind === "owner"
      ? { to: historyUrl, label: "Quay lại lịch sử đặt vé" }
      : { to: "/booking-lookup", label: "Quay lại tra cứu vé" };

  return (
    <section className="mx-auto max-w-[1136px] space-y-6 sm:-mt-2" aria-labelledby="booking-detail-title">
      <header>
        <Link to={back.to} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold hover:underline">
          <ArrowLeft size={16} aria-hidden="true" /> {back.label}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <h1 id="booking-detail-title" ref={heading} tabIndex={-1} className="break-all text-2xl font-bold sm:text-[28px]">
              Chi tiết đặt chỗ{booking && ` ${booking.bookingCode}`}
            </h1>
            {booking && <Badge variant={booking.status === "confirmed" ? "success" : "neutral"}>{bookingStatusLabels[booking.status]}</Badge>}
          </div>
          <Button variant="outline" className="rounded-none" loading={result.status === "loading"} loadingLabel="Đang làm mới…"
            disabled={result.refreshingBlocked || dialogOpen} onClick={result.load}>
            <RefreshCw size={16} aria-hidden="true" /> Làm mới trạng thái
          </Button>
        </div>
      </header>
      {result.status === "loading" && !booking && <Card aria-busy="true"><p role="status">Đang tải thông tin đặt chỗ…</p><Skeleton className="mt-3 h-24 w-full" /></Card>}
      {result.status === "error" && <Alert variant="error">Không thể làm mới trạng thái đặt chỗ. Vui lòng dùng “Làm mới trạng thái” để thử lại.</Alert>}
      {result.submitting && <Alert variant="info">Đang xử lý yêu cầu hủy đặt vé…</Alert>}
      {result.unverified && (
        <Alert variant="warning" role="status">
          <p>Kết quả hủy đang chờ xác minh. Hãy kiểm tra trạng thái đặt chỗ trước khi gửi lại yêu cầu.</p>
          {result.showRetry && <Button variant="outline" className="mt-2 rounded-none" disabled={!result.canSubmit} onClick={submitCancellation}>
            Gửi lại yêu cầu hủy
          </Button>}
        </Alert>
      )}
      {result.notice && <Alert variant="warning">{result.notice}</Alert>}
      {booking && (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,11fr)_minmax(0,9fr)]">
          <BookingSnapshot booking={booking} action={result.eligible && !result.unverified && !result.submitting && (
            <CancellationAction checkout={kind === "checkout"} disabled={!result.canSubmit} onOpen={() => setDialogOpen(true)} />
          )} />
          <Card className="min-w-0 p-5 sm:p-6">
            <ElectronicTicketSection status="ready" stacked booking={{ status: booking.status, scheduledStart: booking.scheduledStart }}
              emailStatus={booking.emailStatus} tickets={booking.tickets.map((ticket) => ({
                ...ticket, qrPayload: booking.status === "confirmed" && ticket.status === "valid" ? ticket.qrPayload : undefined,
              }))} />
          </Card>
        </div>
      )}
      <CancellationDialog booking={dialogOpen && result.canSubmit && kind !== "checkout" ? booking : null}
        onClose={closeDialog} onConfirm={submitCancellation} />
    </section>
  );
}

function BookingVisit({ bookingId, origin }) {
  const auth = useAuthSession();
  const actorId = auth.user?.id ?? null;
  const [visitActor] = useState(actorId);
  const [grant, setGrant] = useState(() => origin === "lookup" ? readBookingAccess(bookingId, actorId) : null);
  const [denied, setDenied] = useState(false);
  const denyAccess = useCallback(() => {
    setDenied(true);
    setGrant(null);
  }, []);

  useEffect(() => {
    clearBookingAccess();
  }, []);

  if (visitActor !== actorId && !denied) {
    setDenied(true);
    setGrant(null);
  }

  useEffect(() => {
    if (!grant) return;
    const deadline = Date.parse(grant.expiresAt);
    const timer = setTimeout(denyAccess, Math.max(0, deadline - Date.now()));
    const check = () => { if (Date.now() >= deadline) denyAccess(); };
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [grant, denyAccess]);

  if (denied || visitActor !== actorId || !bookingIdPattern.test(bookingId)) return <DetailRecovery />;
  let authority;
  if (origin === "lookup") {
    if (!grant) return <DetailRecovery />;
    authority = { kind: "otp", token: grant.bookingAccessToken, expiresAt: grant.expiresAt };
  } else if (auth.user) {
    if (!auth.accessToken || auth.user.role !== "customer") return <DetailRecovery />;
    authority = { kind: "owner", authorizedRequest: auth.authorizedRequest };
  } else {
    if (origin === "history") return <DetailRecovery />;
    authority = { kind: "checkout" };
  }
  return <BookingDetails bookingId={bookingId} origin={origin} authority={authority} onDenied={denyAccess} />;
}

export function BookingDetailRoute() {
  const { bookingId } = useParams();
  const location = useLocation();
  const origin = location.state?.bookingOrigin;
  return <BookingVisit key={location.key} bookingId={bookingId ?? ""} origin={origin} />;
}
