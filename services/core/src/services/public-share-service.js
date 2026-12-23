import {
  buildMovieDetailPath,
  buildMovieSharePath,
  buildShowtimeSeatsPath,
  buildShowtimeSharePath,
  sanitizePublicHttpsUrl,
} from "@cinema-booking-system/shared/domain";
import {
  formatCinemaDate,
  formatCinemaTime,
} from "@cinema-booking-system/shared/formatters";
import {
  publicMovieShareDtoSchema,
  publicShowtimeShareDtoSchema,
} from "@cinema-booking-system/shared/schemas";
import { toGenreDto } from "./genre-service.js";

const SITE_NAME = "Cinema Booking";
const OG_LOCALE = "vi_VN";
const OG_DESCRIPTION_MAX_CHARS = 200;

/**
 * Collapse whitespace/newlines and trim text to a clean word boundary for meta/OG descriptions.
 * @param {string} text
 * @param {number} [maxChars]
 * @returns {string}
 */
function buildMetaDescription(text, maxChars = OG_DESCRIPTION_MAX_CHARS) {
  const collapsed = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();

  if (collapsed.length <= maxChars) {
    return collapsed;
  }

  const limit = Math.max(1, maxChars - 3);
  const sliced = collapsed.slice(0, limit);
  const lastSpace = sliced.lastIndexOf(" ");
  const boundary =
    lastSpace > Math.floor(limit * 0.6) ? sliced.slice(0, lastSpace) : sliced;

  return `${boundary.replace(/[.,;:!?\s]+$/u, "")}...`;
}

/**
 * Build an absolute canonical URL from a validated origin and relative path.
 * @param {string} appOrigin
 * @param {string} path
 * @returns {string}
 */
function buildCanonicalUrl(appOrigin, path) {
  return new URL(path, appOrigin).href;
}

/**
 * Shared Open Graph metadata builder for public SSR sharing pages (`AD-09`).
 * @param {{
 *   type: "video.movie" | "website",
 *   title: string,
 *   description: string,
 *   image: string | null,
 *   url: string,
 * }} input
 */
function buildOpenGraphMetadata({ type, title, description, image, url }) {
  return {
    type,
    title,
    description,
    image,
    url,
    locale: OG_LOCALE,
    siteName: SITE_NAME,
    twitterCard: image ? "summary_large_image" : "summary",
  };
}

/**
 * Domain service preparing allowlisted public view models and Open Graph metadata
 * for `/share/movies/:id` and `/share/showtimes/:id` (`ARC-01`, `AD-09`, `SEC-04`, `SEC-08`).
 * @param {{
 *   publicDiscoveryRepository: Pick<
 *     ReturnType<import("../repositories/public-discovery-repository.js").createPublicDiscoveryRepository>,
 *     "findPublicMovieById" | "findPublicShowtimeById"
 *   >,
 *   appOrigin: string,
 * }} deps
 */
export function createPublicShareService({
  publicDiscoveryRepository,
  appOrigin,
}) {
  return {
    /**
     * Load and validate an active public movie for SSR sharing, or return `null` for 404.
     * @param {string} movieId
     */
    async getMovieSharePage(movieId) {
      const row = await publicDiscoveryRepository.findPublicMovieById(movieId);
      if (!row) {
        return null;
      }

      const movie = publicMovieShareDtoSchema.parse({
        id: row.id,
        title: row.title,
        posterUrl: sanitizePublicHttpsUrl(row.poster_url),
        genres: (row.genres ?? []).map(toGenreDto),
        description: row.description,
        durationMinutes: row.duration_minutes,
      });

      const canonicalUrl = buildCanonicalUrl(
        appOrigin,
        buildMovieSharePath(movie.id),
      );
      const movieDetailUrl = buildMovieDetailPath(movie.id);
      const ogTitle = `${movie.title} | ${SITE_NAME}`;
      const ogDescription = buildMetaDescription(movie.description);

      return {
        movie,
        canonicalUrl,
        movieDetailUrl,
        pageTitle: ogTitle,
        metaDescription: ogDescription,
        og: buildOpenGraphMetadata({
          type: "video.movie",
          title: ogTitle,
          description: ogDescription,
          image: movie.posterUrl,
          url: canonicalUrl,
        }),
      };
    },

    /**
     * Load and validate a publicly visible showtime for SSR sharing, or return `null` for 404.
     * @param {string} showtimeId
     */
    async getShowtimeSharePage(showtimeId) {
      const row =
        await publicDiscoveryRepository.findPublicShowtimeById(showtimeId);
      if (!row) {
        return null;
      }

      const scheduledStart =
        row.scheduled_start instanceof Date
          ? row.scheduled_start.toISOString()
          : new Date(row.scheduled_start).toISOString();

      const showtime = publicShowtimeShareDtoSchema.parse({
        id: row.id,
        movieId: row.movie_id,
        movieTitle: row.movie_title,
        posterUrl: sanitizePublicHttpsUrl(row.poster_url),
        cinema: {
          id: row.cinema_id,
          name: row.cinema_name,
        },
        roomName: row.room_name,
        scheduledStart,
        format: row.format,
        bookable: Boolean(row.bookable),
      });

      const dateLabel = formatCinemaDate(showtime.scheduledStart);
      const timeLabel = formatCinemaTime(showtime.scheduledStart);
      const formatLabel = String(showtime.format).toUpperCase();

      const canonicalUrl = buildCanonicalUrl(
        appOrigin,
        buildShowtimeSharePath(showtime.id),
      );
      const movieDetailUrl = buildMovieDetailPath(showtime.movieId);
      const primaryCtaUrl = showtime.bookable
        ? buildShowtimeSeatsPath(showtime.id)
        : null;

      const ogTitle = `${showtime.movieTitle} — ${timeLabel} ${dateLabel} | ${SITE_NAME}`;
      const statusSummary = showtime.bookable
        ? "Đang mở bán vé trực tuyến."
        : "Suất chiếu hiện đã ngừng mở bán.";
      const ogDescription = buildMetaDescription(
        `Suất chiếu ${formatLabel} lúc ${timeLabel} ngày ${dateLabel} tại ${showtime.cinema.name} (${showtime.roomName}). ${statusSummary}`,
      );

      return {
        showtime,
        schedule: {
          dateLabel,
          timeLabel,
          formatLabel,
        },
        canonicalUrl,
        primaryCtaUrl,
        movieDetailUrl,
        pageTitle: ogTitle,
        metaDescription: ogDescription,
        og: buildOpenGraphMetadata({
          type: "website",
          title: ogTitle,
          description: ogDescription,
          image: showtime.posterUrl,
          url: canonicalUrl,
        }),
      };
    },
  };
}
