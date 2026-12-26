import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  QrCode,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { sanitizeRequestId } from "../../lib/api-error.js";
import { formatTicketSeatPresentation } from "../tickets/ticket-formatters.js";
import { formatBusinessTime } from "../showtimes/data.js";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { ADMISSION_PHASES } from "./admission-state.js";

const PHASE_ICON_MAP = {
  [ADMISSION_PHASES.READY]: QrCode,
  [ADMISSION_PHASES.INCOMPLETE_INPUT]: AlertTriangle,
  [ADMISSION_PHASES.VERIFYING]: Clock3,
  [ADMISSION_PHASES.ADMITTED]: CheckCircle2,
  [ADMISSION_PHASES.INVALID_QR]: XCircle,
  [ADMISSION_PHASES.WRONG_SHOWTIME]: AlertTriangle,
  [ADMISSION_PHASES.DUPLICATE]: AlertTriangle,
  [ADMISSION_PHASES.CANCELLED]: XCircle,
  [ADMISSION_PHASES.CONCURRENT_CANCELLED]: ShieldAlert,
  [ADMISSION_PHASES.CUTOFF]: Clock3,
  [ADMISSION_PHASES.UNKNOWN_OUTCOME]: AlertTriangle,
  [ADMISSION_PHASES.RATE_LIMITED]: Clock3,
  [ADMISSION_PHASES.ERROR]: XCircle,
};

const SURFACE_CLASS_BY_VARIANT = {
  neutral: "border-[var(--border-subtle)] bg-[var(--muted)]/50",
  info: "border-[var(--info-border)] bg-[var(--info-bg)]/40",
  success: "border-[var(--success-border)] bg-[var(--success-bg)]/45",
  warning: "border-[var(--warning-border)] bg-[var(--warning-bg)]/45",
  error: "border-[var(--error-border)] bg-[var(--error-bg)]/45",
};

function formatOptionalTimestamp(value) {
  if (!value || typeof value !== "string") return null;
  const formatted = formatBusinessTime(value);
  return formatted === "—" ? value : formatted;
}

/**
 * Accessible, non-color-only check-in result panel covering `ADMISSION-01`–`ADMISSION-11`.
 * Keeps `ADMISSION-01` compact when idle and never renders undo/cancellation controls.
 * @param {{
 *   state: import("./admission-state.js").AdmissionState,
 *   onReconcile: () => void,
 *   onReset: () => void,
 *   retryCooldownSeconds?: number,
 * }} props
 */
