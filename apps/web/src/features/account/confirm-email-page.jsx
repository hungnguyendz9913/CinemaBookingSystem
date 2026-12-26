import { CheckCircle2, Clock, MailCheck, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Navigate, useLocation } from "react-router";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { Alert } from "../../components/ui/alert.jsx";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { useAuthSession } from "../auth/auth-context.jsx";
import { useQueryClient } from "@tanstack/react-query";
import {
  accountQueryKeys,
  fetchGuardedAccountProfile,
  useAccountAction,
  useAccountReadGuard,
  useExpired,
} from "./queries.js";
import { confirmAccountEmailChange } from "./api.js";
import { formatBookingShowtime, mapAccountApiError } from "./helpers.js";
import {
  captureEmailChangeProofFromLocation,
  clearPendingEmailChangeProof,
  getPendingEmailChangeProof,
} from "./proof-store.js";

/**
 * `/account/confirm-email` — Dual-mailbox email-change proof redemption (`SCR-ACC-01`, `BR-111`, `AUTH-12`).
 * - Captures `#proof=` strictly in module RAM and strips URL fragment immediately.
 * - Sets `<meta name="referrer" content="no-referrer">` while mounted.
 * - Redirects signed-out visitors to `/sign-in?returnTo=%2Faccount%2Fconfirm-email` WITHOUT the fragment.
 * - Never auto-consumes proof on GET; requires explicit user confirmation click.
 * - On 2nd confirmation (`status === "completed"`), clears private session & cache and prompts sign-in with new email.
 */
