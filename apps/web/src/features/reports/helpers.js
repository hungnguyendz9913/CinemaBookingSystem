import {
  ERROR_CODES,
  REPORT_GROUP_BY,
  ROLES,
} from "@cinema-booking-system/shared/contracts";
import { getDefaultReportDateRange } from "@cinema-booking-system/shared/domain";
import {
  formatDateVn,
  isValidCalendarDate,
} from "@cinema-booking-system/shared/formatters";
import { normalizeApiError } from "../../lib/api-error.js";

export const DEFAULT_REPORT_PAGE_SIZE = 20;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Trim filter IDs and normalize valid UUIDs to lowercase so URL filters match Core DTO IDs.
 * Non-UUID strings are retained trimmed so server validation can reject malformed manual URLs.
 *
 * @param {string | null | undefined} value
 * @returns {string}
 */
export function normalizeReportFilterId(value) {
  const trimmed = value?.trim() ?? "";
  return UUID_PATTERN.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}

const GROUP_TAB_META = Object.freeze({
  [REPORT_GROUP_BY.CINEMA_MOVIE]: {
    id: REPORT_GROUP_BY.CINEMA_MOVIE,
    label: "Cụm rạp & phim",
    chartHeading: "Biểu đồ doanh thu theo cụm rạp & phim",
    itemLabel: "dòng",
  },
  [REPORT_GROUP_BY.MOVIE]: {
    id: REPORT_GROUP_BY.MOVIE,
    label: "Theo phim",
    chartHeading: "Biểu đồ doanh thu & tỷ lệ lấp đầy theo phim",
    itemLabel: "phim",
  },
  [REPORT_GROUP_BY.CINEMA]: {
    id: REPORT_GROUP_BY.CINEMA,
    label: "Theo cụm rạp",
    chartHeading: "Biểu đồ doanh thu & tỷ lệ lấp đầy theo cụm rạp",
    itemLabel: "cụm rạp",
  },
  [REPORT_GROUP_BY.DATE]: {
    id: REPORT_GROUP_BY.DATE,
    label: "Theo ngày chiếu",
    chartHeading: "Biểu đồ doanh thu & tỷ lệ lấp đầy theo ngày chiếu",
    itemLabel: "ngày chiếu",
  },
});

const ADMIN_GROUP_ORDER = Object.freeze([
  REPORT_GROUP_BY.CINEMA_MOVIE,
  REPORT_GROUP_BY.MOVIE,
  REPORT_GROUP_BY.CINEMA,
  REPORT_GROUP_BY.DATE,
]);
const MANAGER_GROUP_ORDER = Object.freeze([
  REPORT_GROUP_BY.MOVIE,
  REPORT_GROUP_BY.DATE,
]);

/**
 * Single role-to-group ordering source of truth used by default grouping, tabs, and URL parsing.
 * Manager never receives cross-cluster comparisons (`BR-89`, `BR-92`, `UC-23`).
 * @param {string | undefined} role
 */
function getRoleGroupOrder(role) {
  return role === ROLES.ADMIN ? ADMIN_GROUP_ORDER : MANAGER_GROUP_ORDER;
}

/**
 * Default breakdown grouping per role matching Figma `10-19746` (Manager) & `10-22308` (Admin).
 * @param {string | undefined} role
 * @returns {"movie" | "cinema" | "date" | "cinema_movie"}
 */
export function getDefaultGroupByForRole(role) {
  return getRoleGroupOrder(role)[0];
}

/**
 * Return permitted dimension tabs for the authenticated operator role.
 * @param {string | undefined} role
 */
export function getAvailableGroupTabs(role) {
  return getRoleGroupOrder(role).map((id) => GROUP_TAB_META[id]);
}

/**
 * Look up Vietnamese display labels for a breakdown dimension.
 * @param {string} groupBy
 */
export function getGroupTabMeta(groupBy) {
  return (
    GROUP_TAB_META[/** @type {keyof typeof GROUP_TAB_META} */ (groupBy)] ??
    GROUP_TAB_META[REPORT_GROUP_BY.MOVIE]
  );
}

/**
 * Parse URL search parameters into normalized SCR-OPS-07 report filter state.
 * Preserves explicit `cinemaId` from URL (even if foreign for Manager) so server-side 404 recovery runs cleanly.
 *
 * @param {URLSearchParams} searchParams
 * @param {{ role?: string, defaultRange?: { dateFrom: string, dateTo: string } }} [options]
 */
