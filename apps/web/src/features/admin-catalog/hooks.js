import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useAuthSession } from "../auth/auth-context.jsx";
import { createAdminCatalogApi } from "./api.js";

export const adminCatalogKeys = {
  all: ["admin"],
  genres: (params) => ["admin", "genres", params],
  genreSuggestions: (q) => ["admin", "genre-suggestions", q],
  genreOptions: (params) => ["admin", "genre-options", params],
  movies: (params) => ["admin", "movies", params],
  movieSuggestions: (params) => ["admin", "movie-suggestions", params],
  movie: (movieId) => ["admin", "movie", movieId],
};

function useAdminCatalogApi() {
  const { authorizedRequest } = useAuthSession();
  return useMemo(
    () => createAdminCatalogApi(authorizedRequest),
    [authorizedRequest],
  );
}

/**
 * Query paginated Admin genres (`ADM-11`).
 * @param {{ q?: string, page?: number, pageSize?: number }} params
 */
export function useGenres({ q = "", page = 1, pageSize = 10 } = {}) {
  const api = useAdminCatalogApi();
  const normalized = { q: q.trim(), page, pageSize };

  return useQuery({
    queryKey: adminCatalogKeys.genres(normalized),
    queryFn: () => api.listGenres(normalized),
  });
}

/**
 * Query up to 3 top-ranked genre search suggestions (`ADM-11`).
 * @param {string} [q]
 */
export function useGenreSuggestions(q = "") {
  const api = useAdminCatalogApi();
  const trimmed = q.trim();

  return useQuery({
    queryKey: adminCatalogKeys.genreSuggestions(trimmed),
    queryFn: () => api.listGenres({ q: trimmed, page: 1, pageSize: 3 }),
    enabled: trimmed.length >= 1,
    staleTime: 15_000,
  });
}

/**
 * Query paginated genres for filter / multi-select option pickers (`ADM-11`).
 * @param {{ q?: string, page?: number, pageSize?: number }} [params]
 */
export function useGenreOptions({ q = "", page = 1, pageSize = 50 } = {}) {
  const api = useAdminCatalogApi();
  const normalized = { q: q.trim(), page, pageSize };

  return useQuery({
    queryKey: adminCatalogKeys.genreOptions(normalized),
    queryFn: () => api.listGenres(normalized),
  });
}

/**
 * Create a new movie genre (`ADM-12`) and invalidate cached genre lists.
 */
export function useCreateGenre() {
  const api = useAdminCatalogApi();
  const queryClient = useQueryClient();

  return useMutation({
    /** @param {{ name: string }} payload */
    mutationFn: (payload) => api.createGenre(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "genres"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "genre-suggestions"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "genre-options"] });
    },
  });
}

/**
 * Rename an existing movie genre (`ADM-12B`) and invalidate genre + movie caches.
 */
export function useUpdateGenre() {
  const api = useAdminCatalogApi();
  const queryClient = useQueryClient();

  return useMutation({
    /** @param {{ genreId: string, name: string }} payload */
    mutationFn: ({ genreId, name }) => api.updateGenre(genreId, { name }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "genres"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "genre-suggestions"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "genre-options"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "movies"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "movie"] });
    },
  });
}

/**
 * Query paginated Admin movies (`ADM-13`).
 * @param {{ q?: string, genreId?: string, status?: string, page?: number, pageSize?: number }} params
 */
export function useAdminMovies({
  q = "",
  genreId = "",
  status = "",
  page = 1,
  pageSize = 10,
} = {}) {
  const api = useAdminCatalogApi();
  const normalized = {
    q: q.trim(),
    genreId: genreId || undefined,
    status: status || undefined,
    page,
    pageSize,
  };

  return useQuery({
    queryKey: adminCatalogKeys.movies(normalized),
    queryFn: () => api.listMovies(normalized),
  });
}

/**
 * Query up to 3 top-ranked movie title suggestions matching current filters (`ADM-13`).
 * @param {string} [q]
 * @param {{ genreId?: string, status?: string }} [filters]
 */
export function useMovieSuggestions(q = "", { genreId = "", status = "" } = {}) {
  const api = useAdminCatalogApi();
  const trimmed = q.trim();
  const normalized = {
    q: trimmed,
    genreId: genreId || undefined,
    status: status || undefined,
    page: 1,
    pageSize: 3,
  };

  return useQuery({
    queryKey: adminCatalogKeys.movieSuggestions(normalized),
    queryFn: () => api.listMovies(normalized),
    enabled: trimmed.length >= 1,
    staleTime: 15_000,
  });
}

/**
 * Query a single Admin movie detail (`ADM-15`).
 * @param {string | undefined} movieId
 */
export function useAdminMovie(movieId) {
  const api = useAdminCatalogApi();

  return useQuery({
    queryKey: adminCatalogKeys.movie(movieId),
    queryFn: () => api.getMovie(/** @type {string} */ (movieId)),
    enabled: Boolean(movieId),
  });
}

/**
 * Create a new movie (`ADM-14`) and invalidate cached Admin movie lists.
 */
export function useCreateMovie() {
  const api = useAdminCatalogApi();
  const queryClient = useQueryClient();

  return useMutation({
    /** @param {Record<string, unknown>} payload */
    mutationFn: (payload) => api.createMovie(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "movies"] });
      queryClient.invalidateQueries({
        queryKey: ["admin", "movie-suggestions"],
      });
    },
  });
}

/**
 * Patch, archive, or restore a movie (`ADM-16`) and invalidate list + detail caches.
 * @param {string} movieId
 */
export function useUpdateMovie(movieId) {
  const api = useAdminCatalogApi();
  const queryClient = useQueryClient();

  return useMutation({
    /** @param {Record<string, unknown>} patch */
    mutationFn: (patch) => api.patchMovie(movieId, patch),
    onSuccess: (updated) => {
      queryClient.setQueryData(adminCatalogKeys.movie(movieId), updated);
      queryClient.invalidateQueries({ queryKey: ["admin", "movies"] });
      queryClient.invalidateQueries({
        queryKey: ["admin", "movie-suggestions"],
      });
      queryClient.invalidateQueries({
        queryKey: adminCatalogKeys.movie(movieId),
      });
    },
  });
}

/**
 * Request a signed Cloudinary poster upload payload (`ADM-16B`, #83).
 */
export function useRequestPosterUploadSignature() {
  const api = useAdminCatalogApi();
  return useMutation({
    /** @param {{ signal?: AbortSignal } | undefined} [options] */
    mutationFn: (options) => api.requestPosterUploadSignature(options),
  });
}
