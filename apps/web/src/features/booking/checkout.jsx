import { Clock, CupSoda, Lock, ShieldCheck } from "lucide-react";
import {
  onlineManager,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Link,
  Navigate,
  useBeforeUnload,
  useBlocker,
  useFetcher,
  useLoaderData,
  useMatch,
  useNavigate,
  useParams,
} from "react-router";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { previewConcessions } from "@cinema-booking-system/shared";
import { checkoutContactSchema } from "@cinema-booking-system/shared/schemas";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { useCheckoutShellMeta } from "../../components/shells/checkout-shell.jsx";
import { Alert } from "../../components/ui/alert.jsx";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { Confirm } from "../../components/ui/confirm-dialog.jsx";
import { Input } from "../../components/ui/input.jsx";
import { Label } from "../../components/ui/label.jsx";
import { cn } from "../../lib/cn.js";
import { createIdempotencyKey } from "../../lib/idempotency-key.js";
import { SystemFeedbackPage } from "../../pages/system-feedback-page.jsx";
import { useAuthSession } from "../auth/auth-context.jsx";
import { formatBusinessTime } from "../showtimes/data.js";
import {
  createOfflineError,
  loadConcessionOptions,
  resolveCheckoutRequester,
} from "./checkout-route.js";
import { useBookingDraft } from "./use-booking-draft.js";

const money = new Intl.NumberFormat("vi-VN", {
  style: "currency",
  currency: "VND",
});

const problems = {
  pricing_unavailable:
    "Không thể tiến hành thanh toán: Bảng giá áp dụng cho suất chiếu này đang thiếu hoặc không khả dụng. Vui lòng thử lại sau.",
  pricing_conflict:
    "Không thể tiến hành thanh toán: Bảng giá áp dụng cho suất chiếu này đang thiếu hoặc bị xung đột cấu hình. Vui lòng thử lại sau.",
  combo_unavailable:
    "Combo đã ngừng bán. Vui lòng bỏ hoặc thay combo rồi xem lại đơn.",
};

