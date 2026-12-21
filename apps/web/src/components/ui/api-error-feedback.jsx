import { Link, useLocation } from "react-router";
import { useAuthSession } from "../../features/auth/auth-context.jsx";
import { getDefaultHomeForRole } from "../../features/auth/redirect.js";
import {
  buildSafeSignInTarget,
  mapApiErrorToFeedback,
} from "../../lib/api-error.js";
import { SystemFeedbackPage } from "../../pages/system-feedback-page.jsx";
import { Alert } from "./alert.jsx";
import { Button } from "./button.jsx";

const COMPACT_LINK_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";

const COMPACT_PRIMARY_LINK_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--primary)] px-3 py-2 text-sm font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";

/**
 * Reusable safe API error recovery view backed by `mapApiErrorToFeedback` (`SCR-SYS-01`, `SEC-03/08`, `UI-02/04`).
 * @param {{
 *   error: unknown,
 *   onRetry?: (() => void) | null,
 *   compact?: boolean,
 *   role?: "alert" | "status",
 *   backTo?: { to: string, label: string } | null,
 *   title?: string,
 *   description?: string,
 *   focusHeadingOnMount?: boolean,
 *   className?: string,
 * }} props
 */
export function ApiErrorFeedback({
  error,
  onRetry = null,
  compact = false,
  role = undefined,
  backTo = null,
  title = undefined,
  description = undefined,
  focusHeadingOnMount = false,
  className = undefined,
}) {
  const { user } = useAuthSession();
  const location = useLocation();
  const feedback = mapApiErrorToFeedback(error, {
    allowRetry: typeof onRetry === "function",
  });
  const signInTarget =
    feedback.mode === "unauthenticated"
      ? buildSafeSignInTarget(location)
      : "/sign-in";
  const permittedHome = getDefaultHomeForRole(user?.role);

  if (!compact) {
    return (
      <SystemFeedbackPage
        mode={feedback.mode}
        title={title ?? feedback.title}
        description={description ?? feedback.description}
        requestId={feedback.requestId}
        retryAfterSeconds={feedback.retryAfterSeconds}
        onRetry={onRetry}
        signInTarget={signInTarget}
        backTo={backTo}
        focusHeadingOnMount={focusHeadingOnMount}
        className={className}
      />
    );
  }

  return (
    <Alert
      variant={feedback.alertVariant}
      role={role ?? feedback.alertRole}
      title={title ?? feedback.title}
      className={className}
    >
      <p>{description ?? feedback.description}</p>
      {feedback.requestId && (
        <p className="mt-1 text-xs opacity-80">
          Mã yêu cầu: {feedback.requestId}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {feedback.requiresSignIn && (
          <Link to={signInTarget} className={COMPACT_PRIMARY_LINK_CLASS}>
            Đăng nhập
          </Link>
        )}
        {feedback.canRetry && typeof onRetry === "function" && (
          <Button
            type="button"
            variant="outline"
            size="compact"
            onClick={onRetry}
          >
            Thử lại
          </Button>
        )}
        {backTo ? (
          <Link to={backTo.to} className={COMPACT_LINK_CLASS}>
            {backTo.label}
          </Link>
        ) : (
          !feedback.canRetry &&
          !feedback.requiresSignIn && (
            <Link to={permittedHome} className={COMPACT_LINK_CLASS}>
              Về trang được phép
            </Link>
          )
        )}
      </div>
    </Alert>
  );
}
