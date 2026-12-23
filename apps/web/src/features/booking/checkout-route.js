import { onlineManager } from "@tanstack/react-query";
import { redirect } from "react-router";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { getRouterBridge } from "../auth/router-bridge.js";

const MAX_CATALOG_ATTEMPTS = 2;
const MAX_CATALOG_PAGES = 50;

export function createOfflineError() {
  return Object.assign(
    new Error("Không có kết nối mạng. Vui lòng kiểm tra kết nối và thử lại."),
    { status: 0, code: "NETWORK_OFFLINE" },
  );
}

/**
 * Resolve authenticated Customer or Guest checkout requester from the auth context.
 * @param {{ user: any, authorizedRequest: (path: string, opts?: any) => Promise<any>, authApi: { requestAuthorized: (path: string, opts?: any, token?: string | null) => Promise<any> } }} auth
 * @returns {(path: string, opts?: any) => Promise<any>}
 */
export function resolveCheckoutRequester(auth) {
  return auth.user
    ? auth.authorizedRequest
    : (path, opts) => auth.authApi.requestAuthorized(path, opts, null);
}

/**
 * Load all pages of active concession options with bounded retry on pagination drift
 * and strict deduplication by combo ID (BKG-03, BR-23, CHECKOUT-10).
 * @param {(path: string, opts?: any) => Promise<any>} request
 * @param {string} path
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ items: Array<{ id: string, name: string, description?: string | null, unitPriceVnd: number }>, complete: boolean }>}
 */
export async function loadConcessionOptions(request, path, signal) {
  if (!onlineManager.isOnline()) throw createOfflineError();

  let lastItems = [];
  for (let attempt = 1; attempt <= MAX_CATALOG_ATTEMPTS; attempt += 1) {
    const byId = new Map();
    let expectedTotal = null;
    let latestTotal = 0;
    let drifted = false;
    let exhausted = false;

    for (let page = 1; page <= MAX_CATALOG_PAGES; page += 1) {
      const result = await request(
        path + "/concession-options?pageSize=100&page=" + page,
        { signal },
      );
      const pageItems = Array.isArray(result?.items) ? result.items : [];
      const pageSize =
        Number.isInteger(result?.pageSize) && result.pageSize > 0
          ? result.pageSize
          : 100;
      const reportedTotal =
        Number.isInteger(result?.totalItems) && result.totalItems >= 0
          ? result.totalItems
          : byId.size + pageItems.length;

      if (expectedTotal === null) {
        expectedTotal = reportedTotal;
      } else if (reportedTotal !== expectedTotal) {
        drifted = true;
      }
      latestTotal = reportedTotal;

      for (const item of pageItems) {
        if (byId.has(item.id)) {
          drifted = true;
        }
        byId.set(item.id, item);
      }

      if (!pageItems.length || page * pageSize >= reportedTotal) {
        exhausted = true;
        break;
      }
    }

    lastItems = Array.from(byId.values());
    const complete = exhausted && !drifted && lastItems.length >= latestTotal;
    if (complete || attempt === MAX_CATALOG_ATTEMPTS) {
      return { items: lastItems, complete };
    }
  }

  return { items: lastItems, complete: false };
}

/**
 * React Router Data Router loader for SCR-BKG-02 & SCR-BKG-03 per system-architecture.md §7.3.
 * Verifies authoritative server booking state via BKG-04 without extending hold deadlines
 * and primes TanStack Query so initial render avoids duplicate GET calls.
 * @param {{ params: { bookingId?: string }, request: Request, cancelOnNavigation?: boolean }} args
 */
