import { CheckCircle2, X } from "lucide-react";
import { cn } from "../../lib/cn.js";

/**
 * Accessible status toast/banner (`COMMON-08`, `aria-live="polite"`).
 * @param {{
 *   message: string | null | undefined,
 *   onDismiss?: () => void,
 *   className?: string,
 * }} props
 */
export function Toast({ message, onDismiss, className }) {
  if (!message) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex items-center justify-between gap-3 rounded-xl border border-green-300 bg-[var(--success-bg)] px-4 py-3 text-sm font-medium text-[var(--success-fg)]",
        className,
      )}
    >
      <div className="flex items-center gap-2.5">
        <CheckCircle2 aria-hidden="true" className="h-5 w-5 shrink-0" />
        <span>{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Đóng thông báo"
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-green-200/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
