import { Link } from "react-router";
import {
  formatCinemaDate,
  formatCinemaTime,
} from "@cinema-booking-system/shared/formatters";
import { buildMovieDetailPath } from "../../features/discovery/url-state.js";
import { cn } from "../../lib/cn.js";
import { Badge } from "../ui/badge.jsx";
import { Card } from "../ui/card.jsx";
import { PosterImage } from "../ui/poster-image.jsx";

const chipBaseClasses =
  "inline-flex min-h-11 min-w-11 flex-col items-start justify-center rounded-lg border px-3 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";

/**
 * Movie discovery card (`SCR-PUB-01`, `M-06`) showing 2:3 poster, title, genres,
 * and up to 3 upcoming showtime chips (without duration or standalone movie-level format pills).
 * @param {{
 *   movie: {
 *     id: string,
 *     title: string,
 *     posterUrl: string | null,
 *     genres: Array<{ id: string, name: string }>,
 *     upcomingShowtimes: Array<{
 *       id: string,
 *       cinema: { id: string, name: string },
 *       roomName: string,
 *       scheduledStart: string,
 *       format: string,
 *       bookable: boolean,
 *     }>,
 *   },
 *   fromSearch?: string,
 *   isOperationalView?: boolean,
 * }} props
 */
export function MovieDiscoveryCard({
  movie,
  fromSearch = "",
  isOperationalView = false,
}) {
  const detailPath = buildMovieDetailPath(movie.id, { search: fromSearch });
  const detailState = { fromSearch };
  const previewShowtimes = (movie.upcomingShowtimes ?? []).slice(0, 3);

  return (
    <Card className="flex h-full flex-col overflow-hidden p-4">
      <div className="flex flex-1 flex-col gap-4 sm:flex-row md:flex-col">
        <Link
          to={detailPath}
          state={detailState}
          className="block w-full shrink-0 sm:w-32 md:w-full rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          <PosterImage posterUrl={movie.posterUrl} title={movie.title} />
        </Link>

        <div className="flex flex-1 flex-col gap-3">
          <div className="space-y-2.5">
            <h2 className="text-lg font-semibold leading-snug text-[var(--foreground)]">
              <Link
                to={detailPath}
                state={detailState}
                className="rounded hover:text-[var(--primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
              >
                {movie.title}
              </Link>
            </h2>

            {movie.genres && movie.genres.length > 0 && (
              <ul className="flex flex-wrap gap-1.5" aria-label="Thể loại phim">
                {movie.genres.map((genre) => (
                  <li key={genre.id}>
                    <Badge variant="neutral">{genre.name}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="mt-auto space-y-2 border-t border-[var(--border-subtle)] pt-3">
            {previewShowtimes.length > 0 && (
              <span className="sr-only">Suất chiếu sắp tới</span>
            )}

            {previewShowtimes.length === 0 ? (
              <p className="text-sm text-[var(--muted-foreground)]">
                Chưa có suất chiếu sắp tới
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {previewShowtimes.map((showtime) => {
                  const dateText = formatCinemaDate(showtime.scheduledStart);
                  const timeText = formatCinemaTime(showtime.scheduledStart);
                  const formatText = String(showtime.format).toUpperCase();
                  const primaryLabel = `${dateText} ${timeText} · ${formatText}`;
                  const ariaLabel = `${primaryLabel} — ${showtime.cinema.name} (${showtime.roomName})`;

                  if (!isOperationalView && showtime.bookable) {
                    return (
                      <Link
                        key={showtime.id}
                        to={`/showtimes/${showtime.id}/seats`}
                        aria-label={ariaLabel}
                        className={cn(
                          chipBaseClasses,
                          "border-[var(--border-strong)] bg-[var(--muted)] text-[var(--foreground)] hover:border-[var(--primary)] hover:bg-[var(--primary)] hover:text-[var(--primary-foreground)]",
                        )}
                      >
                        <span className="text-sm font-semibold tabular-nums">
                          {primaryLabel}
                        </span>
                        <span className="text-[11px] opacity-80">
                          {showtime.cinema.name}
                        </span>
                      </Link>
                    );
                  }

                  return (
                    <span
                      key={showtime.id}
                      aria-label={ariaLabel}
                      className={cn(
                        chipBaseClasses,
                        "border-[var(--border-subtle)] bg-[var(--muted)]/60 text-[var(--muted-foreground)]",
                      )}
                    >
                      <span className="text-sm font-semibold tabular-nums">
                        {primaryLabel}
                      </span>
                      <span className="text-[11px]">
                        {showtime.cinema.name}
                      </span>
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-1">
            <Link
              to={detailPath}
              state={detailState}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              Xem chi tiết
            </Link>
          </div>
        </div>
      </div>
    </Card>
  );
}
