import { publicRequestJson } from "../../lib/public-http.js";

/**
 * Serialize defined non-empty query parameters into a query string.
 * @param {Record<string, string | number | undefined | null>} params
 * @returns {string}
 */
export function buildDiscoveryQueryString(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) {
      continue;
    }
    const text = String(value).trim();
    if (text.length === 0) {
      continue;
    }
    search.set(key, text);
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
}

/**
 * Public discovery API client (`PUB-01`–`PUB-05`).
 * @param {(path: string, options?: { signal?: AbortSignal }) => Promise<any>} [requestFn]
 */
export function createPublicDiscoveryApi(requestFn = publicRequestJson) {
  return {
    /**
     * `PUB-01`: `GET /api/v1/movies`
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
     * @param {{ signal?: AbortSignal }} [options]
     */
    getPublicMovies(
      {
        page = 1,
        pageSize = 12,
        q,
        cinemaClusterId,
        date,
        format,
        timeSlot,
        sort,
      } = {},
      options,
    ) {
      const qs = buildDiscoveryQueryString({
        page,
        pageSize,
        q,
        cinemaClusterId,
        date,
        format,
        timeSlot,
        sort,
      });
      return requestFn(`/movies${qs}`, options);
    },

    /**
     * `PUB-02`: `GET /api/v1/movies/suggestions`
     * @param {{
     *   q: string,
     *   limit?: number,
     *   cinemaClusterId?: string,
     *   date?: string,
     *   format?: string,
     *   timeSlot?: string,
     * }} params
     * @param {{ signal?: AbortSignal }} [options]
     */
    getMovieSuggestions(
      { q, limit = 8, cinemaClusterId, date, format, timeSlot },
      options,
    ) {
      const qs = buildDiscoveryQueryString({
        q,
        limit,
        cinemaClusterId,
        date,
        format,
        timeSlot,
      });
      return requestFn(`/movies/suggestions${qs}`, options);
    },

    /**
     * `PUB-03`: `GET /api/v1/cinema-clusters`
     * @param {{ page?: number, pageSize?: number, q?: string }} [params]
     * @param {{ signal?: AbortSignal }} [options]
     */
    getPublicCinemaClusters({ page = 1, pageSize = 100, q } = {}, options) {
      const qs = buildDiscoveryQueryString({ page, pageSize, q });
      return requestFn(`/cinema-clusters${qs}`, options);
    },

    /**
     * `PUB-04`: `GET /api/v1/movies/:movieId`
     * @param {string} movieId
     * @param {{ signal?: AbortSignal }} [options]
     */
    getPublicMovieDetail(movieId, options) {
      return requestFn(`/movies/${encodeURIComponent(movieId)}`, options);
    },

    /**
     * `PUB-05`: `GET /api/v1/showtimes`
     * @param {{
     *   page?: number,
     *   pageSize?: number,
     *   movieId?: string,
     *   cinemaClusterId?: string,
     *   date?: string,
     *   format?: string,
     *   timeSlot?: string,
     * }} [params]
     * @param {{ signal?: AbortSignal }} [options]
     */
    getPublicShowtimes(
      {
        page = 1,
        pageSize = 20,
        movieId,
        cinemaClusterId,
        date,
        format,
        timeSlot,
      } = {},
      options,
    ) {
      const qs = buildDiscoveryQueryString({
        page,
        pageSize,
        movieId,
        cinemaClusterId,
        date,
        format,
        timeSlot,
      });
      return requestFn(`/showtimes${qs}`, options);
    },
  };
}

export const defaultPublicDiscoveryApi = createPublicDiscoveryApi();

export const {
  getPublicMovies,
  getMovieSuggestions,
  getPublicCinemaClusters,
  getPublicMovieDetail,
  getPublicShowtimes,
} = defaultPublicDiscoveryApi;
