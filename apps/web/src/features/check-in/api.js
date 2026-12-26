import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../auth/api.js";
import { useAuthSession } from "../auth/auth-context.jsx";

export const CHECK_IN_AUDIENCE_QUERY_KEY = "check-in-audience";
export const CHECK_IN_REQUEST_TIMEOUT_MS = 10_000;

/**
 * Build the scoped query string for `OPS-10` audience list reads.
 * @param {{ page?: number, pageSize?: number, status?: string, q?: string }} filters
 */
export function buildAudienceQueryPath(showtimeId, filters = {}) {
  const params = new URLSearchParams();
  params.set("page", String(filters.page ?? 1));
  params.set("pageSize", String(filters.pageSize ?? 20));
  if (filters.status) {
    params.set("status", filters.status);
  }
  const trimmedQ = typeof filters.q === "string" ? filters.q.trim() : "";
  if (trimmedQ) {
    params.set("q", trimmedQ);
  }
  return `/operations/showtimes/${showtimeId}/audience?${params.toString()}`;
}

/**
 * Query scoped showtime audience tickets (`OPS-10`) keyed by session identity and cluster.
 * @param {string | undefined} showtimeId
 * @param {{ page: number, pageSize: number, status?: string, q?: string }} filters
 * @param {{ enabled?: boolean }} [options]
 */
export function useAudienceQuery(showtimeId, filters, { enabled = true } = {}) {
  const { user, authorizedRequest } = useAuthSession();
  const path = showtimeId ? buildAudienceQueryPath(showtimeId, filters) : "";

  return useQuery({
    queryKey: [
      CHECK_IN_AUDIENCE_QUERY_KEY,
      user?.id,
      user?.role,
      user?.cinemaClusterId,
      showtimeId,
      filters.page,
      filters.pageSize,
      filters.status ?? "",
      filters.q ?? "",
    ],
    queryFn: ({ signal }) => authorizedRequest(path, { signal }),
    enabled: enabled && Boolean(user && showtimeId),
    retry: false,
  });
}

/**
 * Execute `OPS-11` atomic QR check-in with caller-supplied `Idempotency-Key`,
 * a bounded `AbortController` deadline, and scoped audience cache refresh.
 * @param {string | undefined} showtimeId
 * @param {{ timeoutMs?: number }} [options]
 */
export function useCheckInMutation(
  showtimeId,
  { timeoutMs = CHECK_IN_REQUEST_TIMEOUT_MS } = {},
) {
  const { user, authorizedRequest } = useAuthSession();
  const queryClient = useQueryClient();

  const invalidateAudience = () =>
    queryClient.invalidateQueries({
      queryKey: [
        CHECK_IN_AUDIENCE_QUERY_KEY,
        user?.id,
        user?.role,
        user?.cinemaClusterId,
        showtimeId,
      ],
    });

  return useMutation({
    /** @param {{ qrPayload: string, idempotencyKey: string }} vars */
    mutationFn: async ({ qrPayload, idempotencyKey }) => {
      const controller = new AbortController();
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let timerId;
      const requestPromise = authorizedRequest(
        `/operations/showtimes/${showtimeId}/check-in`,
        {
          method: "POST",
          idempotencyKey,
          body: { qrPayload },
          signal: controller.signal,
        },
      );
      // Prevent unhandled rejections if the aborted fetch settles after timeoutPromise wins.
      requestPromise.catch(() => {});

      const timeoutPromise = new Promise((_, reject) => {
        timerId = setTimeout(() => {
          controller.abort();
          reject(
            new ApiError({
              status: 408,
              code: "REQUEST_TIMEOUT",
              message:
                "Yêu cầu soát vé quá thời gian chờ. Vui lòng kiểm tra lại trạng thái.",
            }),
          );
        }, timeoutMs);
      });

      try {
        return await Promise.race([requestPromise, timeoutPromise]);
      } finally {
        clearTimeout(timerId);
      }
    },
    onSuccess: () => invalidateAudience(),
    onError: () => invalidateAudience(),
  });
}
