import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useAuthSession } from "../auth/auth-context.jsx";
import {
  DEFAULT_REPORT_PAGE_SIZE,
  getRateLimitCooldownSeconds,
  buildReportOptionsApiPath,
  buildReportsApiPath,
} from "./helpers.js";

/**
 * Keep the longest deadline per read and session across filters, pages and remounts.
 * A new query key must check the deadline before it can send a request.
 * @param {string} operation
 */
function useReportRead(operation) {
  const client = useQueryClient();
  const { user, authorizedRequest, isAuthenticated, captureSession } =
    useAuthSession();
  const key = ["report-retry", operation, user?.id];
  /** @typedef {{until: number, error: unknown, isCurrent: () => boolean}} Deadline */
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => /** @type {Deadline | null} */ (null),
    enabled: false,
    gcTime: Infinity,
  });
  const read = /** @param {string} path @param {AbortSignal} signal */ async (
    path,
    signal,
  ) => {
    const active = /** @type {Deadline | undefined} */ (
      client.getQueryData(key)
    );
    if (active?.isCurrent() && active.until > Date.now()) throw active.error;
    const isCurrent = captureSession();
    try {
      return await authorizedRequest(path, { signal });
    } catch (error) {
      const seconds = getRateLimitCooldownSeconds(error);
      if (seconds && isCurrent()) {
        const until = Date.now() + seconds * 1000;
        client.setQueryData(
          key,
          /** @param {Deadline | undefined} current */ (current) =>
            current?.isCurrent() && current.until >= until
              ? current
              : { until, error, isCurrent },
        );
      }
      throw error;
    }
  };
  return {
    client,
    read,
    user,
    isAuthenticated,
    captureSession,
    until: data?.isCurrent() ? data.until : 0,
  };
}

/**
 * Compute the next 1-based page parameter for paginated `OPS-13` options (`PERF-01`).
 * @param {any} lastPage
 * @returns {number | undefined}
 */
function getNextReportOptionsPageParam(lastPage) {
  const cinemas = lastPage?.cinemas;
  const movies = lastPage?.movies;
  if (!cinemas || !movies) return undefined;
  const hasMoreCinemas = cinemas.page * cinemas.pageSize < cinemas.totalItems;
  const hasMoreMovies = movies.page * movies.pageSize < movies.totalItems;
  if (!hasMoreCinemas && !hasMoreMovies) return undefined;
  const nextPage = Math.max(cinemas.page, movies.page) + 1;
  if (cinemas.items.length === 0 && movies.items.length === 0 && nextPage > 2) {
    return undefined;
  }
  return nextPage;
}

// A list keeps its first page on append or cancellation. TanStack Query replaces
// it only when a full refresh commits. Let the notice expire with that snapshot.
/** @type {WeakMap<object, unknown>} */
const staleOptions = new WeakMap();

export function useReportOptionsQuery() {
  const { client, user, read, isAuthenticated, captureSession, until } =
    useReportRead("options");
  const optionsKey = ["operations-reports-options", user?.id ?? null];

  const query = useInfiniteQuery({
    queryKey: optionsKey,
    initialPageParam: 1,
    // A successful refresh must replace even a byte-identical first page.
    structuralSharing: false,
    queryFn: async ({ pageParam, signal }) => {
      const isCurrent = captureSession();
      try {
        const page = await read(
          buildReportOptionsApiPath({ page: pageParam }),
          signal,
        );
        return pageParam === 1 ? { ...page } : page;
      } catch (error) {
        const cached =
          /** @type {import("@tanstack/react-query").InfiniteData<object, number> | undefined} */ (
            client.getQueryData(optionsKey)
          );
        if (
          !signal.aborted &&
          isCurrent() &&
          cached?.pageParams.includes(pageParam)
        ) {
          staleOptions.set(cached.pages[0], error);
        }
        throw error;
      }
    },
    getNextPageParam: getNextReportOptionsPageParam,
    retry: false,
    enabled: Boolean(isAuthenticated && user?.id),
    staleTime: 60_000,
  });

  const firstPage = query.data?.pages[0];
  return {
    ...query,
    until,
    staleError: firstPage ? (staleOptions.get(firstPage) ?? null) : null,
  };
}

/**
 * Fetch scoped business report totals and paginated breakdown (`OPS-12`).
 * Keeps previous data during filter recalculation (`REPORT-01`) so UI can keep
 * previous figures strictly paired with their previous applied filter labels.
 *
 * @param {{
 *   dateFrom: string,
 *   dateTo: string,
 *   cinemaId?: string,
 *   movieId?: string,
 *   groupBy: "movie" | "cinema" | "date" | "cinema_movie",
 *   page: number,
 *   pageSize?: number,
 *   enabled?: boolean,
 * }} params
 */
export function useBusinessReportQuery({
  dateFrom,
  dateTo,
  cinemaId = "",
  movieId = "",
  groupBy,
  page,
  pageSize = DEFAULT_REPORT_PAGE_SIZE,
  enabled = true,
}) {
  const { user, read, isAuthenticated, until } = useReportRead("report");

  const query = useQuery({
    queryKey: [
      "operations-reports",
      user?.id ?? null,
      dateFrom,
      dateTo,
      cinemaId || null,
      movieId || null,
      groupBy,
      page,
      pageSize,
    ],
    queryFn: ({ signal }) =>
      read(
        buildReportsApiPath({
          dateFrom,
          dateTo,
          cinemaId: cinemaId || undefined,
          movieId: movieId || undefined,
          groupBy,
          page,
          pageSize,
        }),
        signal,
      ),
    retry: false,
    enabled: Boolean(isAuthenticated && user?.id && enabled),
    placeholderData: keepPreviousData,
  });
  return { ...query, until };
}
