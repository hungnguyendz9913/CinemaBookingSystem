import { useQuery } from "@tanstack/react-query";
import { ApiError } from "../../lib/public-http.js";
import {
  getMovieSuggestions,
  getPublicCinemaClusters,
  getPublicMovieDetail,
  getPublicMovies,
  getPublicShowtimes,
} from "./api.js";

/**
 * Skip retries on deterministic client errors (`404`, `422`, `429`).
 * @param {number} failureCount
 * @param {Error} err
 * @returns {boolean}
 */
function shouldRetryPublicQuery(failureCount, err) {
  if (
    err instanceof ApiError &&
    (err.status === 404 || err.status === 422 || err.status === 429)
  ) {
    return false;
  }
  return failureCount < 1;
}

export const discoveryKeys = {
  all: ["discovery"],
  movies: (params) => ["discovery", "movies", params],
  suggestions: (params) => ["discovery", "suggestions", params],
  cinemaClusters: (params) => ["discovery", "cinema-clusters", params],
  movieDetail: (movieId) => ["discovery", "movie-detail", movieId],
  showtimes: (params) => ["discovery", "showtimes", params],
};

/**
 * Query paginated public discovery movies (`PUB-01`).
 * @param {{
 *   page?: number,
 *   pageSize?: number,
 *   q?: string,
 *   cinemaClusterId?: string,
 *   date?: string,
 *   format?: string,
 *   timeSlot?: string,
 *   sort?: string,
 * }} [params]
 * @param {{ enabled?: boolean }} [options]
 */
export function usePublicMovies(
  {
    page = 1,
    pageSize = 12,
    q = "",
    cinemaClusterId = "",
    date = "",
    format = "",
    timeSlot = "",
    sort = "nextShowtime",
  } = {},
  options = {},
) {
  const normalized = {
    page,
    pageSize,
    q: q.trim(),
    cinemaClusterId: cinemaClusterId.trim(),
    date: date.trim(),
    format: format.trim(),
    timeSlot: timeSlot.trim(),
    sort: sort.trim() || "nextShowtime",
  };

  return useQuery({
    queryKey: discoveryKeys.movies(normalized),
    queryFn: ({ signal }) => getPublicMovies(normalized, { signal }),
    enabled: options.enabled ?? true,
    retry: shouldRetryPublicQuery,
  });
}

/**
 * Query bounded movie & upcoming showtime autocomplete suggestions (`PUB-02`).
 * Requires at least 2 trimmed characters before firing.
 * @param {{
 *   q?: string,
 *   limit?: number,
 *   cinemaClusterId?: string,
 *   date?: string,
 *   format?: string,
 *   timeSlot?: string,
 * }} [params]
 * @param {{ enabled?: boolean }} [options]
 */
export function useMovieSuggestions(
  {
    q = "",
    limit = 8,
    cinemaClusterId = "",
    date = "",
    format = "",
    timeSlot = "",
  } = {},
  options = {},
) {
  const trimmedQ = q.trim();
  const normalized = {
    q: trimmedQ,
    limit,
    cinemaClusterId: cinemaClusterId.trim(),
    date: date.trim(),
    format: format.trim(),
    timeSlot: timeSlot.trim(),
  };

  return useQuery({
    queryKey: discoveryKeys.suggestions(normalized),
    queryFn: ({ signal }) => getMovieSuggestions(normalized, { signal }),
    enabled: (options.enabled ?? true) && trimmedQ.length >= 2,
    staleTime: 15_000,
    retry: false,
  });
}

/**
 * Query active public cinema clusters for filter dropdowns (`PUB-03`).
 * @param {{ page?: number, pageSize?: number, q?: string }} [params]
 * @param {{ enabled?: boolean }} [options]
 */
export function usePublicCinemaClusters(
  { page = 1, pageSize = 100, q = "" } = {},
  options = {},
) {
  const normalized = { page, pageSize, q: q.trim() };
  return useQuery({
    queryKey: discoveryKeys.cinemaClusters(normalized),
    queryFn: ({ signal }) => getPublicCinemaClusters(normalized, { signal }),
    enabled: options.enabled ?? true,
    staleTime: 60_000,
  });
}

/**
 * Query public movie details (`PUB-04`).
 * @param {string | undefined} movieId
 * @param {{ enabled?: boolean }} [options]
 */
export function usePublicMovieDetail(movieId, options = {}) {
  const trimmedId = (movieId ?? "").trim();
  return useQuery({
    queryKey: discoveryKeys.movieDetail(trimmedId),
    queryFn: ({ signal }) => getPublicMovieDetail(trimmedId, { signal }),
    enabled: (options.enabled ?? true) && trimmedId.length > 0,
    retry: shouldRetryPublicQuery,
  });
}

/**
 * Query filtered publicly visible showtimes (`PUB-05`).
 * @param {{
 *   page?: number,
 *   pageSize?: number,
 *   movieId?: string,
 *   cinemaClusterId?: string,
 *   date?: string,
 *   format?: string,
 *   timeSlot?: string,
 * }} [params]
 * @param {{ enabled?: boolean }} [options]
 */
export function usePublicShowtimes(
  {
    page = 1,
    pageSize = 20,
    movieId = "",
    cinemaClusterId = "",
    date = "",
    format = "",
    timeSlot = "",
  } = {},
  options = {},
) {
  const normalized = {
    page,
    pageSize,
    movieId: movieId.trim(),
    cinemaClusterId: cinemaClusterId.trim(),
    date: date.trim(),
    format: format.trim(),
    timeSlot: timeSlot.trim(),
  };

  return useQuery({
    queryKey: discoveryKeys.showtimes(normalized),
    queryFn: ({ signal }) => getPublicShowtimes(normalized, { signal }),
    enabled: options.enabled ?? true,
    retry: shouldRetryPublicQuery,
  });
}
