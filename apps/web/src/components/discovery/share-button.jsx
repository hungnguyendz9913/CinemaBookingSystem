import { Check, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/cn.js";

const COPIED_FEEDBACK_MS = 2000;

/**
 * Accessible button that copies a public SSR share URL (`/share/movies/:id` or `/share/showtimes/:id`)
 * to the clipboard with immediate inline feedback and graceful fallback reporting (`ARC-01`, `AD-09`, `SCR-PUB-02`).
 * @param {{
 *   sharePath: string,
 *   label?: string,
 *   ariaLabel?: string,
 *   compact?: boolean,
 *   variant?: "standalone" | "segmented",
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
  variant = "standalone",
  className,
  onCopied,
  onFallback,
}) {
  const [copied, setCopied] = useState(false);
  const resetTimerRef = useRef(
    /** @type {ReturnType<typeof setTimeout> | null} */ (null),
  );

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  async function handleClick() {
    const shareUrl = new URL(sharePath, window.location.origin).href;
    const writeText = navigator.clipboard?.writeText;
    if (typeof writeText !== "function") {
      setCopied(false);
      onFallback(shareUrl);
      return;
    }

    try {
      await writeText.call(navigator.clipboard, shareUrl);
      setCopied(true);
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
      }
      resetTimerRef.current = setTimeout(() => {
        setCopied(false);
        resetTimerRef.current = null;
      }, COPIED_FEEDBACK_MS);
      onCopied(shareUrl);
    } catch {
      setCopied(false);
      onFallback(shareUrl);
    }
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={ariaLabel ?? label}
      title={ariaLabel ?? label}
      data-copied={copied ? "true" : undefined}
      className={cn(
        "inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
        variant === "segmented"
          ? "rounded-l-none rounded-r-[7px] border-0 border-l border-[var(--border-subtle)] bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--primary)]"
          : "rounded-lg border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] hover:bg-[var(--muted)]",
        copied && "text-[var(--success-fg)]",
        compact ? "px-2.5 py-2" : "px-3.5 py-2",
        className,
      )}
    >
      {copied ? (
        <Check
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-[var(--success-fg)]"
        />
      ) : (
        <Share2 aria-hidden="true" className="h-4 w-4 shrink-0" />
      )}
      {!compact && <span>{copied ? "Đã sao chép" : label}</span>}
    </button>
  );
}
