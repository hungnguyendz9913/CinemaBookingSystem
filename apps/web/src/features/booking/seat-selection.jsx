import { useBookingDraft } from "./use-booking-draft.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { countPhysicalSeats, createsIsolatedSeat, MAX_PHYSICAL_SEATS_PER_BOOKING, ROLES } from "@cinema-booking-system/shared";
import { Alert } from "../../components/ui/alert.jsx";
import { ApiErrorFeedback } from "../../components/ui/api-error-feedback.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { createIdempotencyKey } from "../../lib/idempotency-key.js";
import { SystemFeedbackPage } from "../../pages/system-feedback-page.jsx";
import { getApiBaseUrl } from "../auth/api.js";
import { useAuthSession } from "../auth/auth-context.jsx";
import { formatBusinessTime } from "../showtimes/data.js";
import { connectSeatAvailability } from "./live-seats.js";
import { SeatMap } from "./seat-map.jsx";

const vnd = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" });
const modes = { live: "Đang đồng bộ trực tiếp", polling: "Đang cập nhật định kỳ", stale: "Đang xác minh lại tình trạng ghế", loading: "Đang tải sơ đồ ghế" };
const messages = {
  SEAT_UNAVAILABLE: "Ghế vừa được người khác giữ. Vui lòng chọn lại.",
  INVALID_SEAT_SELECTION: `Lựa chọn không hợp lệ. Hãy chọn trọn ghế đôi, không quá ${MAX_PHYSICAL_SEATS_PER_BOOKING} ghế và tránh để lại ghế lẻ.`,
  BOOKING_VERSION_CONFLICT: "Đặt chỗ đã thay đổi. Vui lòng kiểm tra lại ghế đang giữ.",
  HOLD_EXPIRED: "Đã hết thời gian giữ ghế. Vui lòng chọn lại.",
  SHOWTIME_CLOSED: "Suất chiếu đã ngừng nhận đặt chỗ.",
  CHECKOUT_LOCKED: "Đặt chỗ đã được khóa và không thể đổi ghế.",
  RATE_LIMIT_EXCEEDED: "Bạn đã đạt giới hạn giữ ghế. Vui lòng thử lại sau.",
};

export function SeatSelectionRoute() {
  const { showtimeId } = useParams();
  const auth = useAuthSession();
  if (auth.isChecking) return <p role="status">Đang kiểm tra phiên đăng nhập…</p>;
  if (auth.user && auth.user.role !== ROLES.CUSTOMER) return <SystemFeedbackPage mode="forbidden" />;
  return <SeatSelection key={`${showtimeId}:${auth.user?.id ?? "guest"}`} showtimeId={showtimeId} auth={auth} />;
}