export function AdmissionResultPanel({
  state,
  onReconcile,
  onReset,
  retryCooldownSeconds = 0,
}) {
  if (state.phase === ADMISSION_PHASES.READY && !state.feedback) {
    return (
      <section aria-label="Kết quả soát vé" aria-live="polite">
        <Card className="flex items-center gap-3 border border-[var(--border-subtle)] bg-[var(--muted)]/40 px-4 py-3">
          <QrCode
            className="h-4 w-4 shrink-0 text-[var(--muted-foreground)]"
            aria-hidden="true"
          />
          <Badge variant="neutral">Sẵn sàng</Badge>
          <p className="text-sm text-[var(--muted-foreground)]">
            Chờ quét mã QR vé.
          </p>
        </Card>
      </section>
    );
  }

  const feedback = state.feedback ?? {
    code: null,
    variant: /** @type {const} */ ("neutral"),
    badgeLabel: "Sẵn sàng",
    title: "Chờ quét mã QR vé",
    description: "",
    requestId: null,
  };

  const Icon = PHASE_ICON_MAP[state.phase] ?? QrCode;
  const surfaceClass =
    SURFACE_CLASS_BY_VARIANT[feedback.variant] ?? SURFACE_CLASS_BY_VARIANT.neutral;
  const isVerifying = state.phase === ADMISSION_PHASES.VERIFYING;
  const hasUnresolvedIntent = Boolean(state.pendingIntent);
  const showReconcileAction =
    hasUnresolvedIntent &&
    !isVerifying &&
    (state.phase === ADMISSION_PHASES.UNKNOWN_OUTCOME ||
      state.phase === ADMISSION_PHASES.RATE_LIMITED);
  const showNextScanAction =
    state.phase !== ADMISSION_PHASES.READY &&
    !isVerifying &&
    !hasUnresolvedIntent;
  const safeRequestId = sanitizeRequestId(feedback.requestId);
  const priorCheckedInAt = formatOptionalTimestamp(feedback.priorCheckInAt);
  const admittedSeat =
    state.phase === ADMISSION_PHASES.ADMITTED && state.result
      ? formatTicketSeatPresentation(state.result)
      : null;

  return (
    <section aria-label="Kết quả soát vé" aria-live="polite">
      <Card className={`space-y-4 border ${surfaceClass}`}>
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--card)] text-[var(--foreground)] shadow-xs">
            <Icon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <Badge variant={feedback.variant}>{feedback.badgeLabel}</Badge>
            <h2 className="text-lg font-bold text-[var(--foreground)]">
              {feedback.title}
            </h2>
          </div>
        </div>

        {feedback.description && (
          <p className="text-sm leading-relaxed text-[var(--foreground)]">
            {feedback.description}
          </p>
        )}

        {admittedSeat && state.result && (
          <dl className="grid grid-cols-1 gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--card)] p-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                Ghế được vào rạp
              </dt>
              <dd className="font-semibold text-[var(--foreground)]">
                {admittedSeat.seatLabelText || "—"}
              </dd>
              <dd className="text-xs text-[var(--muted-foreground)]">
                {admittedSeat.seatTypeNote}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                Thời gian &amp; nhân sự xác nhận
              </dt>
              <dd className="font-semibold text-[var(--foreground)]">
                {formatOptionalTimestamp(state.result.checkedInAt) ?? "—"}
              </dd>
              <dd className="text-xs text-[var(--muted-foreground)]">
                {state.result.checkedInBy?.fullName ?? "Nhân viên rạp"}
              </dd>
            </div>
          </dl>
        )}

        {state.phase === ADMISSION_PHASES.DUPLICATE &&
          (feedback.priorSeatLabels ||
            feedback.priorCheckedInBy ||
            priorCheckedInAt) && (
            <dl className="grid grid-cols-1 gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--card)] p-3 text-sm sm:grid-cols-2">
              {feedback.priorSeatLabels && (
                <div>
                  <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                    Ghế trên vé
                  </dt>
                  <dd className="font-semibold text-[var(--foreground)]">
                    {feedback.priorSeatLabels}
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                  Lần soát trước
                </dt>
                <dd className="font-semibold text-[var(--foreground)]">
                  {priorCheckedInAt ?? "Đã ghi nhận trước đó"}
                </dd>
                {feedback.priorCheckedInBy && (
                  <dd className="text-xs text-[var(--muted-foreground)]">
                    Bởi: {feedback.priorCheckedInBy}
                  </dd>
                )}
              </div>
            </dl>
          )}

        {safeRequestId && (
          <p className="text-xs text-[var(--muted-foreground)]">
            Mã tham chiếu: <span className="font-mono">{safeRequestId}</span>
          </p>
        )}

        {(showReconcileAction || showNextScanAction) && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {showReconcileAction && (
              <Button
                type="button"
                variant="primary"
                onClick={onReconcile}
                disabled={isVerifying || retryCooldownSeconds > 0}
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                {retryCooldownSeconds > 0
                  ? `Kiểm tra lại trạng thái (${retryCooldownSeconds}s)`
                  : "Kiểm tra lại trạng thái"}
              </Button>
            )}
            {showNextScanAction && (
              <Button type="button" variant="outline" onClick={onReset}>
                Quét vé tiếp theo
              </Button>
            )}
          </div>
        )}
      </Card>
    </section>
  );
}
