import { useEffect, useReducer, useRef, useState } from "react";
import { useParams } from "react-router";
import { QrCode } from "lucide-react";
import { ApiErrorFeedback } from "../../components/ui/api-error-feedback.jsx";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { Input } from "../../components/ui/input.jsx";
import { Label } from "../../components/ui/label.jsx";
import { createIdempotencyKey } from "../../lib/idempotency-key.js";
import {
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

/**
 * Staff/Manager QR Ticket Check-in & Scoped Audience List page (`SCR-OPS-04`).
 */
export function CheckInPage() {
  const { showtimeId } = useParams();
  const qrInputRef = useRef(/** @type {HTMLInputElement | null} */ (null));
  const [focusTick, setFocusTick] = useState(0);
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
    if (focusTick > 0) {
      qrInputRef.current?.focus();
    }
  }, [focusTick]);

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
  const backToList = showtimesPath;
  const backToDetail = showtimeId ? `${backToList}/${showtimeId}` : backToList;

  /**
   * Dispatch `OPS-11` using the provided `Idempotency-Key` (fresh or reconciling).
   * @param {{ qrPayload: string, idempotencyKey: string, reconciling?: boolean }} intent
   */
  async function submitCheckInIntent({
    qrPayload,
    idempotencyKey,
    reconciling = false,
  }) {
    dispatch({
      type: "START_VERIFY",
      qrPayload,
      idempotencyKey,
      reconciling,
    });
    try {
      const payload = await checkInMutation.mutateAsync({
        qrPayload,
        idempotencyKey,
      });
      dispatch({ type: "ADMIT_SUCCESS", payload });
      setFocusTick((tick) => tick + 1);
    } catch (error) {
      dispatch({ type: "ADMIT_ERROR", error });
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (isVerifying) return;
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
    if (isVerifying || !admissionState.pendingIntent) return;
    void submitCheckInIntent({
      ...admissionState.pendingIntent,
      reconciling: true,
    });
  }

  function handleReset() {
    dispatch({ type: "RESET_FOR_NEXT_SCAN" });
    setFocusTick((tick) => tick + 1);
  }

  return (
    <section aria-labelledby="check-in-page-heading" className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <ShowLink to={backToDetail} icon="previous">
          Chi tiết suất chiếu
        </ShowLink>
        <ShowLink to={backToList}>Danh sách suất chiếu</ShowLink>
      </div>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="info">SCR-OPS-04</Badge>
          <ShowtimeStatus status={showtime.status} />
          <Badge variant="neutral">
            {String(showtime.format ?? "").toUpperCase()}
          </Badge>
        </div>

        <div className="space-y-1">
          <h1 id="check-in-page-heading" className={titleClass}>
            Soát vé QR &amp; danh sách khán giả
          </h1>
          <p className="text-base font-semibold text-[var(--foreground)]">
            {showtime.movie?.title}
          </p>
          <p className="text-sm text-[var(--muted-foreground)]">
            {showtime.cinema?.name} · {showtime.room?.name} ·{" "}
            {formatBusinessTime(showtime.scheduledStart)} –{" "}
            {formatBusinessTime(showtime.scheduledEnd)}
          </p>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-5">
          <Card className="space-y-4">
            <div className="flex items-center gap-2">
              <QrCode
                className="h-5 w-5 text-[var(--primary)]"
                aria-hidden="true"
              />
              <h2 className="text-lg font-bold text-[var(--foreground)]">
                Quét hoặc nhập mã QR vé
              </h2>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <Label htmlFor="check-in-qr-input" required>
                  Mã QR vé
                </Label>
                <Input
                  id="check-in-qr-input"
                  ref={qrInputRef}
                  value={admissionState.qrInput}
                  onChange={(event) =>
                    dispatch({ type: "SET_INPUT", value: event.target.value })
                  }
                  invalid={
                    admissionState.phase === ADMISSION_PHASES.INCOMPLETE_INPUT
                  }
                  disabled={isVerifying}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Quét hoặc dán chuỗi mã QR vé…"
                />
                <p className="text-xs text-[var(--muted-foreground)]">
                  Hệ thống chỉ chấp nhận vé thuộc cụm rạp được phân công và đúng suất chiếu này.
                </p>
              </div>

              <Button
                type="submit"
                className="w-full"
                loading={isVerifying}
                loadingLabel="Đang kiểm tra…"
              >
                Xác nhận soát vé
              </Button>
            </form>
          </Card>

          <AdmissionResultPanel
            state={admissionState}
            onReconcile={handleReconcile}
            onReset={handleReset}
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
