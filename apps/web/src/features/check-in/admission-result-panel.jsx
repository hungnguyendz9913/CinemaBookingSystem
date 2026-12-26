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
 * Never renders undo/check-in-reversal controls or raw QR payload tokens.
 * @param {{
 *   state: import("./admission-state.js").AdmissionState,
 *   onReconcile: () => void,
 *   onReset: () => void,
 * }} props
 */
export function AdmissionResultPanel({ state, onReconcile, onReset }) {
  const feedback = state.feedback ?? {
    code: null,
    variant: /** @type {const} */ ("neutral"),
    badgeLabel: "Sẵn sàng",
    title: "Sẵn sàng soát vé cho suất chiếu",
    description:
      "Quét mã QR hoặc nhập mã vé ở biểu mẫu bên trên rồi nhấn Xác nhận soát vé.",
    requestId: null,
  };

  const Icon = PHASE_ICON_MAP[state.phase] ?? QrCode;
  const surfaceClass =
    SURFACE_CLASS_BY_VARIANT[feedback.variant] ?? SURFACE_CLASS_BY_VARIANT.neutral;
  const isVerifying = state.phase === ADMISSION_PHASES.VERIFYING;
  const showNextScanAction =
    state.phase !== ADMISSION_PHASES.READY && !isVerifying;
  const safeRequestId = sanitizeRequestId(feedback.requestId);
  const priorCheckedInAt = formatOptionalTimestamp(feedback.priorCheckInAt);
  const admittedSeat =
    state.phase === ADMISSION_PHASES.ADMITTED && state.result
      ? formatTicketSeatPresentation(state.result)
      : null;

  return (
    <section aria-label="Kết quả soát vé" aria-live="polite">
      <Card className={`space-y-4 border ${surfaceClass}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--card)] text-[var(--foreground)] shadow-xs">
              <Icon className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={feedback.variant}>{feedback.badgeLabel}</Badge>
              </div>
              <h2 className="text-lg font-bold text-[var(--foreground)]">
                {feedback.title}
              </h2>
            </div>
          </div>
        </div>

        <p className="text-sm leading-relaxed text-[var(--foreground)]">
          {feedback.description}
        </p>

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

        {(state.phase === ADMISSION_PHASES.UNKNOWN_OUTCOME ||
          showNextScanAction) && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {state.phase === ADMISSION_PHASES.UNKNOWN_OUTCOME &&
              state.pendingIntent && (
                <Button
                  type="button"
                  variant="primary"
                  onClick={onReconcile}
                  disabled={isVerifying}
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Kiểm tra lại trạng thái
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
