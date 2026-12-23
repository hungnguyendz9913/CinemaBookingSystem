import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useAuthSession } from "../auth/auth-context.jsx";
import { createPricingAdminApi } from "./api.js";

export const PRICING_QUERY_KEYS = Object.freeze({
  allPriceTables: ["admin", "price-tables"],
  priceTablesLists: ["admin", "price-tables", "list"],
  priceTablesList: (params) => ["admin", "price-tables", "list", params],
  priceTableDetail: (id) => ["admin", "price-tables", "detail", id],
  pricePreviews: ["admin", "price-tables", "preview"],
  pricePreview: (showtimeId) => ["admin", "price-tables", "preview", showtimeId],
  allCombos: ["admin", "concession-combos"],
  combosLists: ["admin", "concession-combos", "list"],
  combosList: (params) => ["admin", "concession-combos", "list", params],
  comboDetail: (id) => ["admin", "concession-combos", "detail", id],
  cinemaClusters: ["admin", "cinema-clusters", "options"],
  previewShowtimes: (params) => [
    "operations",
    "showtimes",
    "preview-options",
    params,
  ],
});

export function usePricingAdminApi() {
  const { authorizedRequest } = useAuthSession();
  return useMemo(
    () => createPricingAdminApi(authorizedRequest),
    [authorizedRequest],
  );
}

/**
 * `ADM-17` price tables list + optional preview resolution.
 * @param {Record<string, any>} params
 */
export function useAdminPriceTablesQuery(params) {
  const api = usePricingAdminApi();
  return useQuery({
    queryKey: PRICING_QUERY_KEYS.priceTablesList(params),
    queryFn: () => api.listPriceTables(params),
    placeholderData: (previous) => previous,
  });
}

/**
 * `ADM-19` single price table detail.
 * @param {string | undefined} priceTableId
 */
export function useAdminPriceTableQuery(priceTableId) {
  const api = usePricingAdminApi();
  return useQuery({
    queryKey: PRICING_QUERY_KEYS.priceTableDetail(priceTableId),
    queryFn: () => api.getPriceTable(String(priceTableId)),
    enabled: Boolean(priceTableId),
  });
}

/**
 * Dedicated `ADM-17?previewShowtimeId=...` query used inside SCR-ADM-10 after saving.
 * @param {string} showtimeId
 */
export function usePriceResolutionPreviewQuery(showtimeId) {
  const api = usePricingAdminApi();
  const trimmed = showtimeId.trim();
  return useQuery({
    queryKey: PRICING_QUERY_KEYS.pricePreview(trimmed),
    queryFn: () =>
      api.listPriceTables({
        page: 1,
        pageSize: 100,
        previewShowtimeId: trimmed,
      }),
    enabled: trimmed.length > 0,
    retry: false,
  });
}

const MAX_CLUSTER_PAGES = 10;

/**
 * Approved shared `ADM-01` cluster list (`#32`). Paginates automatically when `totalItems > pageSize`
 * and degrades gracefully if `404` while `#32` is pending.
 */
