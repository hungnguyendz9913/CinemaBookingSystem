import QRCode from "qrcode";
import { ShieldOff } from "lucide-react";
import { useMemo } from "react";
import { cn } from "../../lib/cn.js";

const QUIET_ZONE_MODULES = 4;

/**
 * Build a pure SVG path data string from qrcode matrix modules without dangerouslySetInnerHTML.
 * @param {string} qrPayload
 * @returns {{ viewBoxSize: number, pathData: string } | null}
 */
function buildQrSvgGeometry(qrPayload) {
  if (typeof qrPayload !== "string" || qrPayload.trim().length === 0) {
    return null;
  }
  try {
    const matrix = QRCode.create(qrPayload, { errorCorrectionLevel: "M" });
    const size = matrix.modules.size;
    const data = matrix.modules.data;
    /** @type {string[]} */
    const segments = [];
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        if (data[row * size + col]) {
          const x = col + QUIET_ZONE_MODULES;
          const y = row + QUIET_ZONE_MODULES;
          segments.push(`M${x} ${y}h1v1h-1z`);
        }
      }
    }
    return {
      viewBoxSize: size + QUIET_ZONE_MODULES * 2,
      pathData: segments.join(""),
    };
  } catch {
    return null;
  }
}

/**
 * Accessible, CSP-safe SVG QR code component with 4-module white quiet zone and monospace fallback.
 * Suppresses all QR graphics when `invalidated` is true (BOOKING-08, BOOKING-13).
 * @param {{
 *   qrPayload?: string | null,
 *   ticketId: string,
 *   seatLabels?: string[],
 *   invalidated?: boolean,
 *   invalidatedReason?: string,
 *   size?: number,
 *   className?: string,
 * }} props
 */
export function TicketQrCode({
  qrPayload,
  ticketId,
  seatLabels = [],
  invalidated = false,
  invalidatedReason = "Mã QR không còn hiệu lực sử dụng.",
  size = 192,
  className,
}) {
  const geometry = useMemo(
    () => (invalidated ? null : buildQrSvgGeometry(qrPayload ?? "")),
    [invalidated, qrPayload],
  );
  const seatText = seatLabels.length > 0 ? seatLabels.join(", ") : ticketId;

  if (invalidated || !geometry) {
    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border)] bg-[var(--muted)] px-4 py-6 text-center",
          className,
        )}
      >
        <ShieldOff
          aria-hidden="true"
          className="h-8 w-8 text-[var(--muted-foreground)]"
        />
        <p className="text-sm font-medium text-[var(--muted-foreground)]">
          {invalidatedReason}
        </p>
        <p className="break-all font-mono text-xs text-[var(--muted-foreground)]">
          Mã vé: {ticketId}
        </p>
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col items-center gap-2", className)}>
      <div className="inline-flex items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-white p-3 shadow-2xs">
        <svg
          role="img"
          aria-label={`Mã QR vé ghế ${seatText}`}
          width={size}
          height={size}
          viewBox={`0 0 ${geometry.viewBoxSize} ${geometry.viewBoxSize}`}
          shapeRendering="crispEdges"
          className="h-auto max-w-full"
        >
          <rect
            width={geometry.viewBoxSize}
            height={geometry.viewBoxSize}
            fill="#FFFFFF"
          />
          <path d={geometry.pathData} fill="#0F172A" />
        </svg>
      </div>
      <p className="max-w-full break-all text-center font-mono text-xs text-[var(--muted-foreground)]">
        <span className="sr-only">Mã vé: </span>
        {ticketId}
      </p>
    </div>
  );
}
