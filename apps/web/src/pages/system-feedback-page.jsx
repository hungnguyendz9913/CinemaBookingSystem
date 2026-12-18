import { isRouteErrorResponse, Link, useNavigate, useRouteError } from "react-router";
import { useAuthSession } from "../features/auth/auth-context.jsx";
import { getDefaultHomeForRole } from "../features/auth/redirect.js";
import { PublicShell } from "../components/shells/public-shell.jsx";
import { Alert } from "../components/ui/alert.jsx";
import { Badge } from "../components/ui/badge.jsx";
import { Button } from "../components/ui/button.jsx";
import { Card } from "../components/ui/card.jsx";

/**
 * @typedef {"neutral" | "success" | "warning" | "error" | "info"} AlertVariant
 */

/** @type {Record<string, { code: string, badge: string, title: string, description: string, alertVariant: AlertVariant }>} */
const MODE_CONFIG = {
  forbidden: {
    code: "403",
    badge: "AUTH-09 · Không đủ quyền",
    title: "Không có quyền truy cập",
    description:
      "Tài khoản hiện tại không có quyền truy cập trang này. Hệ thống không tự chuyển hướng lặp lại.",
    alertVariant: "warning",
  },
  not_found: {
    code: "404",
    badge: "COMMON-12 · Không tìm thấy",
    title: "Không tìm thấy trang",
    description:
      "Đường dẫn bạn truy cập không tồn tại hoặc nằm ngoài phạm vi được phép xem.",
    alertVariant: "neutral",
  },
  session_rejected: {
    code: "403",
    badge: "AUTH-10 · Phiên bị từ chối",
    title: "Không thể xác minh phiên đăng nhập",
    description:
      "Yêu cầu làm mới phiên đã bị từ chối theo chính sách bảo mật. Vui lòng đăng nhập lại từ trang chính thức.",
    alertVariant: "error",
  },
  server_error: {
    code: "500",
    badge: "COMMON-05 · Lỗi hệ thống",
    title: "Đã xảy ra lỗi hệ thống",
    description:
      "Không thể hoàn tất hiển thị trang lúc này. Vui lòng thử lại hoặc quay về trang được phép.",
    alertVariant: "error",
  },
};

/**
 * Shared SCR-SYS-01 access/not-found/route-error feedback view (SEC-03, SEC-05, SEC-08, UF-11).
 * Never exposes stack traces or internal database/resource details.
 */
export function SystemFeedbackPage({ mode = "not_found" }) {
  const { user, isAuthenticated, logout } = useAuthSession();
  const navigate = useNavigate();
  const cfg = MODE_CONFIG[mode] ?? MODE_CONFIG.not_found;
  const permittedHome = getDefaultHomeForRole(user?.role);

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
            className="text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
          >
            {cfg.title}
          </h1>
          <p className="text-base text-[var(--muted-foreground)]">
            {cfg.description}
          </p>
        </div>

        <Alert variant={cfg.alertVariant} title={`Mã trạng thái ${cfg.code}`}>
          {mode === "session_rejected"
            ? "Tự động làm mới phiên đã dừng để đảm bảo an toàn."
            : "Chọn một điểm đến hợp lệ bên dưới để tiếp tục sử dụng hệ thống."}
        </Alert>

        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          {mode === "session_rejected" ? (
            <Link
              to="/sign-in"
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

          {mode === "server_error" ? (
            <Button
              variant="outline"
              className="w-full sm:w-auto"
              onClick={() => window.location.reload()}
            >
              Thử lại
            </Button>
          ) : (
            <Button
              variant="outline"
              className="w-full sm:w-auto"
              onClick={() => navigate(-1)}
            >
              Quay lại
            </Button>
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
 * React Router v8 contextual ErrorBoundary mapped to SCR-SYS-01 (zero stack trace leakage).
 */
export function SystemErrorBoundary() {
  const error = useRouteError();
  let mode = "server_error";
  if (isRouteErrorResponse(error)) {
    if (error.status === 403) mode = "forbidden";
    else if (error.status === 404) mode = "not_found";
  }

  return (
    <PublicShell>
      <SystemFeedbackPage mode={mode} />
    </PublicShell>
  );
}
