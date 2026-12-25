import { formatCinemaDate, formatCinemaTime } from "@cinema-booking-system/shared";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Alert } from "../../components/ui/alert.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { Input } from "../../components/ui/input.jsx";
import { requestJson } from "../auth/api.js";
import { useAuthSession } from "../auth/auth-context.jsx";
import { clearBookingAccess, handOffBookingAccess } from "./booking-access.js";
import { bookingNotFound, bookingStatusLabels } from "./booking-display.js";

const codePattern = /^[A-Za-z0-9-]{1,32}$/;
const otpPattern = /^[0-9]{6}$/;
const proofError = "Mã xác minh không hợp lệ hoặc đã hết hạn. Vui lòng kiểm tra hoặc yêu cầu mã mới.";

const actions = {
  lookup: "/booking-lookup",
  send: "/booking-lookup/challenges",
  verify: "/booking-lookup/challenges/verify",
};

function LookupForm({ actorId, signedIn }) {
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  const [summary, setSummary] = useState(null);
  const [challenge, setChallenge] = useState(null);
  const [otp, setOtp] = useState("");
  const [pending, setPending] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [retryWindows, setRetryWindows] = useState({ lookup: 0, send: 0, verify: 0 });
  const [now, setNow] = useState(Date.now);
  const active = useRef(null);
  const codeInput = useRef(null);
  const otpInput = useRef(null);
  const sendButton = useRef(null);

  useEffect(() => {
    clearBookingAccess();
    return () => active.current?.abort();
  }, []);

  const watchingTime = Boolean(challenge) || Object.values(retryWindows).some((deadline) => deadline > now);

  useEffect(() => {
    if (!watchingTime) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [watchingTime]);

  useEffect(() => {
    if (challenge) otpInput.current?.focus();
    else if (summary) sendButton.current?.focus();
  }, [challenge, summary]);

  const resendSeconds = challenge ? Math.ceil(Math.max(0, Date.parse(challenge.resendAvailableAt) - now) / 1000) : 0;
  const expired = challenge && Date.parse(challenge.expiresAt) <= now;
  async function post(action, body, accept) {
    if (active.current || Date.now() < retryWindows[action]) return;
    const controller = new AbortController();
    active.current = controller;
    setFeedback(null);
    setPending(action);
    try {
      const data = await requestJson(actions[action], {
        method: "POST", body, signal: controller.signal, credentials: "omit",
      });
      if (!controller.signal.aborted) accept(data);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 429 && error.retryAfterSeconds) {
        const receivedAt = Date.now();
        setRetryWindows((previous) => ({ ...previous, [action]: receivedAt + error.retryAfterSeconds * 1000 }));
        setNow(receivedAt);
      }
      const message = error.status === 404 ? bookingNotFound
        : error.status === 429 ? "Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau."
        : error.status === 422 && action === "verify" ? proofError
        : error.status === 0 ? "Không thể kết nối tới máy chủ. Vui lòng kiểm tra mạng và thử lại."
        : "Không thể hoàn tất yêu cầu. Vui lòng thử lại.";
      setFeedback({ message, field: error.status === 422 && action === "verify" ? "otp" : null });
      if (error.status === 422 && action === "verify") otpInput.current?.focus();
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(null);
      }
    }
  }

  function changeCode(event) {
    active.current?.abort();
    active.current = null;
    setPending(null);
    setCode(event.target.value);
    setSummary(null);
    setChallenge(null);
    setFeedback(null);
    setOtp("");
  }

  function lookup(event) {
    event.preventDefault();
    const bookingCode = code.trim();
    if (!codePattern.test(bookingCode)) {
      setFeedback({ message: "Nhập mã đặt chỗ từ 1–32 ký tự gồm chữ, số hoặc dấu gạch ngang.", field: "code" });
      codeInput.current?.focus();
      return;
    }
    if (summary) return;
    void post("lookup", { bookingCode }, (data) => {
      const { movieTitle, cinemaName, scheduledStart, status } = data;
      setSummary({ movieTitle, cinemaName, scheduledStart, status });
    });
  }

  function send() {
    if (challenge && Date.parse(challenge.resendAvailableAt) > Date.now()) return;
    void post("send", { bookingCode: code.trim() }, (data) => {
      const { challengeId, expiresAt, resendAvailableAt } = data;
      setChallenge({ challengeId, expiresAt, resendAvailableAt });
      setOtp("");
      setNow(Date.now());
    });
  }

  function verify(event) {
    event.preventDefault();
    if (!challenge || Date.parse(challenge.expiresAt) <= Date.now()) {
      setNow(Date.now());
      return;
    }
    if (!otpPattern.test(otp)) {
      setFeedback({ message: "Nhập đúng 6 chữ số xác minh.", field: "otp" });
      otpInput.current?.focus();
      return;
    }
    void post("verify", { challengeId: challenge.challengeId, otp }, (data) => {
      const { bookingId, bookingAccessToken, expiresAt } = data;
      handOffBookingAccess({ bookingId, bookingAccessToken, expiresAt, actorId });
      void navigate(`/bookings/${encodeURIComponent(bookingId)}`, { state: { bookingOrigin: "lookup" } });
    });
  }

  return (
    <Card role="region" aria-labelledby="booking-lookup-title" className="mx-auto mt-4 w-full max-w-[480px] p-5 sm:mt-6 sm:p-8 sm:pb-4">
      <h1 id="booking-lookup-title" className="text-2xl font-bold">Tra cứu vé bằng mã đặt chỗ</h1>
      <p className="mt-2 text-[var(--muted-foreground)]">
        Dành cho khách đặt vé không cần tài khoản để xem vé điện tử QR hoặc hủy vé theo chính sách.
      </p>
      {feedback && <Alert className="mt-6 rounded-none border-[var(--primary)] px-3 py-2.5" variant="error">{feedback.message}</Alert>}
      <form className={feedback ? "mt-4" : "mt-6"} onSubmit={lookup} noValidate>
        <label className="text-sm font-semibold" htmlFor="booking-code">Mã đặt chỗ *</label>
        <Input id="booking-code" ref={codeInput} autoComplete="off" spellCheck={false} required value={code}
          aria-describedby="booking-code-help" invalid={feedback?.field === "code"} onChange={changeCode}
          className="mt-2 rounded-none" placeholder="Ví dụ: CBS-8F4K2M" />
        <p id="booking-code-help" className="mt-2 text-sm text-[var(--muted-foreground)]">
          Nhập chính xác mã đặt chỗ nhận được sau khi đặt vé.
        </p>
        {!summary && <Button className="mt-10 w-full rounded-none" type="submit" loading={pending === "lookup"}
          loadingLabel="Đang tra cứu…" disabled={Boolean(pending) || retryWindows.lookup > now}>Tra cứu đặt chỗ</Button>}
      </form>
      {summary && (
        <section className="mt-6 border-t border-[var(--border-subtle)] pt-5" aria-labelledby="booking-summary-title">
          <h2 id="booking-summary-title" className="font-bold">Thông tin đặt chỗ</h2>
          <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 break-words text-sm">
            <dt>Phim</dt><dd className="font-medium">{summary.movieTitle}</dd>
            <dt>Cụm rạp</dt><dd>{summary.cinemaName}</dd>
            <dt>Suất chiếu</dt><dd>{formatCinemaDate(summary.scheduledStart)} — {formatCinemaTime(summary.scheduledStart)}</dd>
            <dt>Trạng thái</dt><dd>{bookingStatusLabels[summary.status]}</dd>
          </dl>
          {!challenge && <Button ref={sendButton} className="mt-5 w-full rounded-none" onClick={send}
            loading={pending === "send"} loadingLabel="Đang gửi mã…" disabled={retryWindows.send > now}>Gửi mã xác minh</Button>}
        </section>
      )}
      {challenge && (
        <form className="mt-6 space-y-3 border-t border-[var(--border-subtle)] pt-5" onSubmit={verify} noValidate>
          <p role="status" className="text-sm text-[var(--muted-foreground)]">
            {expired ? "Mã xác minh đã hết hạn. Hãy yêu cầu mã mới." : "Mã xác minh đã được yêu cầu gửi tới email nhận vé."}
          </p>
          <label htmlFor="booking-otp" className="block text-sm font-semibold">Mã xác minh (OTP)</label>
          <Input ref={otpInput} id="booking-otp" className="rounded-none" autoComplete="one-time-code" inputMode="numeric"
            maxLength={6} required value={otp} invalid={feedback?.field === "otp"} onChange={(event) => setOtp(event.target.value)} />
          <Button type="submit" className="w-full rounded-none" loading={pending === "verify"} loadingLabel="Đang xác minh…"
            disabled={Boolean(pending) || Boolean(expired) || retryWindows.verify > now}>Xác minh và xem vé</Button>
          <Button className="w-full rounded-none" variant="outline" onClick={send} loading={pending === "send"}
            disabled={Boolean(pending) || resendSeconds > 0 || retryWindows.send > now}>
            {resendSeconds > 0 ? `Gửi lại mã (${resendSeconds}s)` : "Gửi lại mã"}
          </Button>
        </form>
      )}
      <div className="mt-6 border-t border-[var(--border-subtle)] pt-2 text-center text-sm">
        <Link className="inline-flex min-h-11 items-center underline" to={signedIn ? "/account/bookings" : "/sign-in"}>
          {signedIn ? "Xem lịch sử vé" : "Đã có tài khoản? Đăng nhập để xem lịch sử vé"}
        </Link>
      </div>
    </Card>
  );
}

export function BookingLookupRoute() {
  const { user } = useAuthSession();
  const actorId = user?.id ?? null;
  return <LookupForm key={actorId ?? "guest"} actorId={actorId} signedIn={user?.role === "customer"} />;
}
