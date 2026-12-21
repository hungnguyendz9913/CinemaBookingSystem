import { lazy, Suspense, useEffect, useRef } from "react";
import {
  isRouteErrorResponse,
  Link,
  useLocation,
  useNavigate,
  useRouteError,
} from "react-router";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { useAuthSession } from "../features/auth/auth-context.jsx";
import { getDefaultHomeForRole } from "../features/auth/redirect.js";
import {
  buildSafeSignInTarget,
  canSafelyGoBack,
  mapApiErrorToFeedback,
  sanitizeRequestId,
} from "../lib/api-error.js";
import { PublicShell } from "../components/shells/public-shell.jsx";
import { Alert } from "../components/ui/alert.jsx";
import { Badge } from "../components/ui/badge.jsx";
import { Button } from "../components/ui/button.jsx";
import { Card } from "../components/ui/card.jsx";
import { cn } from "../lib/cn.js";

const LazyOpsAdminShell = lazy(() =>
  import("../components/shells/ops-admin-shell.jsx").then((mod) => ({
    default: mod.OpsAdminShell,
  })),
);

const OPERATIONAL_ROLE_SET = new Set([
  ROLES.STAFF,
  ROLES.MANAGER,
  ROLES.ADMIN,
]);

const MODE_SEED_ERRORS = {
  unauthenticated: { status: 401, code: ERROR_CODES.AUTH_UNAUTHORIZED },
  forbidden: { status: 403, code: ERROR_CODES.AUTH_FORBIDDEN },
  session_rejected: { status: 403, code: ERROR_CODES.AUTH_ORIGIN_FORBIDDEN },
  not_found: { status: 404, code: ERROR_CODES.RESOURCE_NOT_FOUND },
  rate_limited: { status: 429, code: ERROR_CODES.RATE_LIMIT_EXCEEDED },
  server_error: { status: 500, code: ERROR_CODES.INTERNAL_ERROR },
};

const primaryLinkClass =
  "inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:w-auto";

const outlineLinkClass =
  "inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card)] px-4 py-2.5 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:w-auto";

function ShellSuspenseFallback() {
  return (
    <PublicShell>
      <div
        role="status"
        aria-live="polite"
        className="mx-auto my-12 flex max-w-md flex-col items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-6 text-center"
      >
        <p className="text-sm font-medium text-[var(--foreground)]">
          Đang tải nội dung...
        </p>
      </div>
    </PublicShell>
  );
}

/**
 * Shared SCR-SYS-01 access/not-found/route-error feedback view (SEC-03, SEC-05, SEC-08, UF-11).
 * Never exposes stack traces or internal database/resource details.
 * @param {{
 *   mode?: string,
 *   title?: string,
 *   description?: string,
 *   requestId?: string | null,
 *   retryAfterSeconds?: number | null,
 *   onRetry?: (() => void) | null,
 *   signInTarget?: string,
 *   backTo?: { to: string, label: string } | null,
 *   focusHeadingOnMount?: boolean,
 *   className?: string,
 * }} [props]
 */
export function SystemFeedbackPage({
  mode = "not_found",
  title = undefined,
  description = undefined,
  requestId = null,
  retryAfterSeconds = null,
  onRetry = null,
  signInTarget = undefined,
  backTo = null,
  focusHeadingOnMount = true,
  className = undefined,
} = {}) {
  const { user, isAuthenticated, logout } = useAuthSession();
  const navigate = useNavigate();
  const location = useLocation();
  const headingRef = useRef(/** @type {HTMLHeadingElement | null} */ (null));

  const seed =
    MODE_SEED_ERRORS[mode] ?? MODE_SEED_ERRORS.not_found;
  const descriptor = mapApiErrorToFeedback({
    ...seed,
    requestId,
    retryAfterSeconds,
  });

  const permittedHome = getDefaultHomeForRole(user?.role);
  const safeRequestId = sanitizeRequestId(requestId);
  const resolvedSignInTarget =
    signInTarget ??
    (descriptor.mode === "unauthenticated"
      ? buildSafeSignInTarget(location)
      : "/sign-in");

  useEffect(() => {
    if (focusHeadingOnMount) {
      headingRef.current?.focus();
    }
  }, [focusHeadingOnMount, descriptor.mode]);

  async function handleSwitchAccount() {
    if (isAuthenticated) {
      try {
        await logout();
      } catch {
        // Navigate to /sign-in where `logout_failed` warning and retry action are displayed explicitly.
      }
    }
    navigate("/sign-in", { replace: true });
  }

  function handleSafeBack() {
    if (canSafelyGoBack()) {
      navigate(-1);
      return;
    }
    navigate(backTo?.to ?? permittedHome, { replace: true });
  }

  function handleRetry() {
    if (typeof onRetry === "function") {
      onRetry();
      return;
    }
    window.location.reload();
  }

  const showRetryAction =
    descriptor.mode === "server_error" || descriptor.mode === "rate_limited";

  return (
    <section
      aria-labelledby="sys-feedback-heading"
      className={cn("mx-auto my-6 max-w-xl", className)}
    >
      <Card className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant={descriptor.alertVariant === "error" ? "error" : "warning"}
          >
            {descriptor.badge}
          </Badge>
        </div>

        <div className="space-y-2">
          <h1
            ref={headingRef}
            id="sys-feedback-heading"
            tabIndex={-1}
            className="text-[28px] font-bold leading-tight text-[var(--foreground)] focus:outline-none md:text-[32px]"
          >
            {title ?? descriptor.title}
          </h1>
          <p className="text-base text-[var(--muted-foreground)]">
            {description ?? descriptor.description}
          </p>
        </div>

        <Alert
          variant={descriptor.alertVariant}
          role={descriptor.alertRole}
          title={`Mã trạng thái ${descriptor.status}`}
        >
          <p>
            {descriptor.mode === "session_rejected"
              ? "Tự động làm mới phiên đã dừng để đảm bảo an toàn."
              : descriptor.mode === "unauthenticated"
                ? "Hãy đăng nhập để tiếp tục tại điểm đến hợp lệ."
                : "Chọn một điểm đến hợp lệ bên dưới để tiếp tục sử dụng hệ thống."}
          </p>
          {safeRequestId && (
            <p className="mt-1 text-xs opacity-80">Mã yêu cầu: {safeRequestId}</p>
          )}
        </Alert>

        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          {descriptor.requiresSignIn ? (
            <Link to={resolvedSignInTarget} className={primaryLinkClass}>
              Đăng nhập
            </Link>
          ) : backTo ? (
            <Link to={backTo.to} className={primaryLinkClass}>
              {backTo.label}
            </Link>
          ) : (
            <Link to={permittedHome} className={primaryLinkClass}>
              Về trang được phép
            </Link>
          )}

          {showRetryAction ? (
            <Button
              variant="outline"
              className="w-full sm:w-auto"
              onClick={handleRetry}
            >
              Thử lại
            </Button>
          ) : (
            <Button
              variant="outline"
              className="w-full sm:w-auto"
              onClick={handleSafeBack}
            >
              Quay lại
            </Button>
          )}

          {descriptor.requiresSignIn && (
            <Link to={backTo?.to ?? permittedHome} className={outlineLinkClass}>
              {backTo?.label ?? "Về trang chủ"}
            </Link>
          )}

          {descriptor.mode === "forbidden" && (
            <Button
              variant="ghost"
              className="w-full sm:w-auto"
              onClick={handleSwitchAccount}
            >
              Đăng nhập tài khoản khác
            </Button>
          )}
        </div>
      </Card>
    </section>
  );
}