export function parseReportSearchParams(
  searchParams,
  { role = ROLES.MANAGER, defaultRange = getDefaultReportDateRange() } = {},
) {
  const rawFrom = searchParams.get("dateFrom")?.trim() ?? "";
  const rawTo = searchParams.get("dateTo")?.trim() ?? "";
  const dateFrom = isValidCalendarDate(rawFrom)
    ? rawFrom
    : defaultRange.dateFrom;
  const dateTo = isValidCalendarDate(rawTo) ? rawTo : defaultRange.dateTo;

  const rawMovieId = normalizeReportFilterId(searchParams.get("movieId"));
  const rawCinemaId = normalizeReportFilterId(searchParams.get("cinemaId"));

  const rawGroupBy = searchParams.get("groupBy")?.trim() ?? "";
  const allowedGroups = getRoleGroupOrder(role);
  const groupBy = /** @type {"movie" | "cinema" | "date" | "cinema_movie"} */ (
    allowedGroups.includes(/** @type {any} */ (rawGroupBy))
      ? rawGroupBy
      : allowedGroups[0]
  );

  const rawPage = searchParams.get("page")?.trim() ?? "";
  const parsedPage = /^\d+$/.test(rawPage) ? Number.parseInt(rawPage, 10) : 1;
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

  return {
    dateFrom,
    dateTo,
    movieId: rawMovieId,
    cinemaId: rawCinemaId,
    groupBy,
    page,
  };
}

/**
 * Serialize normalized report filter state back to clean URLSearchParams.
 * @param {{
 *   dateFrom: string,
 *   dateTo: string,
 *   movieId?: string,
 *   cinemaId?: string,
 *   groupBy: string,
 *   page?: number,
 * }} filters
 * @param {string | undefined} role
 * @returns {URLSearchParams}
 */
export function serializeReportSearchParams(filters, role) {
  const params = new URLSearchParams();
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  const normalizedCinemaId = normalizeReportFilterId(filters.cinemaId);
  const normalizedMovieId = normalizeReportFilterId(filters.movieId);
  if (normalizedCinemaId && role === ROLES.ADMIN) {
    params.set("cinemaId", normalizedCinemaId);
  }
  if (normalizedMovieId) {
    params.set("movieId", normalizedMovieId);
  }
  if (filters.groupBy) {
    params.set("groupBy", filters.groupBy);
  }
  if (typeof filters.page === "number" && filters.page > 1) {
    params.set("page", String(filters.page));
  }
  return params;
}

/**
 * Validate draft filter dates before submitting a report query (`REPORT-04`).
 * @param {{ dateFrom: string, dateTo: string }} draft
 * @returns {{ valid: boolean, field: "dateFrom" | "dateTo" | null, message: string | null }}
 */
export function validateReportDraftFilters({ dateFrom, dateTo }) {
  if (!isValidCalendarDate(dateFrom)) {
    return {
      valid: false,
      field: "dateFrom",
      message: "Ngày bắt đầu không hợp lệ",
    };
  }
  if (!isValidCalendarDate(dateTo)) {
    return {
      valid: false,
      field: "dateTo",
      message: "Ngày kết thúc không hợp lệ",
    };
  }
  if (dateTo < dateFrom) {
    return {
      valid: false,
      field: "dateTo",
      message: "Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu",
    };
  }
  return { valid: true, field: null, message: null };
}

/**
 * Resolve the exact applied movie label strictly from the currently displayed report's `filters.movieId`
 * so `REPORT-01` recalculations never pair old figures with a newly picked movie filter.
 *
 * @param {{
 *   movieId: string | null | undefined,
 *   movies?: Array<{ id: string, title: string }>,
 *   breakdownItems?: Array<{ movie?: { id: string, title: string } | null }>,
 * }} params
 * @returns {string}
 */
