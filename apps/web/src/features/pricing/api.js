import {
  comboDtoSchema,
  priceTableDtoSchema,
} from "@cinema-booking-system/shared/schemas";
import { ApiError } from "../auth/api.js";

// A successful status does not guarantee that the response body arrived intact.
/**
 * @template {{ id: string }} T
 * @param {Promise<unknown>} response
 * @param {import("zod").ZodType<T>} schema
 * @param {string} [expectedId]
 */
async function readRecordResult(response, schema, expectedId) {
  const parsed = schema.safeParse(await response);
  if (
    !parsed.success ||
    (expectedId !== undefined &&
      parsed.data.id.toLowerCase() !== expectedId.toLowerCase())
  ) {
    throw new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "Không nhận được đầy đủ dữ liệu xác nhận từ máy chủ.",
    });
  }
  // Keep the cache, route and form on the same UUID representation.
  return { ...parsed.data, id: parsed.data.id.toLowerCase() };
}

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

  if (params.cinemaClusterId)
    search.set("cinemaClusterId", params.cinemaClusterId);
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
      readRecordResult(
        authorizedRequest("/admin/price-tables", {
          method: "POST",
          body,
        }),
        priceTableDtoSchema,
      ),
    getPriceTable: (priceTableId) =>
      readRecordResult(
        authorizedRequest(
          `/admin/price-tables/${encodeURIComponent(priceTableId)}`,
        ),
        priceTableDtoSchema,
        priceTableId,
      ),
    updatePriceTable: (priceTableId, body) =>
      readRecordResult(
        authorizedRequest(
          `/admin/price-tables/${encodeURIComponent(priceTableId)}`,
          {
            method: "PATCH",
            body,
          },
        ),
        priceTableDtoSchema,
        priceTableId,
      ),
    listCombos: (params) =>
      authorizedRequest(
        `/admin/concession-combos${buildCombosQueryString(params)}`,
      ),
    createCombo: (body) =>
      readRecordResult(
        authorizedRequest("/admin/concession-combos", {
          method: "POST",
          body,
        }),
        comboDtoSchema,
      ),
    getCombo: (comboId) =>
      readRecordResult(
        authorizedRequest(
          `/admin/concession-combos/${encodeURIComponent(comboId)}`,
        ),
        comboDtoSchema,
        comboId,
      ),
    updateCombo: (comboId, body) =>
      readRecordResult(
        authorizedRequest(
          `/admin/concession-combos/${encodeURIComponent(comboId)}`,
          {
            method: "PATCH",
            body,
          },
        ),
        comboDtoSchema,
        comboId,
      ),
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
