/**
 * Query string builders and authorized API helpers for ADM-17..ADM-24, ADM-01, and OPS-01.
 */

/**
 * Build clean query string for `ADM-17` (`GET /admin/price-tables`), omitting blank/empty filters.
 * @param {{
 *   page?: number,
 *   pageSize?: number,
 *   q?: string,
 *   active?: string | boolean,
 *   cinemaClusterId?: string,
 *   format?: string,
 *   dayType?: string,
 *   timeSlot?: string,
 *   previewShowtimeId?: string,
 * }} [params]
 * @returns {string}
 */
export function buildPriceTablesQueryString(params = {}) {
  const search = new URLSearchParams();
  search.set("page", String(params.page ?? 1));
  search.set("pageSize", String(params.pageSize ?? 20));

  const trimmedQ = typeof params.q === "string" ? params.q.trim() : "";
  if (trimmedQ) search.set("q", trimmedQ);

  if (params.active === true || params.active === "true") {
    search.set("active", "true");
  } else if (params.active === false || params.active === "false") {
    search.set("active", "false");
  }

  if (params.cinemaClusterId) search.set("cinemaClusterId", params.cinemaClusterId);
  if (params.format) search.set("format", params.format);
  if (params.dayType) search.set("dayType", params.dayType);
  if (params.timeSlot) search.set("timeSlot", params.timeSlot);

  const previewId =
    typeof params.previewShowtimeId === "string"
      ? params.previewShowtimeId.trim()
      : "";
  if (previewId) search.set("previewShowtimeId", previewId);

  return `?${search.toString()}`;
}

/**
 * Build clean query string for `ADM-21` (`GET /admin/concession-combos`), omitting blank/empty filters.
 * @param {{
 *   page?: number,
 *   pageSize?: number,
 *   q?: string,
 *   status?: string,
 * }} [params]
 * @returns {string}
 */
export function buildCombosQueryString(params = {}) {
  const search = new URLSearchParams();
  search.set("page", String(params.page ?? 1));
  search.set("pageSize", String(params.pageSize ?? 20));

  const trimmedQ = typeof params.q === "string" ? params.q.trim() : "";
  if (trimmedQ) search.set("q", trimmedQ);

  if (params.status === "active" || params.status === "archived") {
    search.set("status", params.status);
  }

  return `?${search.toString()}`;
}

/**
 * Create Admin Pricing & Combo API functions bound to `AuthSessionContext.authorizedRequest`.
 * Reuses approved shared `ADM-01` and `OPS-01` endpoints without creating duplicate endpoints.
 * @param {(path: string, options?: Record<string, any>) => Promise<any>} authorizedRequest
 */
export function createPricingAdminApi(authorizedRequest) {
  return {
    listPriceTables: (params) =>
      authorizedRequest(
        `/admin/price-tables${buildPriceTablesQueryString(params)}`,
      ),
    createPriceTable: (body) =>
      authorizedRequest("/admin/price-tables", {
        method: "POST",
        body,
      }),
    getPriceTable: (priceTableId) =>
      authorizedRequest(`/admin/price-tables/${encodeURIComponent(priceTableId)}`),
    updatePriceTable: (priceTableId, body) =>
      authorizedRequest(`/admin/price-tables/${encodeURIComponent(priceTableId)}`, {
        method: "PATCH",
        body,
      }),
    listCombos: (params) =>
      authorizedRequest(
        `/admin/concession-combos${buildCombosQueryString(params)}`,
      ),
    createCombo: (body) =>
      authorizedRequest("/admin/concession-combos", {
        method: "POST",
        body,
      }),
    getCombo: (comboId) =>
      authorizedRequest(`/admin/concession-combos/${encodeURIComponent(comboId)}`),
    updateCombo: (comboId, body) =>
      authorizedRequest(`/admin/concession-combos/${encodeURIComponent(comboId)}`, {
        method: "PATCH",
        body,
      }),
    /** Approved shared `ADM-01` (`#32`) for cluster filter & editor dropdown (supports pagination). */
    listCinemaClusters: ({ page = 1, pageSize = 100 } = {}) =>
      authorizedRequest(
        `/admin/cinema-clusters?page=${page}&pageSize=${pageSize}`,
      ),
    /** Approved shared `OPS-01` (`#36`) for showtime preview dropdown (approved filters & pagination only). */
    listPreviewShowtimes: ({
      page = 1,
      pageSize = 50,
      cinemaClusterId = "",
      dateFrom = "",
      dateTo = "",
      status = "",
    } = {}) => {
      const search = new URLSearchParams();
      search.set("page", String(page));
      search.set("pageSize", String(pageSize));
      if (cinemaClusterId) search.set("cinemaClusterId", cinemaClusterId);
      if (dateFrom) search.set("dateFrom", dateFrom);
      if (dateTo) search.set("dateTo", dateTo);
      if (status) search.set("status", status);
      return authorizedRequest(`/operations/showtimes?${search.toString()}`);
    },
  };
}