export function resolveAppliedMovieLabel({
  movieId,
  movies = [],
  breakdownItems = [],
}) {
  const normalizedId = normalizeReportFilterId(movieId);
  if (!normalizedId) {
    return "Tất cả phim";
  }
  const fromOptions = movies.find(
    (movie) => normalizeReportFilterId(movie.id) === normalizedId,
  );
  if (fromOptions?.title) {
    return fromOptions.title;
  }
  const fromBreakdown = breakdownItems.find(
    (item) =>
      normalizeReportFilterId(item.movie?.id) === normalizedId &&
      item.movie?.title,
  );
  if (fromBreakdown?.movie?.title) {
    return fromBreakdown.movie.title;
  }
  return "Phim đã chọn";
}

/**
 * Resolve the label for an active Admin `cinemaId` filter when `OPS-13` options have not loaded it yet.
 *
 * @param {{
 *   cinemaId: string | null | undefined,
 *   cinemas?: Array<{ id: string, name: string }>,
 *   scopeCinema?: { id: string, name: string } | null,
 *   breakdownItems?: Array<{ cinema?: { id: string, name: string } | null }>,
 * }} params
 * @returns {string}
 */
export function resolveAppliedCinemaLabel({
  cinemaId,
  cinemas = [],
  scopeCinema = null,
  breakdownItems = [],
}) {
  const normalizedId = normalizeReportFilterId(cinemaId);
  if (!normalizedId) {
    return "Tất cả cụm rạp";
  }
  const fromOptions = cinemas.find(
    (cinema) => normalizeReportFilterId(cinema.id) === normalizedId,
  );
  if (fromOptions?.name) {
    return fromOptions.name;
  }
  if (
    scopeCinema?.name &&
    normalizeReportFilterId(scopeCinema.id) === normalizedId
  ) {
    return scopeCinema.name;
  }
  const fromBreakdown = breakdownItems.find(
    (item) =>
      normalizeReportFilterId(item.cinema?.id) === normalizedId &&
      item.cinema?.name,
  );
  if (fromBreakdown?.cinema?.name) {
    return fromBreakdown.cinema.name;
  }
  return "Cụm rạp đã chọn";
}

/**
 * Return the nearest valid 1-based page when `breakdown.page` exceeds `totalPages`,
 * or `null` when the page is already in range (or `totalItems === 0`).
 *
 * @param {{ page: number, pageSize: number, totalItems: number } | null | undefined} breakdown
 * @returns {number | null}
 */
export function getClampedReportPage(breakdown) {
  if (!breakdown || breakdown.totalItems <= 0) {
    return null;
  }
  const safePageSize = Math.max(1, breakdown.pageSize);
  const totalPages = Math.max(1, Math.ceil(breakdown.totalItems / safePageSize));
  return breakdown.page > totalPages ? totalPages : null;
}

/**
 * Flatten and deduplicate paginated option items by `id` while preserving page order.
 * @template {{ id: string }} T
 * @param {Array<any>} pages
 * @param {(page: any) => Array<T> | undefined} getItems
 * @returns {T[]}
 */
function mergeUniqueById(pages, getItems) {
  const seen = new Set();
  /** @type {T[]} */
  const merged = [];
  for (const page of pages) {
    const items = getItems(page);
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      if (item?.id && !seen.has(item.id)) {
        seen.add(item.id);
        merged.push(item);
      }
    }
  }
  return merged;
}

/**
 * Merge paginated `OPS-13` responses (`useInfiniteQuery` pages) into deduplicated
 * cinema and movie arrays preserving order.
 *
 * @param {Array<any> | undefined} pages
 * @returns {{
 *   scope: { role: string, isSystemWide: boolean, cinema: { id: string, name: string, status: string } | null } | null,
 *   cinemas: Array<{ id: string, name: string, status: string }>,
 *   movies: Array<{ id: string, title: string, status: string }>,
 * }}
 */
export function mergeReportOptionPages(pages) {
  if (!Array.isArray(pages) || pages.length === 0) {
    return {
      scope: null,
      cinemas: [],
      movies: [],
    };
  }

  const latest = pages[pages.length - 1];
  return {
    scope: latest?.scope ?? pages[0]?.scope ?? null,
    cinemas: mergeUniqueById(pages, (page) =>
      /** @type {Array<{ id: string, name: string, status: string }> | undefined} */ (
        page?.cinemas?.items
      ),
    ),
    movies: mergeUniqueById(pages, (page) =>
      /** @type {Array<{ id: string, title: string, status: string }> | undefined} */ (
        page?.movies?.items
      ),
    ),
  };
}

