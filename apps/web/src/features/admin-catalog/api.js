/**
 * Serialize non-empty query params into a clean URL query string.
 * @param {Record<string, string | number | undefined | null>} params
 * @returns {string}
 */
function buildQueryString(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") {
      continue;
    }
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
}

/**
 * Create the Admin catalog API client wrapping `AuthSessionContext.authorizedRequest`.
 * @param {(path: string, options?: { method?: string, body?: unknown, signal?: AbortSignal }) => Promise<any>} authorizedRequest
 */
export function createAdminCatalogApi(authorizedRequest) {
  return {
    /**
     * @param {{ q?: string, page?: number, pageSize?: number }} [params]
     */
    listGenres: ({ q, page = 1, pageSize = 20 } = {}) =>
      authorizedRequest(
        `/admin/genres${buildQueryString({ q: q?.trim(), page, pageSize })}`,
      ),

    /**
     * @param {{ name: string }} payload
     */
    createGenre: ({ name }) =>
      authorizedRequest("/admin/genres", {
        method: "POST",
        body: { name },
      }),

    /**
     * @param {string} genreId
     * @param {{ name: string }} payload
     */
    updateGenre: (genreId, { name }) =>
      authorizedRequest(`/admin/genres/${genreId}`, {
        method: "PATCH",
        body: { name },
      }),

    /**
     * @param {{ q?: string, genreId?: string, status?: string, page?: number, pageSize?: number }} [params]
     */
    listMovies: ({ q, genreId, status, page = 1, pageSize = 20 } = {}) =>
      authorizedRequest(
        `/admin/movies${buildQueryString({
          q: q?.trim(),
          genreId,
          status,
          page,
          pageSize,
        })}`,
      ),

    /**
     * @param {string} movieId
     */
    getMovie: (movieId) => authorizedRequest(`/admin/movies/${movieId}`),

    /**
     * @param {Record<string, unknown>} payload
     */
    createMovie: (payload) =>
      authorizedRequest("/admin/movies", {
        method: "POST",
        body: payload,
      }),

    /**
     * @param {string} movieId
     * @param {Record<string, unknown>} patch
     */
    patchMovie: (movieId, patch) =>
      authorizedRequest(`/admin/movies/${movieId}`, {
        method: "PATCH",
        body: patch,
      }),

    /**
     * Request a short-lived signed Cloudinary upload payload (`ADM-16B`, #83).
     * @param {{ signal?: AbortSignal }} [options]
     */
    requestPosterUploadSignature: ({ signal } = {}) =>
      authorizedRequest("/admin/movies/poster-upload-signature", {
        method: "POST",
        signal,
      }),
  };
}
