import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthSession } from "../auth/auth-context.jsx";

export const CHECK_IN_AUDIENCE_QUERY_KEY = "check-in-audience";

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
 * Execute `OPS-11` atomic QR check-in with caller-supplied `Idempotency-Key`
 * and refresh the scoped audience cache after completion.
 * @param {string | undefined} showtimeId
 */
export function useCheckInMutation(showtimeId) {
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
    mutationFn: ({ qrPayload, idempotencyKey }) =>
      authorizedRequest(`/operations/showtimes/${showtimeId}/check-in`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: { qrPayload },
      }),
    onSuccess: () => invalidateAudience(),
    onError: () => invalidateAudience(),
  });
}
