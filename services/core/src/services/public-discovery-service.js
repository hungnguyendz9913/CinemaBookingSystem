import {
  DISCOVERY_SORT_OPTIONS,
  ERROR_CODES,
} from "@cinema-booking-system/shared/contracts";
import { formatCinemaTime } from "@cinema-booking-system/shared/formatters";
import { AppError } from "../errors/app-error.js";
import { buildCatalogSearchParams } from "./catalog-search.js";
import { toGenreDto } from "./genre-service.js";

/**
 * Map a cinema cluster row to the allowlisted `CinemaOption` DTO (`SEC-08`).
 * @param {{ id: string, name: string }} row
 */
export function toCinemaOptionDto(row) {
  return {
    id: row.id,
    name: row.name,
  };
}

/**
 * Map a public showtime row to the allowlisted `ShowtimeCard` DTO (`doc/api-design.md §4.1`, `SEC-08`).
 * @param {{
 *   id: string,
 *   movie_id: string,
 *   movie_title: string,
 *   cinema_id: string,
 *   cinema_name: string,
 *   room_name: string,
 *   scheduled_start: Date | string,
 *   format: string,
 *   bookable: boolean,
 * }} row
 */
export function toShowtimeCardDto(row) {
  const scheduledStart =
    row.scheduled_start instanceof Date
      ? row.scheduled_start.toISOString()
      : new Date(row.scheduled_start).toISOString();

  return {
    id: row.id,
    movieId: row.movie_id,
    movieTitle: row.movie_title,
    cinema: {
      id: row.cinema_id,
      name: row.cinema_name,
    },
    roomName: row.room_name,
    scheduledStart,
    format: row.format,
    bookable: Boolean(row.bookable),
  };
}

/**
 * Map shared base movie card fields (`id`, `title`, `posterUrl`, `genres`).
 * @param {{
 *   id: string,
 *   title: string,
 *   poster_url?: string | null,
 *   genres?: Array<{ id: string, name: string }>,
 * }} row
 */
function toMovieCardFields(row) {
  return {
    id: row.id,
    title: row.title,
    posterUrl: row.poster_url ?? null,
    genres: (row.genres ?? []).map(toGenreDto),
  };
}

/**
 * Map a movie row with genres and up to 3 upcoming showtimes to `DiscoveryMovie` (`SEC-08`).
 * @param {{
 *   id: string,
 *   title: string,
 *   poster_url?: string | null,
 *   genres?: Array<{ id: string, name: string }>,
 *   upcomingShowtimes?: Array<any>,
 * }} row
 */
export function toDiscoveryMovieDto(row) {
  return {
    ...toMovieCardFields(row),
    upcomingShowtimes: (row.upcomingShowtimes ?? [])
      .slice(0, 3)
      .map(toShowtimeCardDto),
  };
}

/**
 * Map a movie row with genres to the allowlisted `MovieDetail` DTO (`PUB-04`, `SEC-08`).
 * @param {{
 *   id: string,
 *   title: string,
 *   poster_url?: string | null,
 *   genres?: Array<{ id: string, name: string }>,
 *   description: string,
 *   duration_minutes: number,
 * }} row
 */
export function toMovieDetailDto(row) {
  return {
    ...toMovieCardFields(row),
    description: row.description,
    durationMinutes: row.duration_minutes,
  };
}

/**
 * Format an unambiguous Vietnamese showtime autocomplete label in `Asia/Ho_Chi_Minh`.
 * @param {{ movie_title: string, cinema_name: string, scheduled_start: Date | string, format: string }} row
 * @returns {string}
 */
function formatShowtimeSuggestionLabel(row) {
  return `${row.movie_title} — ${row.cinema_name} (${formatCinemaTime(row.scheduled_start)} · ${String(row.format).toUpperCase()})`;
}

/**
 * Domain service for public movie & showtime discovery (`PUB-01`–`PUB-05`).
 * @param {{
 *   publicDiscoveryRepository: Pick<
 *     ReturnType<import("../repositories/public-discovery-repository.js").createPublicDiscoveryRepository>,
 *     | "listPublicMovies"
 *     | "listSuggestions"
 *     | "listPublicCinemaClusters"
 *     | "findPublicMovieById"
 *     | "listPublicShowtimes"
 *   >,
 * }} deps
 */