export function ConfirmEmailChangePage() {
  const location = useLocation();
  const {
    isChecking,
    isAuthenticated,
    user,
    authorizedRequest,
    captureSession,
    endSessionAfterCredentialChange,
  } = useAuthSession();

  const [proof, setProof] = useState(() =>
    captureEmailChangeProofFromLocation(location.hash),
  );
  const [phase, setPhase] = useState(
    /** @type {"ready" | "pending_other" | "completed" | "rejected"} */ (
      proof ? "ready" : "rejected"
    ),
  );
  const [progress, setProgress] = useState(/** @type {any} */ (null));
  const queryClient = useQueryClient();
  const retry = useAccountAction("email-confirm");
  const profileRead = useAccountReadGuard("profile-load");
  const expired = useExpired(progress?.expiresAt);
  const [submitting, setSubmitting] = useState(false);
  const [localAlert, setAlertState] = useState(/** @type {any} */ (null));

  const alertState = localAlert ?? retry.alert;

  // A cross-tab sign-in must not inherit a previous customer's link or success screen.
  const [owner, setOwner] = useState(user?.id);
  if (user?.id && user.id !== owner) {
    setOwner(user.id);
    if (owner) {
      setProof(null);
      setProgress(null);
      setAlertState(null);
      setSubmitting(false);
      setPhase("rejected");
    }
  }

  // Enforce strict `no-referrer` while on the proof confirmation screen
  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    let meta = document.querySelector('meta[name="referrer"]');
    const created = !meta;
    const prevContent = meta?.getAttribute("content") ?? null;
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "referrer");
      document.head.appendChild(meta);
    }
    meta.setAttribute("content", "no-referrer");
    return () => {
      if (created && meta?.parentNode) {
        meta.parentNode.removeChild(meta);
      } else if (meta) {
        if (prevContent === null) meta.removeAttribute("content");
        else meta.setAttribute("content", prevContent);
      }
    };
  }, []);

  // Re-absorb any hash fragment arriving while mounted (e.g., opening the second mailbox link in the same tab)
  useEffect(() => {
    const syncProof = () => {
      const captured = captureEmailChangeProofFromLocation(location.hash);
      if (captured) {
        setProof(captured);
        setPhase((prev) => (prev === "completed" ? prev : "ready"));
        setAlertState(null);
      } else {
        const inMemory = getPendingEmailChangeProof();
        if (inMemory) {
          setProof(inMemory);
          setPhase((prev) => (prev === "completed" ? prev : "ready"));
        }
      }
    };

    syncProof();
    if (typeof window === "undefined") return undefined;
    window.addEventListener("hashchange", syncProof);
    return () => window.removeEventListener("hashchange", syncProof);
  }, [location.hash]);

  // Non-Customer authenticated roles are not permitted to redeem Customer email-change proofs
  const isNonCustomer = Boolean(
    isAuthenticated && user && user.role !== ROLES.CUSTOMER,
  );
  useEffect(() => {
    if (isNonCustomer) {
      clearPendingEmailChangeProof();
    }
  }, [isNonCustomer]);

  if (phase !== "completed") {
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

    if (!isAuthenticated || !user) {
      return (
        <Navigate
          to={`/sign-in?returnTo=${encodeURIComponent("/account/confirm-email")}`}
          replace
        />
      );
    }

    if (isNonCustomer) {
      return <Navigate to="/forbidden" replace />;
    }
  }

  async function checkConfirmation() {
    if (submitting || profileRead.isBlockedNow()) return;
    const isCurrent = captureSession();
    setSubmitting(true);
    try {
      const profile = await fetchGuardedAccountProfile({
        client: queryClient,
        userId: user?.id,
        captureSession,
        authorizedRequest,
      });
      if (!isCurrent() || proof !== getPendingEmailChangeProof()) return;
      retry.finish();
      queryClient.setQueryData(accountQueryKeys.profile(user?.id), profile);
      const pending = profile.pendingEmailChange;
      if (!pending || pending.confirmed.current || pending.confirmed.proposed) {
        clearPendingEmailChangeProof();
        setProof(null);
        setAlertState(null);
        setProgress(pending);
        setPhase(pending ? "pending_other" : "rejected");
      } else {
        setAlertState(null);
      }
    } catch {
      // Keep the unknown outcome and block further POSTs until a fresh read succeeds.
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirm() {
    if (retry.blocked || submitting || alertState?.unknownOutcome) return;
    const activeProof = proof ?? getPendingEmailChangeProof();
    if (!activeProof) {
      setPhase("rejected");
      return;
    }

    if (!retry.begin()) return;
    const isCurrent = captureSession();
    setAlertState(null);
    try {
      const result = await confirmAccountEmailChange(authorizedRequest, {
        proof: activeProof,
      });
      if (!isCurrent()) return;
      retry.finish();
      if (
        activeProof !== getPendingEmailChangeProof() &&
        result?.status !== "completed"
      )
        return;
      clearPendingEmailChangeProof();
      setProof(null);
      setProgress(result);

      if (result?.status === "completed") {
        setPhase("completed");
        endSessionAfterCredentialChange("email_changed");
      } else {
        void queryClient.invalidateQueries({
          queryKey: accountQueryKeys.profile(user?.id),
        });
        setPhase("pending_other");
      }
    } catch (err) {
      if (!isCurrent()) return;
      const mapped = mapAccountApiError(err, "email-confirm");
      retry.finish(mapped);
      if (activeProof !== getPendingEmailChangeProof()) return;
      if (
        err?.code === ERROR_CODES.AUTH_VERIFICATION_INVALID ||
        err?.code === ERROR_CODES.CONFLICT ||
        err?.status === 409 ||
        err?.status === 403
      ) {
        clearPendingEmailChangeProof();
        setProof(null);
        setPhase("rejected");
        setAlertState(mapped);
      } else {
        // Keep RAM proof on transient 429 or COMMON-13 unknown outcome
        setAlertState(
          mapped.unknownOutcome || mapped.retryAfterSeconds ? null : mapped,
        );
      }
    }
  }

  return (
    <section
      aria-labelledby="confirm-email-heading"
      className="mx-auto my-6 w-full max-w-md sm:my-10"
    >
      <Card className="space-y-5 text-center">
        {phase === "completed" && (
          <>
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--success-bg)] text-[var(--success-fg)]">
              <MailCheck aria-hidden="true" className="h-6 w-6" />
            </div>
            <div className="space-y-2">
              <h1
                id="confirm-email-heading"
                className="text-2xl font-bold text-[var(--foreground)]"
              >
                Đổi email thành công
              </h1>
              <p className="text-sm text-[var(--muted-foreground)]">
                Cả hai hộp thư đã được xác nhận. Địa chỉ email mới đã được kích
                hoạt và toàn bộ phiên đăng nhập cũ đã kết thúc để bảo mật tài
                khoản.
              </p>
            </div>
            <Alert
              variant="success"
              title="Vui lòng đăng nhập lại"
              className="text-left"
            >
              Sử dụng địa chỉ email mới cùng mật khẩu hiện tại của bạn để tiếp
              tục sử dụng hệ thống.
            </Alert>
            <Link
              to="/sign-in"
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              Đăng nhập bằng email mới
            </Link>
          </>
        )}

        {phase === "pending_other" && !expired && progress && (
          <>
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--info-bg)] text-[var(--info-fg)]">
              <CheckCircle2 aria-hidden="true" className="h-6 w-6" />
            </div>
            <div className="space-y-2">
              <h1
                id="confirm-email-heading"
                className="text-2xl font-bold text-[var(--foreground)]"
              >
                Đã xác nhận 1 trong 2 hộp thư
              </h1>
              <p className="text-sm text-[var(--muted-foreground)]">
                Vui lòng mở liên kết xác nhận trong{" "}
                <strong className="font-semibold text-[var(--foreground)]">
                  {progress.confirmed?.current
                    ? "hộp thư mới"
                    : "hộp thư hiện tại"}
                </strong>{" "}
                để hoàn tất đổi email. Email hiện tại vẫn hoạt động cho đến khi
                cả hai hộp thư được xác nhận.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Badge
                variant={progress.confirmed?.current ? "success" : "warning"}
              >
                {progress.confirmed?.current ? (
                  <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
                ) : (
                  <Clock aria-hidden="true" className="h-3.5 w-3.5" />
                )}
                Hộp thư hiện tại:{" "}
                {progress.confirmed?.current ? "Đã xác nhận" : "Chờ xác nhận"}
              </Badge>
              <Badge
                variant={progress.confirmed?.proposed ? "success" : "warning"}
              >
                {progress.confirmed?.proposed ? (
                  <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
                ) : (
                  <Clock aria-hidden="true" className="h-3.5 w-3.5" />
                )}
                Hộp thư mới:{" "}
                {progress.confirmed?.proposed ? "Đã xác nhận" : "Chờ xác nhận"}
              </Badge>
            </div>
            {progress.expiresAt && (
              <p className="text-xs text-[var(--muted-foreground)]">
                Hạn xác nhận còn lại đến:{" "}
                <strong className="font-semibold text-[var(--foreground)]">
                  {formatBookingShowtime(progress.expiresAt)}
                </strong>
              </p>
            )}
            <Link
              to="/account/profile"
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              Quay lại hồ sơ cá nhân
            </Link>
          </>
        )}

        {(phase === "rejected" || (phase === "pending_other" && expired)) && (
          <>
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--error-bg)] text-[var(--error-fg)]">
              <ShieldAlert aria-hidden="true" className="h-6 w-6" />
            </div>
            <div className="space-y-2">
              <h1
                id="confirm-email-heading"
                className="text-2xl font-bold text-[var(--foreground)]"
              >
                {alertState?.title ?? "Liên kết xác nhận không hợp lệ"}
              </h1>
              <p className="text-sm text-[var(--muted-foreground)]">
                {alertState?.message ??
                  "Liên kết xác nhận đổi email này không hợp lệ, đã được sử dụng, đã bị thay thế hoặc đã hết hạn. Địa chỉ email tài khoản chưa thay đổi."}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--muted)] px-4 py-3 text-left text-xs text-[var(--muted-foreground)]">
              Bạn có thể kiểm tra lại trạng thái yêu cầu hoặc gửi yêu cầu đổi
              email mới tại trang hồ sơ cá nhân.
            </div>
            <div className="flex flex-col gap-2.5">
              <Link
                to="/account/profile"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
              >
                Về trang hồ sơ cá nhân
              </Link>
              <Link
                to="/"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-lg text-sm font-semibold text-[var(--primary)] underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
              >
                Quay lại trang khám phá phim
              </Link>
            </div>
          </>
        )}

        {phase === "ready" && (
          <>
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--info-bg)] text-[var(--info-fg)]">
              <MailCheck aria-hidden="true" className="h-6 w-6" />
            </div>
            <div className="space-y-2">
              <h1
                id="confirm-email-heading"
                className="text-2xl font-bold text-[var(--foreground)]"
              >
                Xác nhận thay đổi email
              </h1>
              <p className="text-sm text-[var(--muted-foreground)]">
                Nhấn nút bên dưới để xác nhận liên kết hộp thư cho tài khoản{" "}
                <strong className="font-semibold text-[var(--foreground)]">
                  {user?.email}
                </strong>
                . Liên kết chỉ sử dụng một lần và yêu cầu xác nhận đủ cả hai hộp
                thư để hoàn tất.
              </p>
            </div>

            {alertState && (
              <Alert
                variant={alertState.variant}
                title={alertState.title}
                className="text-left"
              >
                {alertState.message}
              </Alert>
            )}

            {alertState?.unknownOutcome && profileRead.alert && (
              <Alert
                variant={profileRead.alert.variant}
                title={profileRead.alert.title}
                className="text-left"
              >
                {profileRead.alert.message}
              </Alert>
            )}

            <div className="flex flex-col gap-2.5">
              <Button
                type="button"
                className="w-full"
                loading={submitting || retry.sending}
                loadingLabel={
                  alertState?.unknownOutcome
                    ? "Đang kiểm tra trạng thái..."
                    : "Đang xác nhận liên kết..."
                }
                disabled={
                  retry.blocked ||
                  retry.sending ||
                  submitting ||
                  (Boolean(alertState?.unknownOutcome) && profileRead.blocked)
                }
                onClick={
                  alertState?.unknownOutcome ? checkConfirmation : handleConfirm
                }
              >
                {alertState?.unknownOutcome
                  ? "Kiểm tra trạng thái mới nhất"
                  : "Xác nhận đổi email"}
              </Button>
              <Link
                to="/account/profile"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card)] px-4 py-2.5 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
              >
                Quay lại hồ sơ cá nhân
              </Link>
            </div>
          </>
        )}
      </Card>
    </section>
  );
}