/**
 * Extract positive rate-limit cooldown seconds from a `429 RATE_LIMIT_EXCEEDED` error (`COMMON-11`).
 * @param {unknown} error
 * @returns {number}
 */
export function getRateLimitCooldownSeconds(error) {
  if (!error) return 0;
  const normalized = normalizeApiError(error);
  if (
    normalized.status !== 429 &&
    normalized.code !== ERROR_CODES.RATE_LIMIT_EXCEEDED
  ) {
    return 0;
  }
  return normalized.retryAfterSeconds ?? 1;
}

/**
 * Format retry button copy including remaining `Retry-After` seconds when rate-limited (`COMMON-11`).
 * @param {string} baseLabel
 * @param {number} remainingSeconds
 * @returns {string}
 */
export function formatRetryButtonLabel(baseLabel, remainingSeconds) {
  return remainingSeconds > 0
    ? `${baseLabel} (sau ${remainingSeconds}s)`
    : baseLabel;
}

/**
 * Format compact VND axis tick values matching Figma (`0`, `500K`, `15M`, `1,5B`).
 * @param {number} value
 * @returns {string}
 */
export function formatCompactVndTick(value) {
  if (!Number.isFinite(value) || value === 0) return "0";
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";

  const formatScaled = (scaled, suffix) => {
    const rounded = Math.round(scaled * 10) / 10;
    const text = Number.isInteger(rounded)
      ? String(rounded)
      : rounded.toFixed(1).replace(".", ",");
    return `${sign}${text}${suffix}`;
  };

  if (abs >= 1_000_000_000) {
    return formatScaled(abs / 1_000_000_000, "B");
  }
  if (abs >= 1_000_000) {
    return formatScaled(abs / 1_000_000, "M");
  }
  if (abs >= 1_000) {
    return formatScaled(abs / 1_000, "K");
  }
  return `${sign}${Math.round(abs)}`;
}

/**
 * Format an applied `dateFrom..dateTo` period as `DD/MM/YYYY – DD/MM/YYYY`.
 * @param {string} dateFrom
 * @param {string} dateTo
 * @returns {string}
 */
export function formatReportPeriodLabel(dateFrom, dateTo) {
  return `${formatDateVn(dateFrom)} – ${formatDateVn(dateTo)}`;
}

/**
 * Build the `OPS-12` Core API path for a validated report query.
 * @param {{
 *   dateFrom: string,
 *   dateTo: string,
 *   groupBy: string,
 *   page: number,
 *   pageSize?: number,
 *   cinemaId?: string,
 *   movieId?: string,
 * }} filters
 * @returns {string}
 */
export function buildReportsApiPath({
  dateFrom,
  dateTo,
  groupBy,
  page,
  pageSize = DEFAULT_REPORT_PAGE_SIZE,
  cinemaId,
  movieId,
}) {
  const params = new URLSearchParams();
  params.set("dateFrom", dateFrom);
  params.set("dateTo", dateTo);
  params.set("groupBy", groupBy);
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  if (cinemaId) {
    params.set("cinemaId", cinemaId);
  }
  if (movieId) {
    params.set("movieId", movieId);
  }
  return `/operations/reports?${params.toString()}`;
}

/**
 * Build the `OPS-13` Core API path for paginated scoped report filter options (`PERF-01`).
 * @param {{ cinemaId?: string, q?: string, page?: number, pageSize?: number }} [options]
 * @returns {string}
 */
export function buildReportOptionsApiPath({ cinemaId, q, page, pageSize } = {}) {
  const params = new URLSearchParams();
  const normalizedCinemaId = normalizeReportFilterId(cinemaId);
  if (normalizedCinemaId) params.set("cinemaId", normalizedCinemaId);
  if (q) params.set("q", q);
  if (typeof page === "number" && page > 1) params.set("page", String(page));
  if (typeof pageSize === "number" && pageSize > 0) {
    params.set("pageSize", String(pageSize));
  }
  const qs = params.toString();
  return qs
    ? `/operations/reports/options?${qs}`
    : "/operations/reports/options";
}

/** @param {number} seconds */
export function retryGuidance(seconds) {
  return seconds > 0
    ? "Bạn đã gửi quá nhiều yêu cầu. Vui lòng chờ " +
        seconds +
        " giây trước khi thử lại."
    : "Bạn có thể thử lại ngay.";
}
