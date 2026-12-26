import { useEffect, useState } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { mapAccountApiError } from "./helpers.js";
import { useAuthSession } from "../auth/auth-context.jsx";
import { fetchAccountBookings, fetchAccountProfile } from "./api.js";

const historyPrefix = (userId) => ["account", "bookings", userId ?? "anon"];

export const accountQueryKeys = Object.freeze({
  all: ["account"],
  profile: (userId) => ["account", "profile", userId ?? "anon"],
  historyPrefix,
  bookings: (userId, filters) => [
    ...historyPrefix(userId),
    {
      page: filters.page,
      pageSize: filters.pageSize,
      status: filters.status || "",
      dateFrom: filters.dateFrom || "",
      dateTo: filters.dateTo || "",
    },
  ],
});

// Session-scoped read cooldown state stored in TanStack Query cache (cleared on logout/account switch/re-login).
const idleRead = { seconds: 0, until: 0 };

/** @param {"profile-load" | "bookings-load"} operation @param {string | undefined} userId */
function readGuardKey(operation, userId) {
  return ["account", operation, userId];
}

/**
 * @param {import("@tanstack/react-query").QueryClient} client
 * @param {"profile-load" | "bookings-load"} operation
 * @param {string | undefined} userId
 */
function getActiveReadCooldown(client, operation, userId) {
  if (!userId) return null;
  const state = /** @type {typeof idleRead | undefined} */ (
    client.getQueryData(readGuardKey(operation, userId))
  );
  return state && state.until > Date.now() ? state : null;
}

/**
 * Execute an account read while enforcing any active session-scoped `Retry-After` deadline (`COMMON-11`).
 * @template T
 * @param {{
 *   client: import("@tanstack/react-query").QueryClient,
 *   operation: "profile-load" | "bookings-load",
 *   userId: string | undefined,
 *   captureSession: () => () => boolean,
 *   fetcher: () => Promise<T>,
 * }} params
 * @returns {Promise<T>}
 */
async function runGuardedAccountRead({
  client,
  operation,
  userId,
  captureSession,
  fetcher,
}) {
  const active = getActiveReadCooldown(client, operation, userId);
  if (active) {
    throw {
      status: 429,
      code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
      retryAfterSeconds: active.seconds,
    };
  }
  const isCurrent = captureSession();
  try {
    const result = await fetcher();
    if (isCurrent() && userId) {
      const now = Date.now();
      client.setQueryData(
        readGuardKey(operation, userId),
        /** @param {typeof idleRead | undefined} current */ (current) =>
          current && current.until > now ? current : idleRead,
      );
    }
    return result;
  } catch (err) {
    if (isCurrent() && userId) {
      const mapped = mapAccountApiError(err, operation);
      if (mapped.retryAfterSeconds) {
        const nextUntil = Date.now() + mapped.retryAfterSeconds * 1000;
        client.setQueryData(
          readGuardKey(operation, userId),
          /** @param {typeof idleRead | undefined} current */ (current) =>
            current && current.until >= nextUntil
              ? current
              : {
                  seconds: mapped.retryAfterSeconds,
                  until: nextUntil,
                },
        );
      }
    }
    throw err;
  }
}

/**
 * Direct guarded `ACC-01` read for reconciliation paths outside `useAccountProfileQuery` (e.g., `SCR-ACC-01` confirm screen).
 * @param {{
 *   client: import("@tanstack/react-query").QueryClient,
 *   userId: string | undefined,
 *   captureSession: () => () => boolean,
 *   authorizedRequest: (path: string, options?: Record<string, any>) => Promise<any>,
 * }} params
 */
export function fetchGuardedAccountProfile({
  client,
  userId,
  captureSession,
  authorizedRequest,
}) {
  return runGuardedAccountRead({
    client,
    operation: "profile-load",
    userId,
    captureSession,
    fetcher: () => fetchAccountProfile(authorizedRequest),
  });
}

/**
 * Session-scoped read cooldown guard for `ACC-01` (`profile-load`) and `ACC-03` (`bookings-load`) (`COMMON-11`).
 * Persists across route navigation, filter changes, and reconciliation checks until `Retry-After` expires or session changes.
 * @param {"profile-load" | "bookings-load"} operation
 */
export function useAccountReadGuard(operation) {
  const { user } = useAuthSession();
  const client = useQueryClient();
  const userId = user?.id;
  const queryKey = readGuardKey(operation, userId);
  const { data } = useQuery({
    queryKey,
    queryFn: skipToken,
    initialData: idleRead,
    gcTime: Infinity,
  });
  const { until, seconds } = data;

  useEffect(() => {
    if (!until) return undefined;
    let timer;
    function schedule() {
      const remaining = Math.max(0, until - Date.now());
      timer = setTimeout(() => {
        if (Date.now() < until) {
          schedule();
        } else {
          client.setQueryData(
            readGuardKey(operation, userId),
            /** @param {typeof idleRead | undefined} current */ (current) =>
              current?.until === until ? idleRead : current,
          );
        }
      }, Math.min(remaining, 2147483647));
    }
    schedule();
    return () => clearTimeout(timer);
  }, [client, operation, userId, until]);

  const blocked = until > 0;
  return {
    blocked,
    alert: blocked
      ? mapAccountApiError(
          { status: 429, retryAfterSeconds: seconds },
          operation,
        )
      : null,
    isBlockedNow: () => Boolean(getActiveReadCooldown(client, operation, userId)),
  };
}