export async function checkoutLoader({ params, request, cancelOnNavigation = false }) {
  const bookingId = params.bookingId ?? "";
  const bridge = await getRouterBridge(request.signal);
  await bridge.waitUntilAuthReady(request.signal);
  const auth = bridge.getAuth();

  if (auth.status === "error") {
    return { kind: "session_rejected", bookingId };
  }
  if (auth.user && auth.user.role !== ROLES.CUSTOMER) {
    return redirect("/forbidden");
  }

  const actorKey = auth.user?.id ?? "guest";
  const queryKey = ["checkout", actorKey, bookingId];

  if (!onlineManager.isOnline()) {
    return { kind: "offline", bookingId, actorKey };
  }

  const requester = resolveCheckoutRequester(auth);
  const path = "/bookings/" + encodeURIComponent(bookingId);

  try {
    const data = await bridge.queryClient.fetchQuery({
      queryKey,
      queryFn: async ({ signal }) => {
        if (!onlineManager.isOnline()) throw createOfflineError();
        const readSignal = cancelOnNavigation ? AbortSignal.any([signal, request.signal]) : signal;
        const value = await requester(path, { signal: readSignal });
        readSignal.throwIfAborted();
        return {
          value,
          at: performance.now(),
        };
      },
      retry: false,
      staleTime: 0,
      gcTime: 5_000,
      networkMode: "always",
    });
    const currentAuth = bridge.getAuth();
    const currentActorKey = currentAuth.user?.id ?? "guest";
    if (currentAuth.status === "error" || currentActorKey !== actorKey) {
      bridge.queryClient.removeQueries({ queryKey });
      return {
        kind:
          currentAuth.status === "error" ? "session_rejected" : "stale_actor",
        bookingId,
        actorKey: currentActorKey,
      };
    }
    return {
      kind: "ok",
      bookingId,
      actorKey,
      data,
      fetchedAt: Date.now(),
    };
  } catch (err) {
    if (err?.name === "AbortError" || request.signal.aborted) {
      throw err;
    }
    if (err?.status === 401 || err?.status === 404) {
      bridge.queryClient.removeQueries({ queryKey });
      return redirect("/booking-lookup");
    }
    if (err?.status === 403) {
      bridge.queryClient.removeQueries({ queryKey });
      return {
        kind:
          err?.code === "AUTH_ORIGIN_FORBIDDEN"
            ? "session_rejected"
            : "forbidden",
        bookingId,
        actorKey,
      };
    }
    return {
      kind: "error",
      bookingId,
      actorKey,
      error: {
        status: err?.status ?? 0,
        code: err?.code,
        message: err?.message,
        retryAfterSeconds: err?.retryAfterSeconds,
      },
      errorUpdatedAt: Date.now(),
    };
  }
}

/**
 * React Router Data Router action for BKG-05 (PATCH /checkout) and BKG-06 (POST /checkout-confirmation).
 * Rejects immediately when offline (never queues background mutations across navigation) and updates
 * the TanStack Query booking cache upon authoritative server acceptance.
 * @param {{ params: { bookingId?: string }, request: Request }} args
 */
export async function checkoutAction({ params, request }) {
  const bookingId = params.bookingId ?? "";
  const payload = await request.json();
  const { submissionId, intent, body, idempotencyKey } = payload ?? {};

  if (!onlineManager.isOnline()) {
    return {
      ok: false,
      submissionId,
      intent,
      offline: true,
      completedAt: Date.now(),
    };
  }

  const bridge = await getRouterBridge();
  const auth = bridge.getAuth();

  if (auth.status === "error") {
    return {
      ok: false,
      submissionId,
      intent,
      completedAt: Date.now(),
      error: { status: 403, code: "AUTH_ORIGIN_FORBIDDEN" },
    };
  }
  if (auth.user && auth.user.role !== ROLES.CUSTOMER) {
    return {
      ok: false,
      submissionId,
      intent,
      completedAt: Date.now(),
      error: { status: 403, code: "AUTH_FORBIDDEN" },
    };
  }

  const actorKey = auth.user?.id ?? "guest";
  const queryKey = ["checkout", actorKey, bookingId];
  const requester = resolveCheckoutRequester(auth);
  const path = "/bookings/" + encodeURIComponent(bookingId);
  const isConfirm = intent === "confirm";

  try {
    const next = await requester(
      path + (isConfirm ? "/checkout-confirmation" : "/checkout"),
      {
        method: isConfirm ? "POST" : "PATCH",
        ...(isConfirm && idempotencyKey ? { idempotencyKey } : {}),
        body,
      },
    );
    const currentAuth = bridge.getAuth();
    const currentActorKey = currentAuth.user?.id ?? "guest";
    if (currentAuth.status === "error" || currentActorKey !== actorKey) {
      bridge.queryClient.removeQueries({ queryKey });
      return {
        ok: false,
        submissionId,
        intent,
        staleActor: true,
        completedAt: Date.now(),
      };
    }
    bridge.queryClient.setQueryData(queryKey, {
      value: next,
      at: performance.now(),
    });
    return {
      ok: true,
      submissionId,
      intent,
      booking: next,
      completedAt: Date.now(),
    };
  } catch (err) {
    if ([401, 403, 404].includes(err?.status)) {
      bridge.queryClient.removeQueries({ queryKey });
    }
    return {
      ok: false,
      submissionId,
      intent,
      completedAt: Date.now(),
      error: {
        status: err?.status ?? 0,
        code: err?.code,
        message: err?.message,
        details: err?.details,
        retryAfterSeconds: err?.retryAfterSeconds,
      },
    };
  }
}

/**
 * Prevent React Router from firing blind automatic GET revalidations right after
 * a checkout fetcher action (e.g. during 429 cooldowns or explicit COMMON-13 reconciliation).
 * Route navigations and reloads still execute checkoutLoader normally.
 * @param {{ formMethod?: string, currentUrl: URL, nextUrl: URL, defaultShouldRevalidate: boolean }} args
 */
export function checkoutShouldRevalidate({
  formMethod,
  currentUrl,
  nextUrl,
  defaultShouldRevalidate,
}) {
  if (formMethod) return false;
  if (currentUrl.pathname !== nextUrl.pathname) return true;
  return defaultShouldRevalidate;
}
