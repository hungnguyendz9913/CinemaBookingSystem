import { formatCinemaDate, formatCinemaTime, formatVnd } from "@cinema-booking-system/shared/formatters";
import { CircleCheck, CircleX, Clock3 } from "lucide-react";
import { useRef } from "react";
import { Link } from "react-router";
import { Alert } from "../../components/ui/alert.jsx";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Dialog } from "../../components/ui/dialog.jsx";
import { cn } from "../../lib/cn.js";

export function CancellationAction({ checkout, disabled, onOpen }) {
  return (
    <div className="space-y-2">
      {checkout ? (
        <Link to="/booking-lookup" className="inline-flex min-h-11 items-center font-semibold underline">
          Xác minh để hủy đặt vé
        </Link>
      ) : (
        <Button className="w-full rounded-none" variant="destructive" disabled={disabled} onClick={onOpen}>
          <CircleX size={16} aria-hidden="true" /> Hủy đặt vé
        </Button>
      )}
      <p className="text-sm text-[var(--muted-foreground)]">
        Chỉ hỗ trợ hủy toàn bộ đơn trước giờ chiếu khi chưa có vé nào được soát vào rạp.
      </p>
    </div>
  );
}

export function CancellationDialog({ booking, onClose, onConfirm }) {
  const keepBooking = useRef(null);
  return (
    <Dialog open={Boolean(booking)} onClose={onClose} title="Xác nhận hủy đặt vé"
      description="Bạn đang hủy toàn bộ đặt chỗ. Tất cả vé và mã QR của đơn sẽ bị vô hiệu hóa."
      className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-y-auto p-4 sm:p-6"
      bodyClassName="min-h-0 overflow-y-auto"
      initialFocusRef={keepBooking}
      footer={<>
        <Button ref={keepBooking} variant="outline" className="rounded-none" onClick={onClose}>Giữ đặt chỗ</Button>
        <Button variant="destructive" className="rounded-none" onClick={onConfirm}>Xác nhận hủy đặt vé</Button>
      </>}>
      {booking && (
        <div className="space-y-4 break-words">
          <div className="space-y-1 border border-[var(--border-subtle)] bg-[var(--muted)] p-3">
            <p className="font-semibold">Mã đặt chỗ {booking.bookingCode}</p>
            <p>{booking.movieTitle} • {booking.cinemaName} • {booking.roomName}</p>
            <p>{formatCinemaDate(booking.scheduledStart)} • {formatCinemaTime(booking.scheduledStart)}</p>
            <ul tabIndex={0} className="mt-2 max-h-[min(25dvh,12rem)] space-y-1 overflow-y-auto rounded-sm focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
              aria-label="Ghế và bắp nước trong đơn">
              {booking.seats.map((seat) => <li key={seat.seatLabels.join(",")}>Ghế {seat.seatLabels.join(", ")}</li>)}
              {booking.concessions.map((combo, index) => <li key={`${combo.name}-${index}`}>{combo.quantity}× {combo.name}</li>)}
            </ul>
          </div>
          <Alert variant="warning" role="status">
            <p>Hoàn tiền giả lập toàn bộ <strong>{formatVnd(booking.totalVnd)}</strong>. Trạng thái hoàn tiền sẽ được cập nhật sau khi hủy.</p>
          </Alert>
        </div>
      )}
    </Dialog>
  );
}

export function CancellationRefund({ refundStatus, totalVnd }) {
  if (refundStatus !== "required" && refundStatus !== "completed") return null;
  const completed = refundStatus === "completed";
  const Icon = completed ? CircleCheck : Clock3;
  return (
    <div className="border-t border-[var(--border-subtle)] pt-4">
      <div role="status" className={cn("space-y-2 border px-4 py-3 text-sm leading-6",
        completed ? "border-green-300 bg-[var(--success-bg)] text-[var(--success-fg)]"
          : "border-amber-700 bg-[var(--warning-bg)] text-[var(--warning-fg)]")}>
        <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
          <p>Trạng thái hoàn tiền giả lập</p>
          <Badge variant={completed ? "success" : "warning"} className="max-w-full border">
            <Icon size={14} className="shrink-0" aria-hidden="true" />
            <span>{completed ? "Đã hoàn tiền giả lập" : "Đang chờ xác minh hoàn tiền"} ({formatVnd(totalVnd)})</span>
          </Badge>
        </div>
        {!completed && <p>Yêu cầu hoàn tiền toàn bộ đang được xử lý độc lập với việc hủy vé.</p>}
      </div>
    </div>
  );
}