/**
 * Query hook for `ACC-01` (`GET /api/v1/account/profile`).
 */
export function useAccountProfileQuery() {
  const { user, isAuthenticated, authorizedRequest, captureSession } =
    useAuthSession();
  const client = useQueryClient();

  return useQuery({
    queryKey: accountQueryKeys.profile(user?.id),
    queryFn: () =>
      runGuardedAccountRead({
        client,
        operation: "profile-load",
        userId: user?.id,
        captureSession,
        fetcher: () => fetchAccountProfile(authorizedRequest),
      }),
    enabled: Boolean(isAuthenticated && user?.id),
    staleTime: 0,
    retry: false,
  });
}

/**
 * Query hook for `ACC-03` (`GET /api/v1/account/bookings`).
 * @param {{ page: number, pageSize: number, status: string, dateFrom: string, dateTo: string, hasInvalidDateRange: boolean }} filters
 */
export function useAccountBookingsQuery(filters) {
  const { user, isAuthenticated, authorizedRequest, captureSession } =
    useAuthSession();
  const client = useQueryClient();

  return useQuery({
    queryKey: accountQueryKeys.bookings(user?.id, filters),
    queryFn: () =>
      runGuardedAccountRead({
        client,
        operation: "bookings-load",
        userId: user?.id,
        captureSession,
        fetcher: () => fetchAccountBookings(authorizedRequest, filters),
      }),
    enabled: Boolean(
      isAuthenticated && user?.id && !filters.hasInvalidDateRange,
    ),
    staleTime: 30_000,
    retry: false,
  });
}

/** @param {string | undefined} expiresAt */
export function useExpired(expiresAt) {
  const [now, setNow] = useState(Date.now);
  const deadline = expiresAt ? Date.parse(expiresAt) : Infinity;
  useEffect(() => {
    if (!Number.isFinite(deadline)) return undefined;
    let timer;
    function schedule() {
      const remaining = Math.max(0, deadline - Date.now());
      timer = setTimeout(() => {
        const current = Date.now();
        if (current < deadline) {
          schedule();
        } else {
          setNow(current);
        }
      }, Math.min(remaining, 2147483647));
    }
    schedule();
    return () => clearTimeout(timer);
  }, [deadline]);
  return deadline <= now;
}

// Session-scoped UI state only. No proofs, credentials or mutation payloads in query keys or data.
const idle = { seconds: 0, until: 0, unknown: false, sending: false };

/** @param {"profile-save" | "email-change" | "email-confirm"} operation */
export function useAccountAction(operation) {
  const { user } = useAuthSession();
  const client = useQueryClient();
  const queryKey = ["account", operation, user?.id];
  const { data } = useQuery({
    queryKey,
    queryFn: skipToken,
    initialData: idle,
    gcTime: Infinity,
  });
  const { until, unknown, sending } = data;

  useEffect(() => {
    if (!until) return;
    let timer;
    function check() {
      const remaining = until - Date.now();
      if (remaining > 0) {
        timer = setTimeout(check, Math.min(remaining, 2147483647));
      } else {
        const key = ["account", operation, user?.id];
        client.setQueryData(
          key,
          /** @param {typeof idle | undefined} current */ (current) =>
            current?.until === until ? { ...current, until: 0 } : current,
        );
      }
    }
    check();
    return () => clearTimeout(timer);
  }, [client, operation, user?.id, until]);

  return {
    blocked: until > 0,
    alert: unknown
      ? mapAccountApiError({ status: 503 }, operation)
      : until
        ? mapAccountApiError(
            { status: 429, retryAfterSeconds: data.seconds },
            operation,
          )
        : null,
    sending,
    begin() {
      const current =
        /** @type {typeof idle | undefined} */ (
          client.getQueryData(queryKey)
        ) ?? idle;
      if (current.sending || current.unknown || current.until > Date.now())
        return false;
      // Both writes update ACC-01. Check the cache synchronously, even before
      // React renders the disabled state of the other form.
      if (operation !== "email-confirm") {
        const other =
          operation === "profile-save" ? "email-change" : "profile-save";
        const peer = /** @type {typeof idle | undefined} */ (
          client.getQueryData(["account", other, user?.id])
        );
        if (peer?.sending) return false;
      }
      client.setQueryData(queryKey, { ...idle, sending: true });
      return true;
    },
    finish({ retryAfterSeconds = 0, unknownOutcome = false } = {}) {
      client.setQueryData(queryKey, {
        seconds: retryAfterSeconds,
        until: retryAfterSeconds ? Date.now() + retryAfterSeconds * 1000 : 0,
        unknown: unknownOutcome,
        sending: false,
      });
    },
  };
}
