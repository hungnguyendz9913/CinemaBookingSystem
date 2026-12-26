import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { loginRequestSchema } from "@cinema-booking-system/shared/schemas";
import { Alert } from "../components/ui/alert.jsx";
import { Button } from "../components/ui/button.jsx";
import { Card } from "../components/ui/card.jsx";
import { Input } from "../components/ui/input.jsx";
import { Label } from "../components/ui/label.jsx";
import { useAuthSession } from "../features/auth/auth-context.jsx";
import { GoogleSignInButton } from "../features/auth/google-sign-in-button.jsx";
import { resolvePostLoginDestination } from "../features/auth/redirect.js";
import {
  localizeFieldError,
  mapAuthApiError,
} from "../features/auth/validation-messages.js";

/**
 * SCR-AUTH-01 — Credential sign-in form (UC-08, UF-02, AUTH-06, AUTH-08, COMMON-06/11).
 * Strictly role-free: destination role is determined solely by Core server response.
 */
export function SignInPage() {
  const { login, logout, lastReason, clearLastReason } = useAuthSession();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [showPassword, setShowPassword] = useState(false);
  const [retryingLogout, setRetryingLogout] = useState(false);
  /** @type {[{ variant: "error" | "warning" | "info", title: string, message: string } | null, import("react").Dispatch<any>]} */
  const [formAlert, setFormAlert] = useState(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(loginRequestSchema),
    defaultValues: {
      email: "",
      password: "",
    },
  });

  const isLogoutFailed = lastReason === "logout_failed";
  const credentialSuccessNotice =
    lastReason === "password_changed"
      ? "Đổi mật khẩu thành công. Tất cả phiên đăng nhập trước đã được thu hồi. Vui lòng đăng nhập lại bằng mật khẩu mới."
      : lastReason === "password_reset"
        ? "Đặt lại mật khẩu thành công. Tất cả phiên đăng nhập trước đã được thu hồi. Vui lòng đăng nhập lại bằng mật khẩu mới."
        : null;
  const sessionNotice =
    lastReason === "email_changed"
      ? "Email tài khoản đã được cập nhật và toàn bộ phiên đăng nhập trước đã kết thúc. Vui lòng đăng nhập lại bằng địa chỉ email mới."
      : lastReason === "session_revoked" ||
          lastReason === "auth_session_revoked" ||
          lastReason === "token_reused" ||
          lastReason === "auth_token_reused"
        ? "Phiên đăng nhập trước đã kết thúc để bảo vệ tài khoản. Vui lòng đăng nhập lại."
        : lastReason === "logout"
          ? "Bạn đã đăng xuất khỏi hệ thống."
          : null;

  async function handleRetryLogout() {
    setRetryingLogout(true);
    try {
      await logout();
    } catch {
      // Failure state (`lastReason === "logout_failed"`) remains visible for the user to retry.
    } finally {
      setRetryingLogout(false);
    }
  }

  async function onSubmit(values) {
    setFormAlert(null);
    if (lastReason) {
      clearLastReason();
    }

    try {
      const session = await login({
        email: values.email,
        password: values.password,
      });
      const destination = resolvePostLoginDestination(
        searchParams.get("returnTo"),
        session.user.role,
      );
      navigate(destination, { replace: true });
    } catch (err) {
      if (err?.code === ERROR_CODES.VALIDATION_ERROR && Array.isArray(err.details)) {
        for (const item of err.details) {
          if (item.field === "email" || item.field === "password") {
            setError(item.field, {
              type: "server",
              message: localizeFieldError(item.field, item.message),
            });
          }
        }
        return;
      }
      setFormAlert(mapAuthApiError(err, "login"));
    }
  }

  return (
    <section
      aria-labelledby="sign-in-heading"
      className="mx-auto my-4 w-full max-w-md sm:my-8"
    >
      <Card className="space-y-6">
        <div className="space-y-2">
          <h1
            id="sign-in-heading"
            className="text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
          >
            Đăng nhập tài khoản
          </h1>
          <p className="text-sm text-[var(--muted-foreground)]">
            Sử dụng email và mật khẩu đã xác thực để tiếp tục. Vai trò truy cập
            được xác định tự động từ tài khoản của bạn.
          </p>
        </div>

        {isLogoutFailed && !formAlert && (
          <Alert variant="error" title="Đăng xuất máy chủ chưa hoàn tất">
            <p>
              Phiên trên trình duyệt này đã được xóa cục bộ, nhưng hệ thống chưa
              thể xác nhận thu hồi phiên trên máy chủ. Vui lòng thử lại hoặc
              đóng trình duyệt trên thiết bị dùng chung.
            </p>
            <div className="mt-3">
              <Button
                type="button"
                variant="outline"
                size="compact"
                onClick={handleRetryLogout}
                loading={retryingLogout}
                loadingLabel="Đang thử đăng xuất lại..."
              >
                Thử kết thúc phiên máy chủ lại
              </Button>
            </div>
          </Alert>
        )}

        {credentialSuccessNotice && !isLogoutFailed && !formAlert && (
          <Alert variant="success" title="Cập nhật mật khẩu thành công">
            {credentialSuccessNotice}
          </Alert>
        )}

        {sessionNotice && !credentialSuccessNotice && !isLogoutFailed && !formAlert && (
          <Alert variant="info" title="Thông báo phiên làm việc">
            {sessionNotice}
          </Alert>
        )}

        {formAlert && (
          <Alert variant={formAlert.variant} title={formAlert.title}>
            <p>{formAlert.message}</p>
            {formAlert.variant === "error" && (
              <p className="mt-1">
                Chưa xác thực email?{" "}
                <Link to="/register" className="font-semibold underline">
                  Yêu cầu gửi lại liên kết xác thực
                </Link>
                .
              </p>
            )}
          </Alert>
        )}

        <form
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          className="space-y-4"
        >
          <div className="space-y-2">
            <Label htmlFor="sign-in-email" required>
              Email
            </Label>
            <Input
              id="sign-in-email"
              type="email"
              autoComplete="email"
              placeholder="ten@example.com"
              invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? "sign-in-email-error" : undefined}
              {...register("email")}
            />
            {errors.email && (
              <p
                id="sign-in-email-error"
                role="alert"
                className="text-sm font-medium text-[var(--error-fg)]"
              >
                {localizeFieldError("email", errors.email.message)}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="sign-in-password" required>
                Mật khẩu
              </Label>
              <Link
                to="/forgot-password"
                className="text-sm font-semibold text-[var(--primary)] underline underline-offset-2"
              >
                Quên mật khẩu?
              </Link>
            </div>
            <div className="relative flex items-center">
              <Input
                id="sign-in-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder="Nhập mật khẩu"
                className="pr-12"
                invalid={Boolean(errors.password)}
                aria-describedby={
                  errors.password ? "sign-in-password-error" : undefined
                }
                {...register("password")}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute right-0.5"
                aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                onClick={() => setShowPassword((prev) => !prev)}
              >
                {showPassword ? (
                  <EyeOff aria-hidden="true" className="h-5 w-5" />
                ) : (
                  <Eye aria-hidden="true" className="h-5 w-5" />
                )}
              </Button>
            </div>
            {errors.password && (
              <p
                id="sign-in-password-error"
                role="alert"
                className="text-sm font-medium text-[var(--error-fg)]"
              >
                {localizeFieldError("password", errors.password.message)}
              </p>
            )}
          </div>

          <Button
            type="submit"
            className="w-full"
            loading={isSubmitting}
            loadingLabel="Đang đăng nhập..."
          >
            Đăng nhập
          </Button>
        </form>

        <GoogleSignInButton disabled={isSubmitting} />

        <div className="border-t border-[var(--border-subtle)] pt-4 text-sm text-[var(--muted-foreground)]">
          Chưa có tài khoản khách hàng?{" "}
          <Link
            to="/register"
            className="font-semibold text-[var(--primary)] underline underline-offset-2"
          >
            Đăng ký tài khoản Customer
          </Link>
        </div>
      </Card>
    </section>
  );
}