export function createPublicDiscoveryService({ publicDiscoveryRepository }) {
  return {
    /**
     * @param {{
     *   page?: number,
     *   pageSize?: number,
     *   q?: string,
     *   cinemaClusterId?: string,
     *   date?: string,
     *   format?: string,
     *   timeSlot?: string,
     *   sort?: string,
     * }} [query]
     */
    async listPublicMovies({
      page = 1,
      pageSize = 20,
      q,
      cinemaClusterId,
      date,
      format,
      timeSlot,
      sort = DISCOVERY_SORT_OPTIONS.NEXT_SHOWTIME,
    } = {}) {
      const search = buildCatalogSearchParams(q);
      const { items, totalItems } =
        await publicDiscoveryRepository.listPublicMovies({
          page,
          pageSize,
          sort,
          search,
          cinemaClusterId,
          date,
          format,
          timeSlot,
        });

      return {
        items: items.map(toDiscoveryMovieDto),
        page,
        pageSize,
        totalItems,
      };
    },

    /**
     * Fetch prioritized `movie` and upcoming `on_sale` `showtime` suggestions (`PUB-02`, `M-03`).
     * @param {{
     *   q: string,
     *   limit?: number,
     *   cinemaClusterId?: string,
     *   date?: string,
     *   format?: string,
     *   timeSlot?: string,
     * }} query
     */
    async listSuggestions({
      q,
      limit = 8,
      cinemaClusterId,
      date,
      format,
      timeSlot,
    }) {
      const search = buildCatalogSearchParams(q);
      const { movies = [], showtimes = [] } =
        await publicDiscoveryRepository.listSuggestions({
          search,
          limit,
          cinemaClusterId,
          date,
          format,
          timeSlot,
        });

      const movieSuggestions = movies.map((movie) => ({
        kind: "movie",
        id: movie.id,
        movieId: movie.id,
        label: movie.title,
        showtime: null,
      }));

      const showtimeSuggestions = showtimes.map((row) => ({
        kind: "showtime",
        id: row.id,
        movieId: row.movie_id,
        label: formatShowtimeSuggestionLabel(row),
        showtime: toShowtimeCardDto(row),
      }));

      return {
        items: [...movieSuggestions, ...showtimeSuggestions].slice(0, limit),
      };
    },

    /**
     * List active public cinema clusters (`PUB-03`, `SEC-08`).
     * @param {{ page?: number, pageSize?: number, q?: string }} [query]
     */
    async listPublicCinemaClusters({ page = 1, pageSize = 20, q } = {}) {
      const { items, totalItems } =
        await publicDiscoveryRepository.listPublicCinemaClusters({
          page,
          pageSize,
          q,
        });

      return {
        items: items.map(toCinemaOptionDto),
        page,
        pageSize,
        totalItems,
      };
    },

    /**
     * Load public movie details or throw 404 RESOURCE_NOT_FOUND for missing/archived movies (`PUB-04`, `BR-106`).
     * @param {string} movieId
     */
    async getPublicMovieById(movieId) {
      const movie = await publicDiscoveryRepository.findPublicMovieById(movieId);
      if (!movie) {
        throw new AppError({
          statusCode: 404,
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: "Movie not found",
        });
      }

      return toMovieDetailDto(movie);
    },

    /**
     * List publicly visible showtimes with filters and `bookable` availability (`PUB-05`, `BR-56`, `SEC-08`).
     * @param {{
     *   page?: number,
     *   pageSize?: number,
     *   movieId?: string,
     *   cinemaClusterId?: string,
     *   date?: string,
     *   format?: string,
     *   timeSlot?: string,
     * }} [query]
     */
    async listPublicShowtimes({
      page = 1,
      pageSize = 20,
      movieId,
      cinemaClusterId,
      date,
      format,
      timeSlot,
    } = {}) {
      const { items, totalItems } =
        await publicDiscoveryRepository.listPublicShowtimes({
          page,
          pageSize,
          movieId,
          cinemaClusterId,
          date,
          format,
          timeSlot,
        });

      return {
        items: items.map(toShowtimeCardDto),
        page,
        pageSize,
        totalItems,
      };
    },
  };
}