function SeatSelection({ showtimeId, auth }) {
  const { state } = useLocation();
  const navigate = useNavigate();
  const { authorizedRequest, authApi, user } = auth;
  const [snapshot, setSnapshot] = useState(null);
  const [draft, dispatch] = useBookingDraft();
  const selected = draft.showtimeId === showtimeId ? draft.units : [];
  useEffect(() => { dispatch({ type: "OPEN_SEATS", showtimeId }); }, [dispatch, showtimeId]);
  const [hold, setHold] = useState(null);
  const [recovering, setRecovering] = useState(true);
  const [failedRecovery, setFailedRecovery] = useState(null);
  const [mode, setMode] = useState("loading");
  const [feedback, setFeedback] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [retryIntent, setRetryIntent] = useState(null);
  const [tick, setTick] = useState(() => performance.now());
  const [clock, setClock] = useState(null);
  const sync = useRef(null);
  const attempted = useRef(null);
  const alive = useRef(false);
  const storageKey = `cinema:seat-booking:${user?.id ?? "guest"}:${showtimeId}`;
  const path = `/showtimes/${encodeURIComponent(showtimeId)}`;
  const request = useCallback((url, opts) => user
    ? authorizedRequest(url, opts) : authApi.requestAuthorized(url, opts, null), [user, authorizedRequest, authApi]);

  const observeServerTime = useCallback((serverTime) => {
    const ms = Date.parse(serverTime);
    if (Number.isFinite(ms)) {
      const observed = performance.now();
      setClock((previous) => !previous || previous.ms < ms ? { ms, observed } : previous);
      setTick(observed);
    }
  }, []);

  const remember = useCallback((bookingId) => {
    try {
      if (bookingId) sessionStorage.setItem(storageKey, bookingId);
      else sessionStorage.removeItem(storageKey);
    } catch {
      // Storage may be blocked. Navigation still carries the non-authorizing reference.
    }
  }, [storageKey]);

  const expireHold = useCallback(() => {
    remember(null);
    attempted.current = null;
    dispatch({ type: "RESET" });
    setHold(null);
    setRetryIntent(null);
    setFeedback(messages.HOLD_EXPIRED);
    sync.current?.refreshAfterExpiry();
  }, [remember, dispatch]);

  const recover = useCallback(async (bookingId, signal) => {
    try {
      const booking = await request(`/bookings/${encodeURIComponent(bookingId)}`, { signal });
      if (!alive.current || signal?.aborted) return;
      setFailedRecovery(null);
      if (booking?.id !== bookingId || booking?.showtime?.id !== showtimeId || booking?.status !== "pending" ||
        booking.reviewStatus === "ineligible" || !Array.isArray(booking.heldUnitIds) || !booking.heldUnitIds.length ||
        !booking.showtime.bookable || Date.parse(booking.holdExpiresAt) <= Date.parse(booking.serverTime)) {
        expireHold();
        return;
      }
      observeServerTime(booking.serverTime);
      const restored = { bookingId, unitIds: booking.heldUnitIds, expiresAt: booking.holdExpiresAt,
        bookingVersion: booking.bookingVersion, locked: booking.checkoutLocked, showtimeId };
      dispatch({ type: "ACCEPT_HOLD", hold: restored });
      setHold(restored);
    } catch (error) {
      if (!alive.current || signal?.aborted) return;
      if (signal && (!error?.status || error.status >= 500 || error.status === 429)) {
        setFailedRecovery({ bookingId, signal });
        return;
      }
      setFailedRecovery(null);
      dispatch({ type: "RESET" });
      setHold(null);
      if ([401, 404].includes(error?.status)) remember(null);
      setFeedback("Không thể xác minh chỗ đang giữ. Bạn có thể tra cứu đặt chỗ hoặc chọn lại.");
    }
  }, [request, showtimeId, remember, observeServerTime, dispatch, expireHold]);

  const retryReads = useCallback(() => {
    void sync.current?.refresh();
    if (!failedRecovery || recovering || failedRecovery.signal.aborted) return;
    const { bookingId, signal } = failedRecovery;
    setRecovering(true);
    void recover(bookingId, signal).finally(() => {
      if (!signal.aborted) setRecovering(false);
    });
  }, [failedRecovery, recovering, recover]);

  useEffect(() => {
    if (!failedRecovery) return;
    window.addEventListener("online", retryReads);
    return () => window.removeEventListener("online", retryReads);
  }, [failedRecovery, retryReads]);

  useEffect(() => {
    alive.current = true;
    const abort = new AbortController();
    const url = new URL("/ws", new URL(getApiBaseUrl(), window.location.origin));
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const feed = connectSeatAvailability({ showtimeId, url: url.href,
      readSnapshot: (signal) => request(`${path}/seats${user ? "" : "?checkout=true"}`, { signal }),
      onSnapshot: (next) => { observeServerTime(next.serverTime); setSnapshot(next); setLoadError(null); },
      onMode: setMode, onError: setLoadError,
      onInvalidated: () => { setSnapshot(null); dispatch({ type: "RESET" }); setHold(null); },
    });
    sync.current = feed;
    let stored;
    try { stored = sessionStorage.getItem(storageKey); } catch { /* optional history */ }
    const bookingId = typeof state?.bookingId === "string" ? state.bookingId : stored;
    queueMicrotask(async () => {
      if (abort.signal.aborted) return;
      if (bookingId) await recover(bookingId, abort.signal);
      if (!abort.signal.aborted) setRecovering(false);
    });
    return () => { alive.current = false; abort.abort(); feed.close(); };
  }, [path, showtimeId, request, user, storageKey, state?.bookingId, recover, observeServerTime, dispatch]);

  const hasClock = Boolean(clock);
  useEffect(() => {
    if (!hasClock) return;
    const timer = setInterval(() => setTick(performance.now()), 1000);
    return () => clearInterval(timer);
  }, [hasClock]);

  const estimatedNow = clock ? clock.ms + Math.max(0, tick - clock.observed) : Infinity;
  const remaining = hold ? Math.max(0, Math.ceil((Date.parse(hold.expiresAt) - estimatedNow) / 1000)) : 0;
  const heldIds = remaining > 0 ? hold.unitIds : [];
  useEffect(() => {
    if (!hold || remaining > 0) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) expireHold();
    });
    return () => { cancelled = true; };
  }, [hold, remaining, expireHold]);
  const bookable = snapshot?.showtime.bookable && estimatedNow < Date.parse(snapshot.showtime.scheduledStart);
  const fresh = !recovering && !failedRecovery && (mode === "live" || mode === "polling");
  const units = snapshot?.units ?? [];
  const finalIds = units.filter((unit) => selected.includes(unit.unitId) && (unit.status === "available" || heldIds.includes(unit.unitId))).map(({ unitId }) => unitId);
  const unchanged = heldIds.length > 0 && heldIds.length === finalIds.length && heldIds.every((id) => finalIds.includes(id));
  const isolation = finalIds.length > 0 && !unchanged && createsIsolatedSeat(units, finalIds, heldIds);

  const seatCount = countPhysicalSeats(units, finalIds);
  const overLimit = !unchanged && seatCount > MAX_PHYSICAL_SEATS_PER_BOOKING;

  async function submit(retry = null) {
    if (busy || (!retry && (!fresh || !bookable || isolation || overLimit || !finalIds.length || hold?.locked))) return;
    if (unchanged && !retry) {
      navigate(`/checkout/${encodeURIComponent(hold.bookingId)}/concessions`, { state: { showtimeId } });
      return;
    }
    const input = retry?.input ?? { unitIds: finalIds, ...(remaining > 0 ? { bookingId: hold.bookingId, expectedVersion: hold.bookingVersion } : {}) };
    const fingerprint = JSON.stringify(input);
    const key = retry?.key ?? (attempted.current?.fingerprint === fingerprint ? attempted.current.key : createIdempotencyKey());
    attempted.current = { fingerprint, key };
    setBusy(true);
    setRetryIntent(null);
    setFeedback(null);
    try {
      const accepted = await request(`${path}/holds`, { method: "POST", idempotencyKey: key, body: input });
      if (!alive.current) return;
      observeServerTime(accepted.serverTime);
      setHold(accepted);
      dispatch({ type: "ACCEPT_HOLD", hold: accepted });
      remember(accepted.bookingId);
      attempted.current = null;
      void sync.current?.refresh();
    } catch (error) {
      if (!alive.current) return;
      if (error?.status > 0 && error.status < 500 && error.code !== "OPERATION_PENDING") attempted.current = null;
      else setRetryIntent({ input, key });
      setFeedback(messages[error?.code] ?? "Chưa thể xác nhận giữ ghế. Vui lòng kiểm tra và thử lại.");
      if (input.bookingId) {
        setHold(null);
        await recover(input.bookingId);
      }
      await sync.current?.refresh();
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  const labels = units.filter(({ unitId }) => finalIds.includes(unitId)).flatMap(({ slots }) => slots.map(({ label }) => label));
  const price = snapshot?.prices && units.filter(({ unitId }) => finalIds.includes(unitId))
    .reduce((sum, unit) => sum + snapshot.prices[`${unit.seatType}PriceVnd`], 0);
  const seconds = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;
  const showtime = snapshot?.showtime;

  return <section className="space-y-5 py-5 md:py-8" aria-labelledby="seat-heading">
    <header className="space-y-2">
      <Link to="/" className="text-sm font-semibold text-[var(--primary)]">Quay lại lịch chiếu</Link>
      <h1 id="seat-heading" className="text-2xl font-bold md:text-3xl">{showtime?.movieTitle ?? "Chọn ghế"}</h1>
      {showtime && <p>{showtime.cinema.name} · {showtime.roomName} · {formatBusinessTime(showtime.scheduledStart)} · {showtime.format?.toUpperCase()}</p>}
      <p role="status" className="text-sm text-muted-foreground">{modes[mode]}</p>
    </header>
    {loadError && (
      <ApiErrorFeedback
        compact
        error={loadError}
        title={loadError.status === 404 ? "Không tìm thấy suất chiếu" : undefined}
        onRetry={failedRecovery ? null : retryReads}
      />
    )}
    {failedRecovery && <Alert variant="warning">
      Không thể xác minh chỗ đang giữ. Vui lòng thử lại trước khi chọn ghế.
      <Button variant="outline" className="ml-2" disabled={recovering} onClick={retryReads}>Thử lại</Button>
    </Alert>}
    {showtime && !bookable && <Alert variant="warning">{messages.SHOWTIME_CLOSED}</Alert>}
    {showtime && bookable && units.length > 0 && units.every((unit) => unit.status !== "available") && !heldIds.length &&
      <Alert variant="info">Hiện không còn ghế trống cho suất chiếu này.</Alert>}
    {feedback && <Alert variant="warning">{feedback} <Link to="/booking-lookup" className="underline">Tra cứu đặt chỗ</Link></Alert>}
    {snapshot && <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,20rem)]">
      <SeatMap units={units} selectedIds={finalIds} heldIds={heldIds} disabled={!fresh || !bookable || busy || Boolean(hold?.locked)}
        onToggle={(id) => dispatch({ type: "TOGGLE_SEAT", id, showtimeId })} />
      <Card className="space-y-4" aria-labelledby="seat-summary-heading">
        <h2 id="seat-summary-heading" className="text-lg font-semibold">Ghế đã chọn</h2>
        <p>{labels.length ? labels.join(", ") : "Chưa chọn ghế"}</p>
        {seatCount > 0 && <p className="text-sm text-muted-foreground">Đã chọn {`${seatCount}/${MAX_PHYSICAL_SEATS_PER_BOOKING}`} ghế</p>}
        {remaining > 0 && <dl><dt>Thời gian giữ ghế</dt><dd className="font-semibold tabular-nums">{seconds}</dd></dl>}
        {hold?.locked ? <p className="text-sm">{messages.CHECKOUT_LOCKED}</p>
          : snapshot.pricingStatus !== "resolved" ? <p className="text-sm">Chưa có giá tham khảo cho suất chiếu này.</p>
          : labels.length > 0 && price != null && <p>Giá ghế tham khảo <strong>{vnd.format(price)}</strong></p>}
        {overLimit && <Alert variant="warning">Mỗi đặt chỗ được giữ tối đa {MAX_PHYSICAL_SEATS_PER_BOOKING} ghế. Ghế đôi được tính là 2 ghế.</Alert>}
        {isolation && <Alert variant="info">Lựa chọn này để lại ghế lẻ trong dãy.</Alert>}
        {hold?.locked ? <Button className="w-full" disabled={!fresh || !bookable || !remaining || busy}
          onClick={() => navigate(`/checkout/${encodeURIComponent(hold.bookingId)}/review`)}>
          Quay lại xem đặt chỗ
        </Button> : <Button className="w-full" loading={busy} loadingLabel="Đang giữ ghế…"
          disabled={!fresh || !bookable || !finalIds.length || isolation || overLimit} onClick={() => submit()}>
          {unchanged ? "Tiếp tục" : remaining > 0 ? "Cập nhật ghế" : "Giữ ghế"}
        </Button>}
        {retryIntent && !hold?.locked && <Button variant="outline" onClick={() => submit(retryIntent)}>Kiểm tra lại yêu cầu giữ ghế</Button>}
      </Card>
    </div>}
  </section>;
}
