import { Navigate, Outlet, useLocation, useNavigation } from "react-router";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { PublicShell } from "../components/shells/public-shell.jsx";
import { useAuthSession } from "../features/auth/auth-context.jsx";
import {
  resolvePostLoginDestination,
  sanitizeReturnTo,
} from "../features/auth/redirect.js";
import { SystemFeedbackPage } from "../pages/system-feedback-page.jsx";

export function RouteLoadingFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="mx-auto my-12 flex max-w-md flex-col items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-6 text-center"
    >
      <span
        aria-hidden="true"
        className="h-6 w-6 animate-spin rounded-full border-2 border-[var(--primary)] border-t-transparent"
      />
      <p className="text-sm font-medium text-[var(--foreground)]">
        Đang tải nội dung...
      </p>
    </div>
  );
}

/**
 * Route guard enforcing AUTH-07 session check, safe returnTo redirect, AUTH-10 loop break,
 * and AUTH-09 /forbidden role separation (authorization-and-navigation-shells).
 * @param {{ allowedRoles?: readonly string[], children?: import("react").ReactNode }} [props]
 */
export function RequireAuth({ allowedRoles = undefined, children = undefined } = {}) {
  const { status, user, isChecking, lastReason, preserveReturnTo } =
    useAuthSession();
  const location = useLocation();
  const navigation = useNavigation();

  if (isChecking) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="mx-auto my-12 flex max-w-md flex-col items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-6 text-center"
      >
        <span
          aria-hidden="true"
          className="h-6 w-6 animate-spin rounded-full border-2 border-[var(--primary)] border-t-transparent"
        />
        <p className="text-sm font-medium text-[var(--foreground)]">
          Đang kiểm tra phiên đăng nhập...
        </p>
      </div>
    );
  }

  if (status === "error") {
    const feedback = <SystemFeedbackPage mode="session_rejected" />;
    return children ? <PublicShell>{feedback}</PublicShell> : feedback;
  }

  if (status !== "authenticated" || !user) {
    // Allow an explicit navigation to /sign-in (e.g., reauthenticate with returnTo) to finish
    // loading its lazy route chunk without being overwritten by a plain /sign-in redirect.
    if (navigation.location?.pathname === "/sign-in") {
      return <RouteLoadingFallback />;
    }
    if (
      (lastReason === "logout" ||
        lastReason === "logout_failed" ||
        lastReason === "password_changed" ||
        lastReason === "password_reset") &&
      !preserveReturnTo
    ) {
      return <Navigate to="/sign-in" replace />;
    }
    const rawCurrent = `${location.pathname}${location.search}${location.hash}`;
    const safeReturn = sanitizeReturnTo(rawCurrent);
    const target = safeReturn
      ? `/sign-in?returnTo=${encodeURIComponent(safeReturn)}`
      : "/sign-in";
    return <Navigate to={target} replace />;
  }

  if (Array.isArray(allowedRoles) && !allowedRoles.includes(user.role)) {
    return <Navigate to="/forbidden" replace />;
  }

  return children ?? <Outlet />;
}

/**
 * Redirects already-authenticated users away from guest-only entry forms (/sign-in, /register)
 * to a role-permitted destination (sitemap.md §4, session-authentication).
 * @param {{ children?: import("react").ReactNode }} [props]
 */
export function GuestOnlyRoute({ children = undefined } = {}) {
  const { isAuthenticated, user, isChecking } = useAuthSession();
  const location = useLocation();

  if (isChecking) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="mx-auto my-12 flex max-w-md flex-col items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-6 text-center"
      >
        <span
          aria-hidden="true"
          className="h-6 w-6 animate-spin rounded-full border-2 border-[var(--primary)] border-t-transparent"
        />
        <p className="text-sm font-medium text-[var(--foreground)]">
          Đang kiểm tra phiên đăng nhập...
        </p>
      </div>
    );
  }

  if (isAuthenticated && user) {
    const params = new URLSearchParams(location.search);
    const destination = resolvePostLoginDestination(
      params.get("returnTo"),
      user.role,
    );
    return <Navigate to={destination} replace />;
  }

  return children ?? <Outlet />;
}

/**
 * Route guard for public customer booking entry (`SCR-BKG-01`, `M-07`):
 * allows Guest and Customer, blocking Staff/Manager/Admin to `/forbidden`.
 * @param {{ children?: import("react").ReactNode }} [props]
 */
export function PublicBookingRoute({ children = undefined } = {}) {
  const { isAuthenticated, user, isChecking } = useAuthSession();

  if (isChecking) {
    return <RouteLoadingFallback />;
  }

  if (isAuthenticated && user && user.role !== ROLES.CUSTOMER) {
    return <Navigate to="/forbidden" replace />;
  }

  return children ?? <Outlet />;
}
