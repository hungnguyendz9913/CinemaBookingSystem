import { formatCinemaTime } from "@cinema-booking-system/shared/formatters";

/**
 * Derive a clean movie title from either a `movie` or `showtime` `PUB-02` suggestion.
 * @param {{
 *   kind: "movie" | "showtime",
 *   label: string,
 *   showtime?: { movieTitle?: string | null } | null,
 * }} item
 * @returns {string}
 */
function extractMovieTitle(item) {
  if (item.kind === "movie") {
    return item.label;
  }
  if (item.showtime?.movieTitle) {
    return item.showtime.movieTitle;
  }
  const separatorIndex = item.label.indexOf(" — ");
  return separatorIndex > 0 ? item.label.slice(0, separatorIndex) : item.label;
}

/**
 * Format a compact showtime preview sub-label from a `showtime` suggestion.
 * @param {{
 *   kind: "movie" | "showtime",
 *   label: string,
 *   showtime?: {
 *     cinema?: { name?: string | null } | null,
 *     scheduledStart?: string | null,
 *     format?: string | null,
 *   } | null,
 * }} item
 * @returns {string | null}
 */
function extractShowtimeHint(item) {
  if (item.kind !== "showtime") {
    return null;
  }
  if (item.showtime?.scheduledStart && item.showtime?.cinema?.name) {
    const timeText = formatCinemaTime(item.showtime.scheduledStart);
    const formatText = item.showtime.format
      ? ` (${String(item.showtime.format).toUpperCase()})`
      : "";
    return `${item.showtime.cinema.name} · ${timeText}${formatText}`;
  }
  const separatorIndex = item.label.indexOf(" — ");
  return separatorIndex > 0 ? item.label.slice(separatorIndex + 3) : null;
}

/**
 * Group and deduplicate raw `PUB-02` suggestions by `movieId` so every dropdown
 * row targets `SCR-PUB-02` (`/movies/:movieId`) while retaining matching cinema/time context.
 * @param {Array<{
 *   kind: "movie" | "showtime",
 *   id: string,
 *   movieId: string,
 *   label: string,
 *   showtime?: any,
 * }>} items
 * @returns {Array<{ movieId: string, title: string, subLabel: string | null }>}
 */
export function groupMovieSuggestions(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return [];
  }

  /** @type {Map<string, { movieId: string, title: string, hints: string[] }>} */
  const grouped = new Map();

  for (const item of items) {
    if (!item?.movieId) {
      continue;
    }

    const existing = grouped.get(item.movieId);
    const hint = extractShowtimeHint(item);

    if (!existing) {
      grouped.set(item.movieId, {
        movieId: item.movieId,
        title: extractMovieTitle(item),
        hints: hint ? [hint] : [],
      });
      continue;
    }

    if (item.kind === "movie") {
      existing.title = item.label;
    }

    if (hint && existing.hints.length < 2 && !existing.hints.includes(hint)) {
      existing.hints.push(hint);
    }
  }

  return Array.from(grouped.values(), (entry) => ({
    movieId: entry.movieId,
    title: entry.title,
    subLabel: entry.hints.length > 0 ? entry.hints.join(", ") : null,
  }));
}
