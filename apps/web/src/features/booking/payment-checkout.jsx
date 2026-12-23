import { onlineManager } from "@tanstack/react-query";
import {
  formatCinemaDate,
  formatCinemaTime,
  formatVnd,
} from "@cinema-booking-system/shared";
import {
  Banknote,
  Check,
  CircleCheck,
  Clock,
  Lock,
  QrCode,
  Ticket,
} from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, useLoaderData, useLocation, useRevalidator } from "react-router";
import { Alert } from "../../components/ui/alert.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Badge } from "../../components/ui/badge.jsx";
import { Card } from "../../components/ui/card.jsx";
import { cn } from "../../lib/cn.js";
import { useAuthSession } from "../auth/auth-context.jsx";
import { usePaymentInitiation } from "./use-payment-initiation.js";

const subscribeOnline = onlineManager.subscribe.bind(onlineManager);
const isOnline = onlineManager.isOnline.bind(onlineManager);

/** @param {any} booking */
function showtimeLabel(booking) {
  const showtime = booking.showtime;
  return [
    showtime.movieTitle,
    showtime.cinema.name,
    showtime.roomName,
    formatCinemaDate(showtime.scheduledStart) +
      " " +
      formatCinemaTime(showtime.scheduledStart),
  ].join(" • ");
}

/** @param {{booking: any, actorKey: string, receivedAt: number, recheck: () => void}} props */
function LockedPayment({ booking, actorKey, receivedAt, recheck }) {
  const online = useSyncExternalStore(subscribeOnline, isOnline);
  const payment = usePaymentInitiation(actorKey, booking.id);
  const [now, setNow] = useState(() => performance.now());
  const rechecked = useRef("");
  const { holdExpiresAt, serverTime, quote, contact } = booking;
  const duration = Math.max(
    0,
    Date.parse(holdExpiresAt) - Date.parse(serverTime),
  );
  const left = Math.max(0, duration - Math.max(0, now - receivedAt));
  const seconds = Math.ceil(left / 1000);
  const countdown = [Math.floor(seconds / 60), seconds % 60]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
  const payable = Boolean(
    left &&
    booking.checkoutLocked &&
    booking.canStartNewAttempt &&
    booking.status === "pending" &&
    booking.showtime.bookable &&
    quote &&
    booking.allowedPaymentModes.includes("simulated"),
  );

  useEffect(() => {
    if (!left) return;
    const timer = setTimeout(
      () => setNow(performance.now()),
      Math.min(left, 1000),
    );
    return () => clearTimeout(timer);
  }, [left, now]);

  useEffect(() => {
    if (left || !online || rechecked.current === holdExpiresAt) return;
    rechecked.current = holdExpiresAt;
    recheck();
  }, [holdExpiresAt, left, online, recheck]);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.63fr)_minmax(0,1fr)]">
      <Card className="self-start space-y-5">
        <h1 className="text-2xl font-bold">Xác nhận thanh toán đơn đặt vé</h1>
        <div className="flex flex-wrap items-end justify-between gap-3 border border-[var(--border-subtle)] bg-[var(--background)] p-4">
          <div>
            <p className="text-sm font-semibold">
              Số tiền thanh toán (đã khóa)
            </p>
            <p className="mt-1 text-3xl font-bold text-[var(--primary)]">
              {quote ? formatVnd(quote.totalVnd) : "Chưa có giá"}
            </p>
          </div>
          {payable && online && (
            <Badge variant="success">
              <CircleCheck size={14} aria-hidden="true" /> Sẵn sàng thanh toán
            </Badge>
          )}
        </div>
        <Button
          className="min-h-12 w-full rounded-none"
          disabled={!online || !payable || payment.blocked}
          loading={payment.busy}
          onClick={() => {
            if (
              payable &&
              isOnline() &&
              performance.now() - receivedAt < duration
            )
              void payment.submit();
          }}
        >
          {payment.hasKey ? "Gửi lại yêu cầu thanh toán" : "Thanh toán"}
        </Button>
        {(payment.notice || payment.hasKey) && (
          <p role="status" className="text-sm">
            {payment.notice || "Đang xác minh yêu cầu thanh toán trước đó."}
          </p>
        )}
        <p className="text-center text-sm text-[var(--muted-foreground)]">
          Thanh toán giả lập. Nhấn một lần để gửi yêu cầu.
        </p>
        {(!payable || !online) && (
          <Alert variant="warning">
            <p>
              {!online
                ? "Không có kết nối mạng."
                : !left
                  ? "Đã hết thời gian giữ ghế."
                  : "Đơn đặt vé chưa đủ điều kiện thanh toán."}
            </p>
            <Button variant="outline" disabled={!online} onClick={recheck}>
              Kiểm tra lại
            </Button>
          </Alert>
        )}
      </Card>
      <Card className="min-w-0 space-y-4 break-words">
        <div className="space-y-2">
          <h2 className="text-xl font-bold">Đơn đặt vé đã khóa — Chỉ đọc</h2>
          <Badge
            variant="neutral"
            className="border border-[var(--border-subtle)] bg-[var(--muted)] text-sm text-[var(--muted-foreground)]"
          >
            <Lock size={14} aria-hidden="true" /> Nội dung &amp; giá đã khóa
            (Chỉ đọc)
          </Badge>
        </div>
        <div className="flex items-start gap-2 bg-[var(--warning-bg)] p-3 text-sm font-semibold text-[var(--warning-fg)]">
          <Clock size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            Thời gian giữ ghế còn lại: {countdown} (Không gia hạn khi tải lại)
          </span>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Suất chiếu</h3>
          <p className="mt-1 text-sm">{showtimeLabel(booking)}</p>
        </div>
        <div className="border-y border-[var(--border-subtle)] py-3">
          <p>
            Ghế: {booking.seatLabels.join(", ")}{" "}
            {quote && "(" + formatVnd(quote.seatSubtotalVnd) + ")"}
          </p>
          {quote?.concessions.map((/** @type {any} */ item) => (
            <p key={item.comboId}>
              {item.quantity}× {item.name} (
              {formatVnd(item.unitPriceVnd * item.quantity)})
            </p>
          ))}
        </div>
        {contact && (
          <div>
            <h3 className="text-sm font-semibold">Người nhận vé</h3>
            <p className="mt-1 text-sm">
              {contact.fullName} ({contact.email})
            </p>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-4 font-semibold">
          <span>Tổng</span>
          <span className="text-xl text-[var(--primary)]">
            {quote ? formatVnd(quote.totalVnd) : "—"}
          </span>
        </div>
      </Card>
    </div>
  );
}

