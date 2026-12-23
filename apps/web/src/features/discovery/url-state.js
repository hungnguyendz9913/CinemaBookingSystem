import { DISCOVERY_SORT_OPTIONS } from "@cinema-booking-system/shared/contracts";

/**
 * Parse a positive integer page parameter safely, defaulting to `1`.
 * @param {string | null} raw
 * @returns {number}
 */
function parsePositivePage(raw) {
  if (!raw || !/^\d+$/.test(raw.trim())) {
    return 1;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  return parsed >= 1 ? parsed : 1;
}

/**
 * Parse URLSearchParams for `SCR-PUB-01` discovery state (`q`, `cinemaClusterId`, `date`, `format`, `timeSlot`, `sort`, `page`).
 * Raw filter values are preserved so invalid URL parameters surface `422 VALIDATION_ERROR` (`COMMON-06`).
 * @param {URLSearchParams} searchParams
 */
export function parseDiscoverySearchParams(searchParams) {
  return {
    q: (searchParams.get("q") ?? "").trim(),
    cinemaClusterId: (searchParams.get("cinemaClusterId") ?? "").trim(),
    date: (searchParams.get("date") ?? "").trim(),
    format: (searchParams.get("format") ?? "").trim(),
    timeSlot: (searchParams.get("timeSlot") ?? "").trim(),
    sort:
      (searchParams.get("sort") ?? "").trim() ||
      DISCOVERY_SORT_OPTIONS.NEXT_SHOWTIME,
    page: parsePositivePage(searchParams.get("page")),
  };
}

/**
 * Merge a partial filter/page update and automatically reset `page=1` when any non-page key changes.
 * @template {{ page: number }} T
 * @param {T} current
 * @param {Partial<T>} patch
 * @returns {T}
 */
function mergeFilterPatch(current, patch) {
  const hasNonPageUpdate = Object.keys(patch).some((key) => key !== "page");
  return {
    ...current,
    ...patch,
    page:
      patch.page !== undefined
        ? patch.page
        : hasNonPageUpdate
          ? 1
          : current.page,
  };
}

/**
 * Append non-empty trimmed filter keys and `page > 1` into `URLSearchParams`.
 * @param {Record<string, string | number>} state
 * @param {string[]} keys
 * @param {{ defaultSort?: string }} [options]
 * @returns {URLSearchParams}
 */
function serializeFilterSearchParams(state, keys, { defaultSort } = {}) {
  const params = new URLSearchParams();
  for (const key of keys) {
    const raw = String(state[key] ?? "").trim();
    if (!raw) continue;
    if (key === "sort" && defaultSort && raw === defaultSort) continue;
    params.set(key, raw);
  }
  if (Number(state.page) > 1) {
    params.set("page", String(state.page));
  }
  return params;
}

/**
 * Build updated `URLSearchParams` for `SCR-PUB-01`.
 * Resets `page` to `1` whenever any search/filter/sort key changes unless `patch.page` is explicitly set alone.
 * @param {URLSearchParams} currentParams
 * @param {Partial<{
 *   q: string,
 *   cinemaClusterId: string,
 *   date: string,
 *   format: string,
 *   timeSlot: string,
 *   sort: string,
 *   page: number,
 * }>} patch
 * @returns {URLSearchParams}
 */
export function updateDiscoverySearchParams(currentParams, patch) {
  const next = mergeFilterPatch(parseDiscoverySearchParams(currentParams), patch);
  return serializeFilterSearchParams(
    next,
    ["q", "cinemaClusterId", "date", "format", "timeSlot", "sort"],
    { defaultSort: DISCOVERY_SORT_OPTIONS.NEXT_SHOWTIME },
  );
}

/**
 * Check whether any search or showtime filter is currently applied on `SCR-PUB-01`.
 * @param {{
 *   q?: string,
 *   cinemaClusterId?: string,
 *   date?: string,
 *   format?: string,
 *   timeSlot?: string,
 * }} state
 */
export function hasActiveDiscoveryFilters(state) {
  return Boolean(
    state.q ||
      state.cinemaClusterId ||
      state.date ||
      state.format ||
      state.timeSlot,
  );
}

/**
 * Parse URLSearchParams for `SCR-PUB-02` showtime filter state (`cinemaClusterId`, `date`, `format`, `timeSlot`, `page`).
 * @param {URLSearchParams} searchParams
 */
export function parseShowtimeFilterSearchParams(searchParams) {
  return {
    cinemaClusterId: (searchParams.get("cinemaClusterId") ?? "").trim(),
    date: (searchParams.get("date") ?? "").trim(),
    format: (searchParams.get("format") ?? "").trim(),
    timeSlot: (searchParams.get("timeSlot") ?? "").trim(),
    page: parsePositivePage(searchParams.get("page")),
  };
}

const SHOWTIME_FILTER_KEYS = [
  "cinemaClusterId",
  "date",
  "format",
  "timeSlot",
];

/**
 * Build updated `URLSearchParams` for `SCR-PUB-02`, resetting `page=1` when any filter changes.
 * @param {URLSearchParams} currentParams
 * @param {Partial<{
 *   cinemaClusterId: string,
 *   date: string,
 *   format: string,
 *   timeSlot: string,
 *   page: number,
 * }>} patch
 * @returns {URLSearchParams}
 */
export function updateShowtimeFilterSearchParams(currentParams, patch) {
  const next = mergeFilterPatch(
    parseShowtimeFilterSearchParams(currentParams),
    patch,
  );
  return serializeFilterSearchParams(next, SHOWTIME_FILTER_KEYS);
}

/**
 * Build the `/movies/:movieId` detail path carrying only `SCR-PUB-02` showtime filters
 * (`cinemaClusterId`, `date`, `format`, `timeSlot`) on page 1 (`q`, `sort`, and `page` stay in `fromSearch`).
 * @param {string} movieId
 * @param {{
 *   search?: string,
 *   filters?: {
 *     cinemaClusterId?: string,
 *     date?: string,
 *     format?: string,
 *     timeSlot?: string,
 *   },
 * }} [options]
 * @returns {string}
 */
export function buildMovieDetailPath(movieId, { search = "", filters } = {}) {
  const rawSearch = typeof search === "string" ? search : "";
  const searchValues = parseShowtimeFilterSearchParams(
    new URLSearchParams(rawSearch.startsWith("?") ? rawSearch.slice(1) : rawSearch),
  );
  const merged = {
    cinemaClusterId:
      filters?.cinemaClusterId !== undefined
        ? filters.cinemaClusterId
        : searchValues.cinemaClusterId,
    date: filters?.date !== undefined ? filters.date : searchValues.date,
    format:
      filters?.format !== undefined ? filters.format : searchValues.format,
    timeSlot:
      filters?.timeSlot !== undefined
        ? filters.timeSlot
        : searchValues.timeSlot,
    page: 1,
  };
  const query = serializeFilterSearchParams(
    merged,
    SHOWTIME_FILTER_KEYS,
  ).toString();
  const basePath = `/movies/${encodeURIComponent(movieId)}`;
  return query ? `${basePath}?${query}` : basePath;
}

/**
 * Check whether any showtime filter is active on `SCR-PUB-02`.
 * @param {{
 *   cinemaClusterId?: string,
 *   date?: string,
 *   format?: string,
 *   timeSlot?: string,
 * }} state
 */
export function hasActiveShowtimeFilters(state) {
  return Boolean(
    state.cinemaClusterId || state.date || state.format || state.timeSlot,
  );
}

const DISCOVERY_SEARCH_STORAGE_KEY = "cbs:discovery:lastSearch";

function getSessionStorageSafe() {
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Persist the latest `SCR-PUB-01` query string (`?q=...`) for the current browser tab,
 * clearing stored state when discovery returns to unfiltered `/`.
 * @param {string} search
 */
export function saveDiscoverySearchHistory(search) {
  const storage = getSessionStorageSafe();
  if (!storage) {
    return;
  }
  try {
    if (typeof search === "string" && search.startsWith("?") && search.length > 1) {
      storage.setItem(DISCOVERY_SEARCH_STORAGE_KEY, search);
    } else {
      storage.removeItem(DISCOVERY_SEARCH_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

/**
 * Read persisted `SCR-PUB-01` query string fallback for the current browser tab.
 * @returns {string}
 */
export function readDiscoverySearchHistory() {
  const storage = getSessionStorageSafe();
  if (!storage) {
    return "";
  }
  try {
    const raw = storage.getItem(DISCOVERY_SEARCH_STORAGE_KEY);
    return typeof raw === "string" && raw.startsWith("?") && raw.length > 1
      ? raw
      : "";
  } catch {
    return "";
  }
}

/**
 * Resolve the preserved `SCR-PUB-01` query string for Back navigation from `SCR-PUB-02`,
 * preferring explicit `location.state.fromSearch` and falling back to tab `sessionStorage`
 * when route state was dropped (e.g., hard page reload).
 * @param {{ fromSearch?: unknown } | null | undefined} locationState
 * @returns {string}
 */
export function resolveDiscoveryBackSearch(locationState) {
  if (typeof locationState?.fromSearch === "string") {
    return locationState.fromSearch.startsWith("?") &&
      locationState.fromSearch.length > 1
      ? locationState.fromSearch
      : "";
  }
  return readDiscoverySearchHistory();
}
