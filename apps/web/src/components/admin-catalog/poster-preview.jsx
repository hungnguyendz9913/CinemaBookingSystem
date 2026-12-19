import { Film } from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/cn.js";

/**
 * Fixed 2:3 movie poster preview with lazy loading and accessible fallback (`PERF-04`, `UI-04`).
 * @param {{
 *   posterUrl?: string | null,
 *   title?: string,
 *   className?: string,
 *   compact?: boolean,
 * }} props
 */
export function PosterPreview({
  posterUrl,
  title = "",
  className,
  compact = false,
}) {
  const [failedUrl, setFailedUrl] = useState(/** @type {string | null} */ (null));
  const normalizedUrl = typeof posterUrl === "string" ? posterUrl.trim() : "";
  const hasFailed = Boolean(normalizedUrl && failedUrl === normalizedUrl);
  const showImage = Boolean(normalizedUrl) && !hasFailed;

  return (
    <div
      className={cn(
        "relative flex aspect-[2/3] w-full items-center justify-center overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--muted)] text-center text-[var(--muted-foreground)]",
        className,
      )}
    >
      {showImage ? (
        <img
          src={normalizedUrl}
          alt={`Poster phim ${title || "chưa đặt tên"}`}
          loading="lazy"
          onError={() => setFailedUrl(normalizedUrl)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-1.5 px-2">
          <Film
            aria-hidden="true"
            className={compact ? "h-5 w-5" : "h-8 w-8"}
          />
          {!compact && (
            <span className="text-xs font-medium">
              {hasFailed ? "Không tải được poster" : "Chưa có poster"}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