const emailStatusLabels = {
  not_queued: "Chưa xếp hàng gửi",
  queued: "Đã xếp hàng gửi",
  submitted: "Máy chủ email đã tiếp nhận",
  failed: "Gửi email thất bại",
  unknown: "Chưa xác minh được",
};
const actionLink =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border)] px-4 py-2 text-center font-semibold";
const confirmedAction =
  "inline-flex min-h-11 items-center justify-center gap-2 px-4 py-2 text-center text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";
const ticketAction = "Xem vé điện tử & Mã QR";

/** @param {{loaded: any, hasBookingDetailRoute: boolean}} props */
function BookingResult({ loaded, hasBookingDetailRoute }) {
  const { revalidate, state } = useRevalidator();
  const online = useSyncExternalStore(subscribeOnline, isOnline);
  const heading = useRef(/** @type {HTMLHeadingElement | null} */ (null));
  const [checks, setChecks] = useState(0);
  const checking = useRef(false);
  const booking = loaded.data.value;
  const attempt = loaded.attempt ?? booking.latestAttempt;
  const confirmed = booking.status === "confirmed";
  const expired =
    booking.status === "expired" ||
    (booking.status === "pending" &&
      (!booking.showtime.bookable ||
        Date.parse(booking.serverTime) >= Date.parse(booking.holdExpiresAt)));
  const canPay =
    booking.status === "pending" &&
    booking.checkoutLocked &&
    booking.canStartNewAttempt &&
    !loaded.checkIncomplete &&
    !expired &&
    booking.quote &&
    booking.allowedPaymentModes.includes("simulated");
  const pending =
    attempt?.status === "pending" ||
    attempt?.confirmation === "pending" ||
    loaded.checkIncomplete;
  const compensations = booking.compensations ?? [];
  const needsCheck =
    pending ||
    compensations.some((/** @type {any} */ item) => item.status === "required");
  const delayUntil = loaded.retryAfterSeconds
    ? loaded.fetchedAt + loaded.retryAfterSeconds * 1000
    : 0;
  const [delayElapsed, setDelayElapsed] = useState(0);

  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    if (!delayUntil) return;
    const timer = setTimeout(
      () => setDelayElapsed(delayUntil),
      Math.max(0, delayUntil - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [delayUntil]);

  const throttled = delayUntil > delayElapsed;
  useEffect(() => {
    if (!online || !needsCheck || checks >= 6 || throttled || state !== "idle")
      return;
    function check() {
      if (document.visibilityState !== "visible" || checking.current) return;
      checking.current = true;
      setChecks((count) => count + 1);
      void revalidate().finally(() => {
        checking.current = false;
      });
    }
    const timer = setTimeout(check, 3000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [checks, needsCheck, online, revalidate, state, throttled]);

  let bookingStatus = "Chờ xác nhận";
  if (confirmed) bookingStatus = "Đã xác nhận";
  else if (booking.status === "cancelled") bookingStatus = "Đã hủy";
  else if (expired) bookingStatus = "Đã hết thời gian đặt vé";
  let paymentStatus = "Chưa có lần thanh toán";
  if (loaded.checkIncomplete || attempt?.status === "pending")
    paymentStatus = "Đang xác minh thanh toán";
  else if (attempt?.confirmation === "unusable")
    paymentStatus = "Đã thu tiền nhưng không dùng để xác nhận";
  else if (attempt?.confirmation === "pending")
    paymentStatus = "Đang xác minh đặt chỗ";
  else if (attempt?.status === "failed") paymentStatus = "Thất bại";
  else if (attempt?.status === "succeeded") paymentStatus = "Thành công";
  const ticketEmail = /** @type {keyof typeof emailStatusLabels} */ (
    booking.tickets?.emailStatus
  );
  const ticketsAvailable = booking.tickets?.available === true;
  const ticketDestination =
    ticketsAvailable && hasBookingDetailRoute
      ? "/bookings/" + encodeURIComponent(booking.id)
      : null;
  const emailLabel =
    ticketEmail === "queued" && booking.contact?.email
      ? emailStatusLabels.queued + " tới " + booking.contact.email
      : emailStatusLabels[ticketEmail];
  const title = confirmed ? "Đặt vé thành công" : "Kết quả đặt vé";
  const seatsLink =
    "/showtimes/" + encodeURIComponent(booking.showtime.id) + "/seats";

  return (
    <Card className="mx-auto mt-4 w-full max-w-[720px] space-y-6 break-words sm:mt-6 sm:p-8">
      <div className="space-y-2 text-center">
        {confirmed && (
          <span className="mx-auto flex size-14 items-center justify-center rounded-full bg-[var(--success-bg)] text-[var(--success-fg)]">
            <Check aria-hidden="true" />
          </span>
        )}
        <h1
          className="text-2xl font-bold focus-visible:outline-none! sm:text-3xl"
          ref={heading}
          tabIndex={-1}
        >
          {title}
        </h1>
        {confirmed && (
          <p className="text-sm text-[var(--muted-foreground)]">
            Kết quả đã được xác thực từ hệ thống đặt vé.
          </p>
        )}
      </div>
      <dl
        className="border border-[var(--border-subtle)] bg-[var(--background)] px-4 py-2"
        aria-live="polite"
      >
        {confirmed && (
          <div className="flex items-center justify-between gap-4 border-b border-[var(--border-subtle)] py-3">
            <dt className="text-sm font-semibold text-[var(--muted-foreground)]">
              Mã đặt chỗ
            </dt>
            {/* BKG-04 does not currently return a public reference. */}
            <dd className="font-bold">
              <span aria-hidden="true">—</span>
              <span className="sr-only">Chưa có mã đặt chỗ</span>
            </dd>
          </div>
        )}
        <ResultLine
          label="Trạng thái đặt chỗ"
          value={bookingStatus}
          successIcon={confirmed ? CircleCheck : undefined}
        />
        <ResultLine
          label={
            confirmed && attempt && attempt.confirmation !== "accepted"
              ? "Lần thanh toán gần nhất"
              : "Thanh toán"
          }
          value={paymentStatus}
          successIcon={paymentStatus === "Thành công" ? Banknote : undefined}
        />
        {confirmed && (
          <>
            <ResultLine
              label="Vé điện tử QR"
              divider
              value={
                ticketsAvailable
                  ? ticketDestination
                    ? "Đã phát hành (xem mã QR chi tiết tại trang Vé điện tử)"
                    : "Đã phát hành"
                  : "Chưa có vé điện tử"
              }
            />
            {ticketEmail && (
              <ResultLine label="Email xác nhận" value={emailLabel} />
            )}
          </>
        )}
      </dl>
      {compensations.length > 0 && (
        <ul className="space-y-2" aria-label="Hoàn tiền">
          {compensations.map((/** @type {any} */ item) => (
            <li
              key={item.attemptId}
              className="border border-[var(--border-subtle)] px-4 py-2"
            >
              {item.kind === "reversal"
                ? "Hoàn trả khoản thu không dùng"
                : "Hoàn tiền do hủy đặt chỗ"}
              {" • "}
              {formatVnd(item.amountVnd)}
              {" • "}
              {item.status === "completed"
                ? "Đã hoàn tất"
                : "đang chờ hoàn tất"}
            </li>
          ))}
        </ul>
      )}
      <p className="flex items-center gap-2 border border-[var(--border-subtle)] bg-[var(--muted)] px-4 py-3 text-sm">
        <Ticket aria-hidden="true" size={18} className="shrink-0" />
        <span>
          {showtimeLabel(booking)} • Ghế {booking.seatLabels.join(", ")}
          {booking.quote && " • Tổng " + formatVnd(booking.quote.totalVnd)}
        </span>
      </p>
      {(needsCheck ||
        canPay ||
        (expired && booking.showtime.bookable) ||
        !confirmed) && (
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          {needsCheck && (
            <Button
              variant="outline"
              disabled={!online || throttled}
              loading={state !== "idle"}
              onClick={() => {
                if (checking.current) return;
                checking.current = true;
                void revalidate().finally(() => {
                  checking.current = false;
                });
              }}
            >
              Kiểm tra lại
            </Button>
          )}
          {canPay && (
            <Link className={actionLink} to={"../payment"} relative="path">
              {attempt ? "Thử thanh toán lại" : "Tiếp tục thanh toán"}
            </Link>
          )}
          {expired && booking.showtime.bookable && (
            <Link className={actionLink} to={seatsLink}>
              Chọn ghế lại
            </Link>
          )}
          {!confirmed && (
            <Link className={actionLink} to="/">
              Về trang khám phá phim
            </Link>
          )}
        </div>
      )}
      {confirmed && (
        <div className="grid gap-4 sm:grid-cols-2">
          {ticketDestination ? (
            <Link
              to={ticketDestination}
              className={
                confirmedAction +
                " bg-[var(--primary)] text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)]"
              }
            >
              <QrCode size={16} aria-hidden="true" /> {ticketAction}
            </Link>
          ) : (
            <Button
              disabled
              aria-description={
                ticketsAvailable
                  ? "Trang chi tiết vé chưa sẵn sàng"
                  : "Vé điện tử chưa được phát hành"
              }
              className={
                confirmedAction +
                " rounded-none text-sm sm:text-sm disabled:opacity-70"
              }
            >
              <QrCode size={16} aria-hidden="true" /> {ticketAction}
            </Button>
          )}
          <Link
            to="/"
            className={
              confirmedAction +
              " border border-[var(--border)] hover:bg-[var(--muted)]"
            }
          >
            Về trang khám phá phim
          </Link>
        </div>
      )}
      {!online && (
        <Alert variant="warning">
          Không có kết nối mạng. Hãy kết nối lại để kiểm tra kết quả.
        </Alert>
      )}
    </Card>
  );
}

/** @param {{label:string, value:string, divider?: boolean, successIcon?: import("lucide-react").LucideIcon}} props */
function ResultLine({ label, value, divider, successIcon: Icon }) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm",
        divider && "mt-2 border-t border-[var(--border-subtle)]",
      )}
    >
      <dt className="font-semibold">{label}</dt>
      <dd className="min-w-0 break-words">
        {Icon ? (
          <Badge variant="success" className="text-sm">
            <Icon size={14} aria-hidden="true" /> {value}
          </Badge>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}

/** @param {{hasBookingDetailRoute?: boolean}} [props] */
export function PaymentCheckout({ hasBookingDetailRoute = false } = {}) {
  const loaded = useLoaderData();
  const { user } = useAuthSession();
  const { pathname } = useLocation();
  const { revalidate, state } = useRevalidator();
  const onPayment = pathname.endsWith("/payment");
  const heading = onPayment
    ? "Xác nhận thanh toán đơn đặt vé"
    : "Kết quả đặt vé";
  if (loaded.actorKey && loaded.actorKey !== (user?.id ?? "guest")) {
    return <Link to="/booking-lookup">Tra cứu vé</Link>;
  }
  if (loaded.kind === "ok" && onPayment) {
    return (
      <LockedPayment
        key={loaded.actorKey + ":" + loaded.bookingId}
        booking={loaded.data.value}
        actorKey={loaded.actorKey}
        receivedAt={loaded.data.at}
        recheck={() => void revalidate()}
      />
    );
  }
  if (loaded.kind === "ok")
    return (
      <BookingResult
        key={loaded.actorKey + ":" + loaded.bookingId}
        loaded={loaded}
        hasBookingDetailRoute={hasBookingDetailRoute}
      />
    );
  return (
    <section>
      <h1 className="text-2xl font-bold">{heading}</h1>
      {loaded.kind !== "ok" && (
        <Alert variant="warning">
          <p>
            {loaded.kind === "offline"
              ? "Không có kết nối mạng."
              : "Không thể đọc thông tin đặt vé."}
          </p>
          <Button
            variant="outline"
            loading={state !== "idle"}
            onClick={() => void revalidate()}
          >
            Kiểm tra lại
          </Button>
        </Alert>
      )}
    </section>
  );
}