export function useCinemaClusterOptionsQuery() {
  const api = usePricingAdminApi();
  return useQuery({
    queryKey: PRICING_QUERY_KEYS.cinemaClusters,
    queryFn: async () => {
      try {
        const pageSize = 100;
        const first = await api.listCinemaClusters({ page: 1, pageSize });
        const allItems = Array.isArray(first?.items) ? [...first.items] : [];
        const totalItems = Number(first?.totalItems ?? allItems.length);
        const totalPages = Math.min(
          MAX_CLUSTER_PAGES,
          Math.max(1, Math.ceil(totalItems / pageSize)),
        );

        for (let nextPage = 2; nextPage <= totalPages; nextPage += 1) {
          if (allItems.length >= totalItems) break;
          const res = await api.listCinemaClusters({ page: nextPage, pageSize });
          if (Array.isArray(res?.items) && res.items.length > 0) {
            allItems.push(...res.items);
          } else {
            break;
          }
        }

        return {
          available: true,
          items: allItems,
          totalItems,
          hasMore: allItems.length < totalItems,
        };
      } catch (err) {
        if (err?.status === 404) {
          return { available: false, items: [], totalItems: 0, hasMore: false };
        }
        throw err;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
}

/**
 * Approved shared `OPS-01` showtime list (`#36`) for preview picker with approved pagination/filters only.
 * Degrades gracefully if `404`.
 * @param {{ page?: number, pageSize?: number, cinemaClusterId?: string }} [params]
 */
export function usePreviewShowtimeOptionsQuery({
  page = 1,
  pageSize = 50,
  cinemaClusterId = "",
} = {}) {
  const api = usePricingAdminApi();
  const normalized = { page, pageSize, cinemaClusterId: cinemaClusterId.trim() };
  return useQuery({
    queryKey: PRICING_QUERY_KEYS.previewShowtimes(normalized),
    queryFn: async () => {
      try {
        const res = await api.listPreviewShowtimes(normalized);
        const items = Array.isArray(res?.items) ? res.items : [];
        const totalItems = Number(res?.totalItems ?? items.length);
        return {
          available: true,
          items,
          page: Number(res?.page ?? page),
          pageSize: Number(res?.pageSize ?? pageSize),
          totalItems,
        };
      } catch (err) {
        if (err?.status === 404) {
          return {
            available: false,
            items: [],
            page: 1,
            pageSize,
            totalItems: 0,
          };
        }
        throw err;
      }
    },
    staleTime: 30_000,
    retry: false,
  });
}

export function useCreatePriceTableMutation() {
  const api = usePricingAdminApi();
  const queryClient = useQueryClient();
  return useMutation({
    /** @param {Record<string, any>} payload */
    mutationFn: (payload) => api.createPriceTable(payload),
    onSuccess: (created) => {
      if (created?.id) {
        queryClient.setQueryData(
          PRICING_QUERY_KEYS.priceTableDetail(created.id),
          created,
        );
      }
      void queryClient.invalidateQueries({
        queryKey: PRICING_QUERY_KEYS.priceTablesLists,
      });
      void queryClient.invalidateQueries({
        queryKey: PRICING_QUERY_KEYS.pricePreviews,
      });
    },
  });
}

export function useUpdatePriceTableMutation(priceTableId) {
  const api = usePricingAdminApi();
  const queryClient = useQueryClient();
  return useMutation({
    /** @param {{payload: Record<string, any>,current:()=>boolean}} args */
    mutationFn: ({ payload }) => api.updatePriceTable(priceTableId, payload),
    onSuccess: (updated, { current }) => {
      if (!current()) return;
      queryClient.setQueryData(
        PRICING_QUERY_KEYS.priceTableDetail(priceTableId),
        updated,
      );
      void queryClient.invalidateQueries({
        queryKey: PRICING_QUERY_KEYS.priceTablesLists,
      });
      void queryClient.invalidateQueries({
        queryKey: PRICING_QUERY_KEYS.pricePreviews,
      });
    },
  });
}

/**
 * `ADM-21` concession combos list.
 * @param {Record<string, any>} params
 */
export function useAdminCombosQuery(params) {
  const api = usePricingAdminApi();
  return useQuery({
    queryKey: PRICING_QUERY_KEYS.combosList(params),
    queryFn: () => api.listCombos(params),
    placeholderData: (previous) => previous,
  });
}

/**
 * `ADM-23` single concession combo detail.
 * @param {string | undefined} comboId
 */
export function useAdminComboQuery(comboId) {
  const api = usePricingAdminApi();
  return useQuery({
    queryKey: PRICING_QUERY_KEYS.comboDetail(comboId),
    queryFn: () => api.getCombo(String(comboId)),
    enabled: Boolean(comboId),
  });
}

export function useCreateComboMutation() {
  const api = usePricingAdminApi();
  const queryClient = useQueryClient();
  return useMutation({
    /** @param {Record<string, any>} payload */
    mutationFn: (payload) => api.createCombo(payload),
    onSuccess: (created) => {
      if (created?.id) {
        queryClient.setQueryData(
          PRICING_QUERY_KEYS.comboDetail(created.id),
          created,
        );
      }
      void queryClient.invalidateQueries({
        queryKey: PRICING_QUERY_KEYS.combosLists,
      });
    },
  });
}

export function useUpdateComboMutation() {
  const api = usePricingAdminApi();
  const queryClient = useQueryClient();
  return useMutation({
    /** @param {{ comboId: string, payload: Record<string, any>,current:()=>boolean }} args */
    mutationFn: ({ comboId, payload }) => api.updateCombo(comboId, payload),
    onSuccess: (updated, { comboId, current }) => {
      if (!current()) return;
      queryClient.setQueryData(
        PRICING_QUERY_KEYS.comboDetail(comboId),
        updated,
      );
      void queryClient.invalidateQueries({
        queryKey: PRICING_QUERY_KEYS.combosLists,
      });
    },
  });
}
