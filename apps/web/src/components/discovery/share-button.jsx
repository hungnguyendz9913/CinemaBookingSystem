import { Share2 } from "lucide-react";
import { cn } from "../../lib/cn.js";

/**
 * Accessible button that copies a public SSR share URL (`/share/movies/:id` or `/share/showtimes/:id`)
 * to the clipboard with graceful fallback reporting (`ARC-01`, `AD-09`, `SCR-PUB-02`).
 * @param {{
 *   sharePath: string,
 *   label?: string,
 *   ariaLabel?: string,
 *   compact?: boolean,
 *   className?: string,
 *   onCopied: (url: string) => void,
 *   onFallback: (url: string) => void,
 * }} props
 */
export function ShareButton({
  sharePath,
  label = "Chia sẻ",
  ariaLabel,
  compact = false,
  className,
  onCopied,
  onFallback,
}) {
  async function handleClick() {
    const shareUrl = new URL(sharePath, window.location.origin).href;
    const writeText = navigator.clipboard?.writeText;
    if (typeof writeText !== "function") {
      onFallback(shareUrl);
      return;
    }

    try {
      await writeText.call(navigator.clipboard, shareUrl);
      onCopied(shareUrl);
    } catch {
      onFallback(shareUrl);
    }
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={ariaLabel ?? label}
      title={ariaLabel ?? label}
      className={cn(
        "inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--card)] text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
        compact ? "px-2.5 py-2" : "px-3.5 py-2",
        className,
      )}
    >
      <Share2 aria-hidden="true" className="h-4 w-4 shrink-0" />
      {!compact && <span>{label}</span>}
    </button>
  );
}