/**
 * Render `/forbidden` inside the caller's active shell (`OpsAdminShell` for operational roles, `PublicShell` otherwise).
 */
export function ForbiddenRoute() {
  const { user, isAuthenticated, isChecking } = useAuthSession();

  if (isChecking) {
    return <ShellSuspenseFallback />;
  }

  if (isAuthenticated && user && OPERATIONAL_ROLE_SET.has(user.role)) {
    return (
      <Suspense fallback={<ShellSuspenseFallback />}>
        <LazyOpsAdminShell>
          <SystemFeedbackPage mode="forbidden" />
        </LazyOpsAdminShell>
      </Suspense>
    );
  }

  return (
    <PublicShell>
      <SystemFeedbackPage mode="forbidden" />
    </PublicShell>
  );
}

/**
 * @param {unknown} error
 * @param {{ pathname?: string, search?: string, hash?: string }} location
 */
function buildRouteFeedback(error, location) {
  const normalizedInput = isRouteErrorResponse(error)
    ? { status: error.status, data: error.data }
    : error;
  const feedback = mapApiErrorToFeedback(normalizedInput);
  return {
    feedback,
    signInTarget:
      feedback.mode === "unauthenticated"
        ? buildSafeSignInTarget(location)
        : "/sign-in",
  };
}

/**
 * React Router v8 contextual ErrorBoundary for public routes (`PublicShell`, zero stack trace leakage).
 */
export function PublicErrorBoundary() {
  const error = useRouteError();
  const location = useLocation();
  const { feedback, signInTarget } = buildRouteFeedback(error, location);

  return (
    <PublicShell>
      <SystemFeedbackPage
        mode={feedback.mode}
        title={feedback.title}
        description={feedback.description}
        requestId={feedback.requestId}
        retryAfterSeconds={feedback.retryAfterSeconds}
        signInTarget={signInTarget}
      />
    </PublicShell>
  );
}

/**
 * Shell-aware ErrorBoundary for `/operations/*` and `/admin/*` preserving `OpsAdminShell`
 * for authenticated operational callers while falling back to `PublicShell` on auth/session failures.
 */
export function OperationalErrorBoundary() {
  const error = useRouteError();
  const location = useLocation();
  const { user, isAuthenticated } = useAuthSession();
  const { feedback, signInTarget } = buildRouteFeedback(error, location);

  const canUseOpsShell =
    isAuthenticated &&
    user &&
    OPERATIONAL_ROLE_SET.has(user.role) &&
    feedback.mode !== "unauthenticated" &&
    feedback.mode !== "session_rejected";

  const content = (
    <SystemFeedbackPage
      mode={feedback.mode}
      title={feedback.title}
      description={feedback.description}
      requestId={feedback.requestId}
      retryAfterSeconds={feedback.retryAfterSeconds}
      signInTarget={signInTarget}
    />
  );

  if (canUseOpsShell) {
    return (
      <Suspense fallback={<ShellSuspenseFallback />}>
        <LazyOpsAdminShell>{content}</LazyOpsAdminShell>
      </Suspense>
    );
  }

  return <PublicShell>{content}</PublicShell>;
}

/**
 * Backwards-compatible alias for PublicErrorBoundary.
 */
export const SystemErrorBoundary = PublicErrorBoundary;
