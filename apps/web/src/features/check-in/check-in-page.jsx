import { useEffect, useReducer, useRef, useState } from "react";
import { useParams } from "react-router";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { normalizeApiError } from "../../lib/api-error.js";
import { Alert } from "../../components/ui/alert.jsx";
import { ApiErrorFeedback } from "../../components/ui/api-error-feedback.jsx";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { Input } from "../../components/ui/input.jsx";
import { Label } from "../../components/ui/label.jsx";
import { createIdempotencyKey } from "../../lib/idempotency-key.js";
import {
  businessZone,
  formatBusinessTime,
  showtimesPath,
  titleClass,
  useShowtimeQuery,
} from "../showtimes/data.js";
import { LoadingOrError, ShowLink, ShowtimeStatus } from "../showtimes/shared.jsx";
import { AdmissionResultPanel } from "./admission-result-panel.jsx";
import {
  ADMISSION_PHASES,
  admissionReducer,
  createInitialAdmissionState,
  validateQrInputBeforeSubmit,
} from "./admission-state.js";
import { useAudienceQuery, useCheckInMutation } from "./api.js";
import { AudienceTable } from "./audience-table.jsx";

const DEFAULT_PAGE_SIZE = 20;

const dateFormat = new Intl.DateTimeFormat("vi-VN", {
  timeZone: businessZone,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

const timeFormat = new Intl.DateTimeFormat("vi-VN", {
  timeZone: businessZone,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * Format a compact `Asia/Ho_Chi_Minh` time window without duplicating the date when same-day.
 * @param {string | null | undefined} startIso
 * @param {string | null | undefined} endIso
 * @returns {string}
 */
function formatBusinessTimeRange(startIso, endIso) {
  if (!startIso) return "—";
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return "—";
  if (!endIso) return formatBusinessTime(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(end.getTime())) return formatBusinessTime(startIso);

  const startDate = dateFormat.format(start);
  const endDate = dateFormat.format(end);
  if (startDate === endDate) {
    return `${startDate} · ${timeFormat.format(start)} – ${timeFormat.format(end)}`;
  }
  return `${formatBusinessTime(startIso)} – ${formatBusinessTime(endIso)}`;
}

/**
 * Staff/Manager QR Ticket Check-in & Scoped Audience List page (`SCR-OPS-04`).
 */
export function CheckInPage() {
  const { showtimeId } = useParams();
  const qrInputRef = useRef(/** @type {HTMLInputElement | null} */ (null));
  const didInitialFocusRef = useRef(false);
  const activeAttemptIdRef = useRef(0);
  const isMountedRef = useRef(true);
  const [focusTick, setFocusTick] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [retryUntilMs, setRetryUntilMs] = useState(
    /** @type {number | null} */ (null),
  );
  const [filters, setFilters] = useState({
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
    status: "",
    q: "",
  });

  const [admissionState, dispatch] = useReducer(
    admissionReducer,
    undefined,
    createInitialAdmissionState,
  );

  const showtimeQuery = useShowtimeQuery(
    showtimeId ? `/operations/showtimes/${showtimeId}` : "",
    Boolean(showtimeId),
  );
  const audienceQuery = useAudienceQuery(showtimeId, filters, {
    enabled: Boolean(showtimeId && showtimeQuery.data),
  });
  const checkInMutation = useCheckInMutation(showtimeId);

  useEffect(() => {
    if (!showtimeQuery.data || didInitialFocusRef.current) return;
    didInitialFocusRef.current = true;
    qrInputRef.current?.focus();
  }, [showtimeQuery.data]);

  useEffect(() => {
    if (focusTick > 0) {
      qrInputRef.current?.focus();
    }
  }, [focusTick]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 15_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (retryUntilMs === null) return undefined;
    const intervalId = setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= retryUntilMs) {
        setRetryUntilMs(null);
      }
    }, 250);
    const delay = Math.max(0, retryUntilMs - Date.now());
    const timeoutId = setTimeout(() => {
      setNowMs(Date.now());
      setRetryUntilMs(null);
    }, delay);
    return () => {
      clearInterval(intervalId);
      clearTimeout(timeoutId);
    };
  }, [retryUntilMs]);

  if (showtimeQuery.isPending) {
    return <LoadingOrError query={showtimeQuery} target={showtimesPath} />;
  }

  if (showtimeQuery.isError || !showtimeQuery.data) {
    const errorStatus = /** @type {{ status?: number } | undefined} */ (
      showtimeQuery.error
    )?.status;
    return (
      <ApiErrorFeedback
        error={showtimeQuery.error}
        title={errorStatus === 404 ? "Không tìm thấy suất chiếu." : undefined}
        onRetry={() => void showtimeQuery.refetch()}
        backTo={{
          to: showtimesPath,
          label: "Về danh sách suất chiếu",
        }}
      />
    );
  }

  const showtime = showtimeQuery.data;
  const isVerifying = admissionState.phase === ADMISSION_PHASES.VERIFYING;
  const hasUnresolvedIntent = Boolean(admissionState.pendingIntent);
  const retryCooldownSeconds =
    retryUntilMs !== null && nowMs < retryUntilMs
      ? Math.max(1, Math.ceil((retryUntilMs - nowMs) / 1000))
      : 0;
  const backToDetail = showtimeId
    ? `${showtimesPath}/${showtimeId}`
    : showtimesPath;
  const scheduledStartMs = Date.parse(showtime.scheduledStart);
  const outsideCheckInWindow =
    showtime.status !== "on_sale" ||
    (Number.isFinite(scheduledStartMs) && scheduledStartMs <= nowMs);

  /**
   * Dispatch `OPS-11` using the provided `Idempotency-Key` (fresh or reconciling).
   * Rejects stale responses from timed-out/superseded attempts via `attemptId`.
   * @param {{ qrPayload: string, idempotencyKey: string, reconciling?: boolean }} intent
   */
  async function submitCheckInIntent({
    qrPayload,
    idempotencyKey,
    reconciling = false,
  }) {
    if (isVerifying) return;
    if (hasUnresolvedIntent && !reconciling) return;
    if (reconciling && retryCooldownSeconds > 0) return;

    const attemptId = activeAttemptIdRef.current + 1;
    activeAttemptIdRef.current = attemptId;
    setRetryUntilMs(null);

    dispatch({
      type: "START_VERIFY",
      qrPayload,
      idempotencyKey,
      reconciling,
      attemptId,
    });
    try {
      const payload = await checkInMutation.mutateAsync({
        qrPayload,
        idempotencyKey,
      });
      if (!isMountedRef.current || attemptId !== activeAttemptIdRef.current) {
        return;
      }
      setRetryUntilMs(null);
      dispatch({ type: "ADMIT_SUCCESS", payload, attemptId });
      setFocusTick((tick) => tick + 1);
    } catch (error) {
      if (!isMountedRef.current || attemptId !== activeAttemptIdRef.current) {
        return;
      }
      const normalized = normalizeApiError(error);
      if (
        reconciling &&
        (normalized.status === 429 ||
          normalized.code === ERROR_CODES.RATE_LIMIT_EXCEEDED) &&
        normalized.retryAfterSeconds !== null
      ) {
        const now = Date.now();
        setNowMs(now);
        setRetryUntilMs(now + normalized.retryAfterSeconds * 1000);
      }
      dispatch({ type: "ADMIT_ERROR", error, attemptId });
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (isVerifying || hasUnresolvedIntent) return;
    const validation = validateQrInputBeforeSubmit(admissionState.qrInput);
    if (!validation.valid) {
      dispatch({ type: "SUBMIT_INCOMPLETE" });
      setFocusTick((tick) => tick + 1);
      return;
    }
    void submitCheckInIntent({
      qrPayload: validation.qrPayload,
      idempotencyKey: createIdempotencyKey(),
      reconciling: false,
    });
  }

  function handleReconcile() {
    if (isVerifying || !admissionState.pendingIntent || retryCooldownSeconds > 0) {
      return;
    }
    void submitCheckInIntent({
      ...admissionState.pendingIntent,
      reconciling: true,
    });
  }

  function handleReset() {
    if (isVerifying || hasUnresolvedIntent) return;
    setRetryUntilMs(null);
    dispatch({ type: "RESET_FOR_NEXT_SCAN" });
    setFocusTick((tick) => tick + 1);
  }

  return (
    <section aria-labelledby="check-in-page-heading" className="space-y-6">
      <Card className="space-y-3">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 id="check-in-page-heading" className={titleClass}>
                Soát vé QR &amp; danh sách khán giả
              </h1>
              <ShowtimeStatus status={showtime.status} />
              <Badge variant="neutral">
                {String(showtime.format ?? "").toUpperCase()}
              </Badge>
            </div>
            <p className="text-sm text-[var(--muted-foreground)]">
              <span className="font-semibold text-[var(--foreground)]">
                {showtime.movie?.title}
              </span>
              {" · "}
              {showtime.cinema?.name} · {showtime.room?.name} ·{" "}
              {formatBusinessTimeRange(
                showtime.scheduledStart,
                showtime.scheduledEnd,
              )}
            </p>
          </div>
          <ShowLink to={backToDetail} icon="previous">
            Quay lại suất chiếu
          </ShowLink>
        </header>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-4 lg:sticky lg:top-6 lg:col-span-5 lg:self-start">
          {outsideCheckInWindow && (
            <Alert variant="warning" title="Ngoài khung giờ soát vé">
              <p>
                Suất chiếu không còn mở soát vé; vẫn có thể tra cứu danh sách
                khán giả.
              </p>
            </Alert>
          )}

          <Card className="space-y-3">
            <form onSubmit={handleSubmit} className="space-y-2" noValidate>
              <Label htmlFor="check-in-qr-input" required>
                Mã QR vé
              </Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="check-in-qr-input"
                  ref={qrInputRef}
                  className="sm:flex-1"
                  value={admissionState.qrInput}
                  onChange={(event) =>
                    dispatch({ type: "SET_INPUT", value: event.target.value })
                  }
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && admissionState.qrInput) {
                      event.preventDefault();
                      dispatch({ type: "SET_INPUT", value: "" });
                    }
                  }}
                  invalid={
                    admissionState.phase === ADMISSION_PHASES.INCOMPLETE_INPUT
                  }
                  disabled={isVerifying || hasUnresolvedIntent}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Quét hoặc nhập mã…"
                />
                <Button
                  type="submit"
                  className="shrink-0"
                  disabled={hasUnresolvedIntent}
                  loading={isVerifying}
                  loadingLabel="Đang kiểm tra…"
                >
                  Xác nhận soát vé
                </Button>
              </div>
            </form>
          </Card>

          <AdmissionResultPanel
            state={admissionState}
            onReconcile={handleReconcile}
            onReset={handleReset}
            retryCooldownSeconds={retryCooldownSeconds}
          />
        </div>

        <div className="lg:col-span-7">
          <AudienceTable
            audienceQuery={audienceQuery}
            filters={filters}
            onStatusChange={(status) =>
              setFilters((prev) => ({ ...prev, status, page: 1 }))
            }
            onSearchChange={(q) =>
              setFilters((prev) => ({ ...prev, q, page: 1 }))
            }
            onPageChange={(page) =>
              setFilters((prev) => ({ ...prev, page }))
            }
            onClearFilters={() =>
              setFilters((prev) => ({ ...prev, status: "", q: "", page: 1 }))
            }
          />
        </div>
      </div>
    </section>
  );
}