/** @param {number} seconds */
function formatCountdown(seconds) {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = String(Math.floor(safe / 60)).padStart(2, "0");
  const secs = String(safe % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function useOnlineStatus() {
  return useSyncExternalStore(
    (listener) => onlineManager.subscribe(listener),
    () => onlineManager.isOnline(),
    () => true,
  );
}

const outlineLinkClass =
  "inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card)] px-4 py-2.5 text-center text-sm font-semibold text-[var(--foreground)] transition-colors duration-150 hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:text-base";

export function CheckoutRoute() {
  const { bookingId } = useParams();
  const review = Boolean(useMatch("/checkout/:bookingId/review"));
  const auth = useAuthSession();
  const loaderData = useLoaderData();

  if (auth.isChecking) {
    return <p role="status">Đang kiểm tra phiên đăng nhập…</p>;
  }
  if (auth.status === "error") {
    return <SystemFeedbackPage mode="session_rejected" />;
  }
  if (auth.user && auth.user.role !== ROLES.CUSTOMER) {
    return <SystemFeedbackPage mode="forbidden" />;
  }

  return (
    <Checkout
      key={[auth.user?.id, bookingId, review].join(":")}
      auth={auth}
      id={bookingId}
      review={review}
      loaderData={loaderData}
    />
  );
}

function Checkout({ auth, id, review, loaderData }) {
  const [draft, dispatch] = useBookingDraft();
  const isOnline = useOnlineStatus();
  const actorKey = auth.user?.id ?? "guest";
  const request = useMemo(() => resolveCheckoutRequester(auth), [auth]);
  const path = "/bookings/" + encodeURIComponent(id);
  const queryKey = useMemo(
    () => ["checkout", actorKey, id],
    [actorKey, id],
  );

  const matchingLoader =
    loaderData &&
    loaderData.bookingId === id &&
    (!loaderData.actorKey || loaderData.actorKey === actorKey)
      ? loaderData
      : null;
  const initialBooking =
    matchingLoader?.kind === "ok" ? matchingLoader.data : undefined;
  const initialLoaderError =
    matchingLoader?.kind === "error" ? matchingLoader : null;

  const queryDefaults = {
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
    networkMode: /** @type {const} */ ("always"),
  };

  const booking = useQuery({
    ...queryDefaults,
    queryKey,
    initialData: initialBooking,
    initialDataUpdatedAt: matchingLoader?.fetchedAt,
    enabled:
      isOnline &&
      !initialBooking &&
      !initialLoaderError &&
      matchingLoader?.kind !== "offline" &&
      matchingLoader?.kind !== "forbidden" &&
      matchingLoader?.kind !== "session_rejected",
    queryFn: async ({ signal }) => {
      if (!onlineManager.isOnline()) throw createOfflineError();
      return {
        value: await request(path, { signal }),
        at: performance.now(),
      };
    },
  });

  const b = booking.data?.value;
  const activeBookingError =
    booking.error ??
    (!booking.data && initialLoaderError && !booking.isFetchedAfterMount
      ? initialLoaderError.error
      : null);
  const activeBookingErrorAt = booking.error
    ? booking.errorUpdatedAt
    : (initialLoaderError?.errorUpdatedAt ?? 0);

  const [noticeOverride, setNoticeOverride] = useState(
    /** @type {{ forId: number | null, text: string } | null} */ (null),
  );
  const [now, setNow] = useState(() => Date.now());
  const fetcher = useFetcher();
  const saving = fetcher.state !== "idle";
  const lastResult = fetcher.state === "idle" ? fetcher.data : null;

  const writeAccessError =
    lastResult && !lastResult.ok && lastResult.error?.status === 403
      ? lastResult.error.code === "AUTH_ORIGIN_FORBIDDEN"
        ? /** @type {const} */ ("session_rejected")
        : /** @type {const} */ ("forbidden")
      : null;

  const catalog = useQuery({
    ...queryDefaults,
    queryKey: [...queryKey, "options"],
    enabled:
      isOnline &&
      !writeAccessError &&
      !!b &&
      !review &&
      !b.checkoutLocked &&
      b.reviewStatus !== "ineligible" &&
      !booking.isError,
    queryFn: ({ signal }) => loadConcessionOptions(request, path, signal),
  });

  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const pending = useRef(false);
  const intent = useRef(null);
  const leaving = useRef(false);
  const submissionSeq = useRef(0);
  const processedSubmission = useRef(0);
  const activeSubmission = useRef(
    /** @type {{ id: number, lock: boolean, setError?: Function } | null} */ (
      null
    ),
  );
  const navigate = useNavigate();
  const client = useQueryClient();

  const error =
    /** @type {Error & { status?: number, code?: string, retryAfterSeconds?: number }} */ (
      activeBookingError ?? catalog.error
    );

  const accessErrorMode =
    writeAccessError ??
    (matchingLoader?.kind === "forbidden" ||
    matchingLoader?.kind === "session_rejected"
      ? matchingLoader.kind
      : error?.status === 403
        ? error?.code === "AUTH_ORIGIN_FORBIDDEN"
          ? "session_rejected"
          : "forbidden"
        : null);

  const lostContext =
    !accessErrorMode && [401, 404].includes(error?.status ?? 0);
  const lost = Boolean(accessErrorMode) || lostContext;

  const writeLimitedUntil =
    lastResult && !lastResult.ok && lastResult.error?.status === 429
      ? (lastResult.completedAt ?? 0) +
        Math.max(1, lastResult.error.retryAfterSeconds ?? 30) * 1000
      : 0;
  const limitedUntil =
    error?.status === 429
      ? (activeBookingError ? activeBookingErrorAt : catalog.errorUpdatedAt) +
        Math.max(1, error.retryAfterSeconds ?? 30) * 1000
      : 0;
  const until = Math.max(writeLimitedUntil, limitedUntil);
  const effectiveNow = Math.max(
    now,
    activeBookingErrorAt,
    catalog.errorUpdatedAt,
    lastResult?.completedAt ?? 0,
  );
  const wait = Math.max(0, Math.ceil((until - effectiveNow) / 1000));

  const derivedActionNotice = (() => {
    if (!lastResult || lastResult.staleActor)
      return { text: "", variant: /** @type {"warning" | "success"} */ ("warning") };
    if (lastResult.offline) {
      return {
        text: "Không có kết nối mạng. Vui lòng kết nối lại và kiểm tra đặt chỗ trước khi xác nhận.",
        variant: /** @type {const} */ ("warning"),
      };
    }
    if (lastResult.ok) {
      return review && lastResult.intent !== "confirm"
        ? {
            text: "Đã lưu thông tin. Vui lòng kiểm tra giá và xác nhận đặt chỗ.",
            variant: /** @type {const} */ ("success"),
          }
        : { text: "", variant: /** @type {const} */ ("warning") };
    }
    const err = lastResult.error ?? {};
    if (err.status === 429 || [401, 403, 404].includes(err.status)) {
      return { text: "", variant: /** @type {const} */ ("warning") };
    }
    if (err.status === 422) {
      return {
        text: "Thông tin hoặc số lượng chưa hợp lệ. Vui lòng kiểm tra lại.",
        variant: /** @type {const} */ ("warning"),
      };
    }
    const conflict = err.status === 409 && err.code !== "OPERATION_PENDING";
    return {
      text: conflict
        ? "Đơn hoặc giá đã thay đổi. Hãy xem lại trước khi xác nhận."
        : "Chưa xác định được kết quả. Kiểm tra trạng thái đơn trước khi tiếp tục.",
      variant: /** @type {const} */ ("warning"),
    };
  })();

  const hasNoticeOverride = Boolean(
    noticeOverride &&
      (noticeOverride.forId === null ||
        noticeOverride.forId === (lastResult?.submissionId ?? null)),
  );
  const notice = hasNoticeOverride ? noticeOverride.text : derivedActionNotice.text;
  const noticeVariant = hasNoticeOverride
    ? /** @type {const} */ ("warning")
    : derivedActionNotice.variant;

  const dirty =
    draft.bookingId === id &&
    draft.dirty &&
    !lost &&
    !b?.checkoutLocked &&
    b?.reviewStatus !== "ineligible";

  const blocker = useBlocker(
    () =>
      dirty &&
      !booking.isError &&
      !lost &&
      !leaving.current &&
      !pending.current,
  );

  useBeforeUnload((event) => {
    if (dirty || pending.current) {
      event.preventDefault();
      event.returnValue = true;
    }
  });

  useEffect(() => {
    if (lost) {
      dispatch({ type: "RESET" });
      client.removeQueries({ queryKey });
    } else if (b) {
      dispatch({ type: "SYNC_SERVER", booking: b });
    }
  }, [b, lost, dispatch, client, queryKey]);

  useEffect(() => {
    if (!until) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= until) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);

  const { refetch: readBooking } = booking;
  const { refetch: readCatalog, isEnabled: hasCatalog } = catalog;
  const reload = useCallback(async () => {
    if (!onlineManager.isOnline()) return { isError: true, data: undefined };
    const result = await readBooking();
    if (
      alive.current &&
      !result.isError &&
      result.data?.value &&
      hasCatalog &&
      !result.data.value.checkoutLocked &&
      result.data.value.reviewStatus !== "ineligible"
    ) {
      await readCatalog();
    }
    return result;
  }, [readBooking, readCatalog, hasCatalog]);

  const wasOnlineRef = useRef(isOnline);
  useEffect(() => {
    const previouslyOnline = wasOnlineRef.current;
    wasOnlineRef.current = isOnline;
    if (!previouslyOnline && isOnline && !pending.current && !wait && !lost) {
      void reload();
    }
  }, [isOnline, reload, wait, lost]);

  useEffect(() => {
    function resume() {
      if (
        onlineManager.isOnline() &&
        document.visibilityState !== "hidden" &&
        !pending.current &&
        !wait &&
        !lost
      ) {
        void reload();
      }
    }
    window.addEventListener("pageshow", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [reload, wait, lost]);

  const refreshing = booking.isFetching || catalog.isFetching;
  const stale =
    !isOnline || booking.isError || (!review && catalog.isError);

  useEffect(() => {
    const result = fetcher.data;
    if (fetcher.state !== "idle" || !result) return;
    const meta = activeSubmission.current;
    if (!meta || result.submissionId !== meta.id) return;
    if (processedSubmission.current === result.submissionId) return;
    processedSubmission.current = result.submissionId;
    activeSubmission.current = null;
    pending.current = false;

    if (!alive.current) return;

    if (result.offline || result.staleActor) return;

    if (result.ok) {
      const next = result.booking;
      intent.current = null;
      dispatch({ type: "SYNC_SERVER", booking: next, replace: true });
      if (!review) {
        leaving.current = true;
        navigate("/checkout/" + id + "/review");
      }
      return;
    }

    const err = result.error ?? {};
    if (err.status === 429) {
      return;
    }
    if (err.status === 422) {
      const fields = err.details?.map((detail) => detail.field) ?? [];
      for (const name of ["email", "fullName", "phone"]) {
        if (fields.includes("contact." + name) || fields.includes(name)) {
          meta.setError?.(name, { type: "server" }, { shouldFocus: true });
        }
      }
      if (fields.some((field) => field.startsWith("concessions"))) {
        void reload();
      }
      return;
    }
    if (err.status === 403) {
      dispatch({ type: "RESET" });
      client.removeQueries({ queryKey });
      return;
    }
    if (err.status === 401 || err.status === 404) {
      dispatch({ type: "RESET" });
      client.removeQueries({ queryKey });
      leaving.current = true;
      navigate("/booking-lookup", { replace: true });
      return;
    }

    const conflict = err.status === 409 && err.code !== "OPERATION_PENDING";
    if (conflict) intent.current = null;
    const subId = result.submissionId;
    void reload().then((fresh) => {
      if (!alive.current || fresh.isError) return;
      if (fresh.data?.value?.checkoutLocked) {
        setNoticeOverride({ forId: subId, text: "" });
      } else if (!conflict) {
        setNoticeOverride({
          forId: subId,
          text: "Đã tải lại đặt chỗ. Hãy kiểm tra thông tin trước khi tiếp tục.",
        });
      }
    });
  }, [fetcher.state, fetcher.data, dispatch, review, navigate, id, reload, client, queryKey]);

  function submit(changes, lock = false, setError = undefined) {
    if (!onlineManager.isOnline()) {
      setNoticeOverride({
        forId: null,
        text: "Không có kết nối mạng. Vui lòng kết nối lại và kiểm tra đặt chỗ trước khi tiếp tục.",
      });
      return;
    }
    if (
      pending.current ||
      saving ||
      wait ||
      refreshing ||
      stale ||
      !b ||
      b.checkoutLocked ||
      b.reviewStatus === "ineligible"
    ) {
      return;
    }

    pending.current = true;
    setNoticeOverride(null);
    setNow(Date.now());

    const body = { expectedVersion: b.bookingVersion, ...changes };
    if (lock) {
      const fingerprint = JSON.stringify(body);
      if (intent.current?.fingerprint !== fingerprint) {
        intent.current = { fingerprint, key: createIdempotencyKey() };
      }
    }

    const submissionId = ++submissionSeq.current;
    activeSubmission.current = { id: submissionId, lock, setError };

    fetcher.submit(
      {
        submissionId,
        intent: lock ? "confirm" : "patch",
        body,
        ...(lock ? { idempotencyKey: intent.current.key } : {}),
      },
      {
        method: lock ? "POST" : "PATCH",
        encType: "application/json",
      },
    );
  }

  if (accessErrorMode) {
    return <SystemFeedbackPage mode={accessErrorMode} />;
  }
  if (lostContext) {
    return <Navigate to="/booking-lookup" replace />;
  }

  if (!b) {
    if (
      !isOnline ||
      booking.fetchStatus === "paused" ||
      (!booking.isFetching &&
        matchingLoader?.kind === "offline" &&
        !activeBookingError)
    ) {
      return (
        <Card className="mx-auto max-w-xl space-y-4">
          <Alert variant="error" title="Không có kết nối mạng">
            Không thể tải thông tin đặt chỗ khi thiết bị đang ngoại tuyến. Vui
            lòng kết nối lại mạng và thử lại.
          </Alert>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={() => void reload()}
              disabled={!isOnline || refreshing || wait > 0}
            >
              Thử lại
            </Button>
            <Link
              to="/booking-lookup"
              className="inline-flex min-h-11 items-center rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--muted)]"
            >
              Tra cứu đặt chỗ
            </Link>
          </div>
        </Card>
      );
    }

    if (activeBookingError || booking.isError) {
      return (
        <Card className="mx-auto max-w-xl space-y-4">
          <Alert variant="error" title="Không thể tải đặt chỗ">
            {wait > 0
              ? "Bạn gửi quá nhiều yêu cầu. Vui lòng thử lại sau " +
                wait +
                " giây."
              : notice ||
                "Không thể tải đặt chỗ. Vui lòng kiểm tra kết nối và thử lại."}
          </Alert>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={() => void reload()}
              disabled={!isOnline || refreshing || wait > 0}
            >
              Thử lại
            </Button>
            <Link
              to="/booking-lookup"
              className="inline-flex min-h-11 items-center rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--muted)]"
            >
              Tra cứu đặt chỗ
            </Link>
          </div>
        </Card>
      );
    }

    return <p role="status">Đang tải đặt chỗ…</p>;
  }

  return (
    <div className="space-y-4">
      {blocker.state === "blocked" && (
        <Confirm
          confirmLabel="Bỏ thay đổi"
          onCancel={blocker.reset}
          onConfirm={() => {
            dispatch({ type: "SYNC_SERVER", booking: b, replace: true });
            blocker.proceed();
          }}
        >
          Bạn có thay đổi chưa lưu. Bạn muốn bỏ thay đổi và rời trang?
        </Confirm>
      )}
      {refreshing && (
        <p
          role="status"
          aria-live="polite"
          className="text-sm font-medium text-[var(--muted-foreground)]"
        >
          Đang cập nhật đặt chỗ…
        </p>
      )}
      {!isOnline && (
        <Alert variant="warning" title="Mất kết nối mạng">
          <p>
            Dữ liệu đặt chỗ đang hiển thị có thể đã cũ. Các thao tác lưu và xác
            nhận tạm khóa cho đến khi kết nối lại và cập nhật thành công.
          </p>
          <div className="mt-2">
            <Button
              variant="outline"
              size="compact"
              onClick={() => void reload()}
              disabled={!isOnline || refreshing || wait > 0}
            >
              Thử lại
            </Button>
          </div>
        </Alert>
      )}
      {isOnline && booking.isError && (
        <Alert variant="warning" title="Dữ liệu có thể đã cũ">
          <p>
            Không thể cập nhật thông tin đặt chỗ mới nhất. Vui lòng thử lại để
            xác minh trước khi tiếp tục.
          </p>
          <div className="mt-2">
            <Button
              variant="outline"
              size="compact"
              onClick={() => void reload()}
              disabled={refreshing || wait > 0}
            >
              Thử lại
            </Button>
          </div>
        </Alert>
      )}
      {wait > 0 && (
        <Alert variant="warning">
          Bạn gửi quá nhiều yêu cầu. Vui lòng thử lại sau {wait} giây.
        </Alert>
      )}
      <Order
        key={b.id}
        b={b}
        review={review}
        isCustomer={auth.user?.role === ROLES.CUSTOMER}
        submit={submit}
        notice={notice}
        noticeVariant={noticeVariant}
        onAcknowledgeConflict={() => {
          dispatch({ type: "ACKNOWLEDGE_CONFLICT" });
          setNoticeOverride({
            forId: null,
            text: "Đã xác nhận cập nhật mới nhất. Vui lòng kiểm tra tổng tiền và bấm 'Xác nhận & Thanh toán' lần nữa để khóa đơn.",
          });
        }}
        catalog={catalog}
        busy={saving || refreshing || wait > 0 || stale}
        saving={saving}
        stale={stale}
        isOnline={isOnline}
        at={booking.data.at}
        retry={reload}
      />
    </div>
  );
}

function Order({
  b,
  review,
  isCustomer,
  submit,
  busy,
  saving,
  stale,
  isOnline,
  notice,
  noticeVariant,
  onAcknowledgeConflict,
  catalog,
  at,
  retry,
}) {
  const [draft, dispatch] = useBookingDraft();
  const { setMeta } = useCheckoutShellMeta();
  const { showtime: s, quote: q, checkoutLocked: locked } = b;
  const heading = useRef(null);
  useEffect(() => {
    window.scrollTo?.(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [review]);

  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const left = Math.max(
    0,
    Math.ceil(
      (Math.min(Date.parse(b.holdExpiresAt), Date.parse(s.scheduledStart)) -
        Date.parse(b.serverTime) -
        Math.max(0, now - at)) /
        1000,
    ),
  );
  const countdownText = formatCountdown(left);
  const expired = !left || !s.bookable || b.reviewStatus === "ineligible";
  const editable = !expired && !locked;

  useEffect(() => {
    if (!review) {
      setMeta({
        caption: `${s.movieTitle} • ${s.cinema.name} • ${s.roomName} • ${formatBusinessTime(s.scheduledStart)} • Ghế: ${b.seatLabels.join(", ")}`,
        countdownText,
      });
    } else {
      setMeta({ countdownText, caption: null });
    }
    return () => setMeta(null);
  }, [review, s.movieTitle, s.cinema.name, s.roomName, s.scheduledStart, b.seatLabels, countdownText, setMeta]);

  const counts =
    draft.bookingId === b.id
      ? draft.counts
      : Object.fromEntries(b.concessions.map((c) => [c.comboId, c.quantity]));
  const unavailable = b.concessions.filter((c) =>
    b.unavailableComboIds?.includes(c.comboId),
  );
  const options = useMemo(() => catalog.data?.items ?? [], [catalog.data]);
  const catalogComplete = catalog.data?.complete ?? true;
  const optionsById = useMemo(
    () => new Map(options.map((item) => [item.id, item])),
    [options],
  );
  const missing = catalogComplete
    ? b.concessions.filter((c) => !optionsById.has(c.comboId))
    : b.concessions.filter((c) => b.unavailableComboIds?.includes(c.comboId));
  const unseenStored = useMemo(
    () =>
      !catalogComplete
        ? b.concessions.filter(
            (c) =>
              !optionsById.has(c.comboId) &&
              !b.unavailableComboIds?.includes(c.comboId),
          )
        : [],
    [catalogComplete, b.concessions, optionsById, b.unavailableComboIds],
  );

  const base = "/checkout/" + b.id;
  const seatsPath = "/showtimes/" + s.id + "/seats";

  const concessions = useMemo(() => {
    const byId = new Map();
    for (const item of options) {
      const qty = counts[item.id] ?? 0;
      if (qty > 0) byId.set(item.id, qty);
    }
    for (const stored of unseenStored) {
      if (byId.has(stored.comboId)) continue;
      const qty = Object.hasOwn(counts, stored.comboId)
        ? counts[stored.comboId]
        : stored.quantity;
      if (qty > 0) byId.set(stored.comboId, qty);
    }
    return Array.from(byId, ([comboId, quantity]) => ({ comboId, quantity }));
  }, [options, unseenStored, counts]);

  const previewOptions = useMemo(() => {
    if (!unseenStored.length) return options;
    const quotedById = new Map(
      (q?.concessions ?? []).map((item) => [item.comboId, item]),
    );
    const extras = [];
    for (const stored of unseenStored) {
      const quoted = quotedById.get(stored.comboId);
      if (!quoted) return null;
      extras.push({
        id: stored.comboId,
        name: quoted.name,
        unitPriceVnd: quoted.unitPriceVnd,
      });
    }
    return [...options, ...extras];
  }, [options, unseenStored, q]);

  const subtotal = previewOptions
    ? previewConcessions(previewOptions, counts)
    : null;
  const preview = !review && editable && catalog.isSuccess;
  const invalid =
    previewOptions !== null &&
    (subtotal === null ||
      (q && !Number.isSafeInteger(q.seatSubtotalVnd + subtotal)));
  const canReprice =
    b.reviewStatus === "pricing_unavailable" && b.concessions.length > 0;
  const hasRemoval =
    canReprice &&
    b.concessions.some((c) => (counts[c.comboId] ?? 0) < c.quantity);

  const selectedPreviewCombos = useMemo(() => {
    if (!previewOptions) return [];
    return previewOptions
      .map((item) => ({
        id: item.id,
        name: item.name,
        quantity: counts[item.id] ?? 0,
        unitPriceVnd: item.unitPriceVnd,
      }))
      .filter((item) => item.quantity > 0);
  }, [previewOptions, counts]);

  const problemAlert = problems[b.reviewStatus] && (
    <Alert variant="error">
      <div className="space-y-2">
        <p>
          {canReprice
            ? "Không thể tính giá đơn hiện tại. Hãy giảm hoặc bỏ combo và kiểm tra lại giá."
            : problems[b.reviewStatus]}
        </p>
        {review && unavailable.length > 0 && (
          <ul className="list-disc pl-5 text-sm">
            {unavailable.map((c) => (
              <li key={c.comboId}>
                Combo {c.comboId} × {c.quantity}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button variant="outline" size="compact" onClick={() => void retry()} disabled={busy}>
            Kiểm tra lại
          </Button>
          {review && b.reviewStatus === "combo_unavailable" && editable && (
            <Link
              to={base + "/concessions"}
              className="inline-flex min-h-11 items-center rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--muted)]"
            >
              Quay lại chỉnh bắp nước
            </Link>
          )}
        </div>
      </div>
    </Alert>
  );

  const conflictBanner = draft.conflict && editable && (
    <Alert variant="warning" title="Đơn đặt chỗ đã thay đổi">
      <p>
        Đơn đặt chỗ vừa được cập nhật ở phiên hoặc tab khác. Các thông tin bạn
        đang nhập vẫn được giữ lại — vui lòng kiểm tra lại tóm tắt đơn trước khi
        tiếp tục.
      </p>
      <div className="mt-2">
        <Button
          variant="outline"
          size="compact"
          onClick={() => dispatch({ type: "DISCARD_DRAFT" })}
        >
          Dùng dữ liệu mới nhất
        </Button>
      </div>
    </Alert>
  );

  const showtimeText = `${s.movieTitle} • ${s.cinema.name} • ${s.roomName} • ${formatBusinessTime(s.scheduledStart)} • ${s.format.toUpperCase()}`;

  return (
    <section className="space-y-5 [overflow-wrap:anywhere]">
      {notice &&
        (noticeVariant === "success" ? (
          <Alert variant="success">{notice}</Alert>
        ) : (
          <Alert variant="warning">
            <span role="status">{notice}</span>
          </Alert>
        ))}
      {expired && (
        <Alert variant="error">
          {s.bookable
            ? "Đã hết thời gian giữ ghế."
            : "Suất chiếu đã ngừng nhận đặt chỗ."}{" "}
          <Link className="font-semibold underline" to={s.bookable ? seatsPath : "/"}>
            {s.bookable ? "Chọn lại ghế" : "Chọn suất khác"}
          </Link>
        </Alert>
      )}
      {locked && (
        <Alert variant="info">
          Đặt chỗ đã được khóa. Không thể thay đổi ghế, bắp nước hoặc thông tin
          liên hệ.
        </Alert>
      )}
      {!review && problemAlert}
      {conflictBanner}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_23rem] xl:grid-cols-[minmax(0,1fr)_24rem]">
        {/* Left column */}
        {review || locked ? (
          <Card className="min-w-0 space-y-5">
            {problemAlert}
            <Contact
              b={b}
              isCustomer={isCustomer}
              headingRef={heading}
              editable={editable && !!q && !stale}
              busy={busy}
              submit={submit}
              conflict={draft.conflict}
              onAcknowledgeConflict={onAcknowledgeConflict}
            />
          </Card>
        ) : (
          <div className="min-w-0 space-y-4">
            <header className="space-y-1">
              <h1
                tabIndex={-1}
                ref={heading}
                className="scroll-mt-40 text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
              >
                Chọn combo bắp nước (Tùy chọn)
              </h1>
              <p className="text-sm text-[var(--muted-foreground)] sm:text-base">
                Bạn có thể bỏ qua bước này nếu không có nhu cầu.
              </p>
            </header>

            {editable && (
              <>
                {!catalogComplete && catalog.isSuccess && (
                  <Alert variant="warning" title="Danh sách combo vừa thay đổi">
                    <p>
                      Danh mục combo thay đổi trong lúc tải. Các lựa chọn trước
                      đó của bạn vẫn được giữ lại.
                    </p>
                    <div className="mt-2">
                      <Button
                        variant="outline"
                        size="compact"
                        disabled={busy}
                        onClick={() => void catalog.refetch()}
                      >
                        Tải lại danh sách
                      </Button>
                    </div>
                  </Alert>
                )}

                {catalog.isError ? (
                  <Alert variant="error" title="Không tải được danh sách combo">
                    <p>Vui lòng kiểm tra kết nối và thử lại.</p>
                    <div className="mt-2">
                      <Button
                        variant="outline"
                        size="compact"
                        disabled={!isOnline || busy}
                        onClick={() => void catalog.refetch()}
                      >
                        Thử lại
                      </Button>
                    </div>
                  </Alert>
                ) : !isOnline && !catalog.data ? (
                  <Alert variant="error" title="Không có kết nối mạng">
                    Không thể tải danh sách combo khi thiết bị đang ngoại tuyến.
                  </Alert>
                ) : catalog.isPending ? (
                  <p role="status" className="text-sm text-[var(--muted-foreground)]">
                    Đang tải combo…
                  </p>
                ) : (
                  <div className="space-y-3">
                    {!options.length && (
                      <Card>
                        <p className="text-sm text-[var(--muted-foreground)]">
                          Chưa có combo nào đang bán. Bạn có thể tiếp tục đặt vé
                          mà không chọn bắp nước.
                        </p>
                      </Card>
                    )}

                    {missing.map((c) => (
                      <Alert key={c.comboId} variant="warning">
                        Combo {c.comboId} × {c.quantity} sẽ được bỏ khi tiếp
                        tục.
                      </Alert>
                    ))}

                    {options.map((item) => {
                      const n = counts[item.id] ?? 0;
                      const change = (value) =>
                        dispatch({
                          type: "SET_COMBO",
                          id: item.id,
                          quantity: value,
                        });
                      return (
                        <div
                          key={item.id}
                          className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:p-5"
                        >
                          <div className="flex min-w-0 items-start gap-3.5 sm:items-center">
                            <div
                              aria-hidden="true"
                              className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-[var(--muted)] text-[var(--muted-foreground)]"
                            >
                              <CupSoda className="h-6 w-6" />
                            </div>
                            <div className="min-w-0 space-y-1">
                              <h2 className="text-base font-bold leading-snug text-[var(--foreground)]">
                                {item.name}
                              </h2>
                              {item.description && (
                                <p className="text-sm text-[var(--muted-foreground)]">
                                  {item.description}
                                </p>
                              )}
                              <p className="hidden text-sm font-bold text-[var(--primary)] tabular-nums sm:block">
                                {money.format(item.unitPriceVnd)}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-3 sm:justify-end">
                            <p className="text-sm font-bold text-[var(--primary)] tabular-nums sm:hidden">
                              {money.format(item.unitPriceVnd)}
                            </p>
                            <div className="flex items-center gap-2">
                              <Button
                                variant="outline"
                                size="icon"
                                disabled={busy || !n}
                                aria-label={"Giảm " + item.name}
                                onClick={() => change(n - 1)}
                              >
                                −
                              </Button>
                              <output
                                aria-label={"Số lượng " + item.name}
                                className="min-w-8 text-center text-base font-bold text-[var(--foreground)] tabular-nums"
                              >
                                {n}
                              </output>
                              <Button
                                variant="outline"
                                size="icon"
                                disabled={busy || n >= 2147483647}
                                aria-label={"Tăng " + item.name}
                                onClick={() => change(n + 1)}
                              >
                                +
                              </Button>
                              {n > 0 && (
                                <Button
                                  variant="ghost"
                                  size="compact"
                                  aria-label={"Bỏ " + item.name}
                                  disabled={busy}
                                  onClick={() => change(0)}
                                >
                                  Bỏ
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {invalid && (
                      <Alert variant="error">
                        Số lượng vượt giới hạn. Vui lòng giảm số lượng.
                      </Alert>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Right column — Order summary matching Figma SCR-BKG-02 / SCR-BKG-03 */}
        <Card className="min-w-0 space-y-4 self-start lg:sticky lg:top-20">
          <h2 className="text-lg font-bold text-[var(--foreground)]">
            {review ? "Tổng kết & Xác nhận" : "Tóm tắt đặt vé"}
          </h2>

          <div className="flex items-center gap-2 rounded-lg bg-[var(--warning-bg)] px-3.5 py-2.5 text-sm font-semibold text-[var(--warning-fg)] tabular-nums">
            <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Thời gian giữ ghế còn lại: {countdownText}</span>
          </div>

          <div className="space-y-1 text-sm">
            <p className="font-bold text-[var(--foreground)]">Suất chiếu</p>
            <p className="leading-relaxed text-[var(--muted-foreground)]">
              {showtimeText}
            </p>
          </div>

          <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3 text-sm">
            <p className="text-[var(--foreground)]">
              Ghế: {b.seatLabels.join(", ")}
              {q ? ` (${money.format(q.seatSubtotalVnd)})` : ""}
            </p>
            {q && !(preview && invalid) && (
              <>
                {q.seats.length > 1 && (
                  <div className="space-y-1 text-xs text-[var(--muted-foreground)]">
                    {q.seats.map((u) => (
                      <Line
                        key={u.unitId}
                        name={"Ghế " + u.seatLabels.join(" + ")}
                        value={u.unitPriceVnd}
                      />
                    ))}
                  </div>
                )}

                {preview ? (
                  selectedPreviewCombos.length > 0 ? (
                    <div className="space-y-1 text-[var(--foreground)]">
                      {selectedPreviewCombos.map((c) => (
                        <p key={c.id}>
                          Bắp nước: {c.quantity}× {c.name} (
                          {money.format(c.quantity * c.unitPriceVnd)})
                        </p>
                      ))}
                    </div>
                  ) : (
                    <Line name="Bắp nước" value={subtotal ?? 0} />
                  )
                ) : q.concessions.length > 0 ? (
                  <div className="space-y-1 text-[var(--foreground)]">
                    {q.concessions.map((c) => (
                      <p key={c.comboId}>
                        {c.quantity}× {c.name} (
                        {money.format(c.quantity * c.unitPriceVnd)})
                      </p>
                    ))}
                  </div>
                ) : (
                  <Line name="Bắp nước" value={q.concessionSubtotalVnd} />
                )}
              </>
            )}
          </div>

          {q && !(preview && (invalid || subtotal === null)) && (
            <div
              className="flex items-baseline justify-between gap-2 border-t border-[var(--border-subtle)] pt-3"
              aria-live="polite"
            >
              <span className="text-base font-bold text-[var(--foreground)]">
                {review ? "Tổng thanh toán" : "Tổng tạm tính"}
              </span>
              <span className="shrink-0 text-xl font-bold text-[var(--primary)] tabular-nums">
                {money.format(
                  preview ? q.seatSubtotalVnd + subtotal : q.totalVnd,
                )}
              </span>
            </div>
          )}

          {editable && (
            <div className="space-y-2.5 pt-1">
              {review ? (
                <Button
                  className="w-full"
                  form="review-contact"
                  type="submit"
                  disabled={busy || !q}
                  loading={saving}
                  loadingLabel="Đang kiểm tra…"
                >
                  Xác nhận &amp; Thanh toán
                </Button>
              ) : (
                <Button
                  className="w-full"
                  disabled={
                    busy ||
                    catalog.isFetching ||
                    !preview ||
                    invalid ||
                    (!q &&
                      b.reviewStatus !== "combo_unavailable" &&
                      !hasRemoval)
                  }
                  loading={saving}
                  loadingLabel="Đang lưu bắp nước…"
                  onClick={() => submit({ concessions })}
                >
                  Tiếp tục kiểm tra thông tin
                </Button>
              )}
              {!saving && (
                <Link
                  className={outlineLinkClass}
                  to={review ? base + "/concessions" : seatsPath}
                  state={{ bookingId: b.id }}
                >
                  {review ? "Quay lại chỉnh bắp nước" : "Quay lại chọn ghế"}
                </Link>
              )}
            </div>
          )}

          {locked && !expired && b.canStartNewAttempt && (
            <Link
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2.5 text-center text-sm font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary-hover)] sm:text-base"
              to={base + "/payment"}
            >
              Tiếp tục thanh toán
            </Link>
          )}
        </Card>
      </div>
    </section>
  );
}

function Line({ name, value }) {
  return (
    <div className="flex justify-between gap-2">
      <span>{name}</span>
      <span className="shrink-0 tabular-nums">{money.format(value)}</span>
    </div>
  );
}

function Contact({
  b,
  isCustomer,
  headingRef,
  editable,
  busy,
  submit,
  conflict,
  onAcknowledgeConflict,
}) {
  const [draft, dispatch] = useBookingDraft();
  const initialValues = useMemo(() => {
    const restored =
      draft.dirtyContact && draft.bookingId === b.id && editable
        ? draft.contact
        : null;
    return restored ?? b.contact ?? { fullName: "", email: "", phone: null };
    // Only compute initial defaultValues for mount; subsequent server updates sync via reset effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b.id]);

  const {
    register,
    handleSubmit,
    setError,
    getValues,
    reset,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(checkoutContactSchema),
    defaultValues: initialValues,
  });

  const serverContactKey = JSON.stringify(b.contact ?? null);
  useEffect(() => {
    if (!draft.dirtyContact || b.checkoutLocked) {
      reset(b.contact ?? { fullName: "", email: "", phone: null });
    }
  }, [serverContactKey, draft.dirtyContact, b.checkoutLocked, b.contact, reset]);

  const save = (contact) => {
    if (!editable || busy) return;
    const contactChanged =
      !b.contact ||
      ["fullName", "email", "phone"].some(
        (key) => (contact[key] ?? null) !== (b.contact[key] ?? null),
      );
    if (contactChanged) {
      return submit({ contact }, false, setError);
    }
    if (conflict) {
      onAcknowledgeConflict();
      return;
    }
    return submit({ reviewVersion: b.quote.reviewVersion }, true, setError);
  };

  const fields = [
    [
      "fullName",
      "Họ và tên người nhận vé",
      "name",
      "Nhập họ tên từ 1 đến 150 ký tự.",
    ],
    [
      "email",
      "Email nhận vé QR",
      "email",
      "Vui lòng nhập email hợp lệ để nhận vé điện tử.",
    ],
    [
      "phone",
      "Số điện thoại (không bắt buộc)",
      "tel",
      "Nhập từ 7 đến 15 chữ số.",
    ],
  ];

  return (
    <form
      id="review-contact"
      className="space-y-5"
      onChange={() => dispatch({ type: "EDIT_CONTACT", contact: getValues() })}
      onSubmit={handleSubmit(save)}
      noValidate
    >
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1
            tabIndex={-1}
            ref={headingRef}
            className="scroll-mt-40 text-2xl font-bold leading-tight text-[var(--foreground)]"
          >
            Thông tin liên hệ nhận vé
          </h1>
          {isCustomer && (
            <Badge variant="info">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Đã điền sẵn từ tài khoản Customer
            </Badge>
          )}
        </div>
        <p className="text-sm text-[var(--muted-foreground)]">
          {isCustomer
            ? "Thông tin người nhận vé được tự động lấy từ hồ sơ tài khoản của bạn. Mã đặt chỗ và vé QR sẽ gửi về email này."
            : "Đặt vé không cần tài khoản. Mã đặt chỗ và vé QR sẽ gửi về email này."}
        </p>
      </div>

      {Object.keys(errors).length > 0 && (
        <Alert variant="error">Vui lòng kiểm tra các trường được đánh dấu.</Alert>
      )}

      <div
        className={cn(
          "space-y-4",
          isCustomer &&
            "rounded-xl border border-[var(--border-subtle)] bg-[var(--muted)]/50 p-4",
        )}
      >
        {fields.map(([key, label, autoComplete, message]) => (
          <div key={key} className="space-y-1.5">
            <Label htmlFor={key} required={key !== "phone"}>
              {label}
            </Label>
            <Input
              id={key}
              autoComplete={autoComplete}
              required={key !== "phone"}
              readOnly={!editable || busy}
              invalid={!!errors[key]}
              type={key === "fullName" ? "text" : autoComplete}
              className={cn(
                (!editable || busy) && "bg-[var(--muted)] text-[var(--muted-foreground)]",
              )}
              aria-describedby={errors[key] ? key + "-error" : undefined}
              {...register(
                /** @type {"phone"|"email"|"fullName"} */ (key),
                key === "phone"
                  ? { setValueAs: (value) => (value === "" ? null : value) }
                  : {},
              )}
            />
            {errors[key] && (
              <p
                id={key + "-error"}
                role="alert"
                className="text-sm font-medium text-[var(--error-fg)]"
              >
                {message}
              </p>
            )}
          </div>
        ))}
      </div>

      {editable && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-[var(--warning-bg)] px-4 py-3 text-sm leading-6 text-[var(--warning-fg)]">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p>
              <strong>Lưu ý khóa đơn:</strong> Sau khi bấm &apos;Xác nhận &amp;
              Thanh toán&apos;, danh sách ghế, combo bắp nước và giá vé sẽ được
              khóa cố định và không thể chỉnh sửa.
            </p>
            <p className="text-xs opacity-90">
              Nếu bạn sửa thông tin liên hệ, hệ thống sẽ lưu để bạn kiểm tra lại
              tổng tiền trước khi khóa đơn.
            </p>
          </div>
        </div>
      )}
    </form>
  );
}
