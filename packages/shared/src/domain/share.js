import { hasControlCharacters } from "../formatters/index.js";

/**
 * Build the concrete public SSR movie sharing path (`/share/movies/:id`, `AD-09`).
 * @param {string} movieId
 * @returns {string}
 */
export function buildMovieSharePath(movieId) {
  return `/share/movies/${encodeURIComponent(String(movieId))}`;
}

/**
 * Build the concrete public SSR showtime sharing path (`/share/showtimes/:id`, `AD-09`).
 * @param {string} showtimeId
 * @returns {string}
 */
export function buildShowtimeSharePath(showtimeId) {
  return `/share/showtimes/${encodeURIComponent(String(showtimeId))}`;
}

/**
 * Build the React CSR movie detail path (`/movies/:movieId`, `SCR-PUB-02`).
 * @param {string} movieId
 * @returns {string}
 */
export function buildMovieDetailPath(movieId) {
  return `/movies/${encodeURIComponent(String(movieId))}`;
}

/**
 * Build the React CSR seat-selection path (`/showtimes/:showtimeId/seats`, `SCR-BKG-01`).
 * @param {string} showtimeId
 * @returns {string}
 */
export function buildShowtimeSeatsPath(showtimeId) {
  return `/showtimes/${encodeURIComponent(String(showtimeId))}/seats`;
}

/**
 * Sanitize an optional external image/poster URL for SSR HTML and Open Graph tags (`SEC-04`).
 * Accepts only `https:` URLs without control characters; returns `null` otherwise.
 * @param {unknown} value
 * @returns {string | null}
 */
export function sanitizePublicHttpsUrl(value) {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed || hasControlCharacters(trimmed)) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}
