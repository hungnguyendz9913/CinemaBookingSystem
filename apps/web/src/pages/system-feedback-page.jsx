import { lazy, Suspense } from "react";
import {
  isRouteErrorResponse,
  Link,
  useLocation,
  useNavigate,
  useRouteError,
} from "react-router";
import { ROLES } from "@cinema-booking-system/shared/contracts";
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

/**
 * @typedef {"neutral" | "success" | "warning" | "error" | "info"} AlertVariant
 */

/** @type {Record<string, { code: string, badge: string, title: string, description: string, alertVariant: AlertVariant, alertRole: "alert" | "status" }>} */
const MODE_CONFIG = {
  unauthenticated: {
    code: "401",
    badge: "AUTH-08 · Cần đăng nhập",
    title: "Phiên đăng nhập đã hết hạn hoặc chưa xác thực",
    description:
      "Vui lòng đăng nhập lại để tiếp tục truy cập nội dung và thao tác được bảo vệ.",
    alertVariant: "warning",
    alertRole: "alert",
  },
  forbidden: {
    code: "403",
    badge: "AUTH-09 · Không đủ quyền",
    title: "Không có quyền truy cập",
    description:
      "Tài khoản hiện tại không có quyền truy cập trang này. Hệ thống không tự chuyển hướng lặp lại.",
    alertVariant: "warning",
    alertRole: "alert",
  },
  not_found: {
    code: "404",
    badge: "COMMON-12 · Không tìm thấy",
    title: "Không tìm thấy trang hoặc tài nguyên",
    description:
      "Đường dẫn hoặc tài nguyên bạn truy cập không tồn tại hoặc nằm ngoài phạm vi được phép xem.",
    alertVariant: "neutral",
    alertRole: "status",
  },
  session_rejected: {
    code: "403",
    badge: "AUTH-10 · Phiên bị từ chối",
    title: "Không thể xác minh phiên đăng nhập",
    description:
      "Yêu cầu làm mới phiên đã bị từ chối theo chính sách bảo mật. Vui lòng đăng nhập lại từ trang chính thức.",
    alertVariant: "error",
    alertRole: "alert",
  },
  rate_limited: {
    code: "429",
    badge: "COMMON-11 · Tạm giới hạn",
    title: "Tạm thời giới hạn thao tác",
    description:
      "Bạn đã gửi quá nhiều yêu cầu trong thời gian ngắn. Vui lòng chờ một lúc trước khi thử lại.",
    alertVariant: "warning",
    alertRole: "status",
  },
  server_error: {
    code: "500",
    badge: "COMMON-05 · Lỗi hệ thống",
    title: "Đã xảy ra lỗi hệ thống",
    description:
      "Không thể hoàn tất hiển thị trang lúc này. Vui lòng thử lại hoặc quay về trang được phép.",
    alertVariant: "error",
    alertRole: "alert",
  },
};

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
} = {}) {
  const { user, isAuthenticated, logout } = useAuthSession();
  const navigate = useNavigate();
  const location = useLocation();
  const cfg = MODE_CONFIG[mode] ?? MODE_CONFIG.not_found;
  const permittedHome = getDefaultHomeForRole(user?.role);
  const safeRequestId = sanitizeRequestId(requestId);
  const resolvedSignInTarget =
    signInTarget ??
    (mode === "unauthenticated" ? buildSafeSignInTarget(location) : "/sign-in");
  const resolvedDescription =
    description ??
    (mode === "rate_limited" &&
    typeof retryAfterSeconds === "number" &&
    retryAfterSeconds > 0
      ? `Bạn đã gửi quá nhiều yêu cầu trong thời gian ngắn. Vui lòng chờ ${retryAfterSeconds} giây trước khi thử lại.`
      : cfg.description);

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
    navigate(permittedHome, { replace: true });
  }

  function handleRetry() {
    if (typeof onRetry === "function") {
      onRetry();
      return;
    }
    window.location.reload();
  }

  const requiresSignIn =
    mode === "unauthenticated" || mode === "session_rejected";
  const showRetryAction = mode === "server_error" || mode === "rate_limited";

  return (
    <section
      aria-labelledby="sys-feedback-heading"
      className="mx-auto my-6 max-w-xl"
    >
      <Card className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={cfg.alertVariant === "error" ? "error" : "warning"}>
            {cfg.badge}
          </Badge>
        </div>

        <div className="space-y-2">
          <h1
            id="sys-feedback-heading"
            tabIndex={-1}
            className="text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
          >
            {title ?? cfg.title}
          </h1>
          <p className="text-base text-[var(--muted-foreground)]">
            {resolvedDescription}
          </p>
        </div>

        <Alert
          variant={cfg.alertVariant}
          role={cfg.alertRole}
          title={`Mã trạng thái ${cfg.code}`}
        >
          <p>
            {mode === "session_rejected"
              ? "Tự động làm mới phiên đã dừng để đảm bảo an toàn."
              : mode === "unauthenticated"
                ? "Hãy đăng nhập để tiếp tục tại điểm đến hợp lệ."
                : "Chọn một điểm đến hợp lệ bên dưới để tiếp tục sử dụng hệ thống."}
          </p>
          {safeRequestId && (
            <p className="mt-1 text-xs opacity-80">Mã yêu cầu: {safeRequestId}</p>
          )}
        </Alert>

        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          {requiresSignIn ? (
            <Link
              to={resolvedSignInTarget}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] sm:w-auto"
            >
              Đăng nhập
            </Link>
          ) : (
            <Link
              to={permittedHome}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] sm:w-auto"
            >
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

          {requiresSignIn && (
            <Link
              to={permittedHome}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card)] px-4 py-2.5 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] sm:w-auto"
            >
              Về trang chủ
            </Link>
          )}

          {mode === "forbidden" && (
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
