import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useLocation } from "react-router";
import { z } from "zod";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { setupPasswordSchema } from "@cinema-booking-system/shared/schemas";
import { Alert } from "../components/ui/alert.jsx";
import { Button } from "../components/ui/button.jsx";
import { Card } from "../components/ui/card.jsx";
import { Input } from "../components/ui/input.jsx";
import { Label } from "../components/ui/label.jsx";
import { defaultAuthApi } from "../features/auth/api.js";
import { useAuthSession } from "../features/auth/auth-context.jsx";
import { extractVerificationTokenFromHash } from "../features/auth/redirect.js";
import {
  localizeFieldError,
  mapAuthApiError,
} from "../features/auth/validation-messages.js";

const resetFormSchema = z
  .object({
    newPassword: setupPasswordSchema,
    confirmPassword: z.string().min(1, "Vui lòng xác nhận mật khẩu mới."),
  })
  .superRefine((values, ctx) => {
    if (values.newPassword !== values.confirmPassword) {
      ctx.addIssue({
        code: "custom",
        path: ["confirmPassword"],
        message: "Mật khẩu xác nhận không khớp.",
      });
    }
  });

/**
 * One-time password reset redemption page (`/reset-password`, `CRD-03`, `BR-110`, `SEC-02/08`, `D-12`).
 * Reads `#token=` strictly into RAM, strips URL fragment via `history.replaceState` with ZERO `GET` mutation,
 * retains RAM token on `422` retries, wipes RAM token on `400`, and wipes any local session on `200` without auto-login.
 */
export function ResetPasswordPage() {
  const { authApi, completeCredentialChange } = useAuthSession();
  const location = useLocation();

  const [proofToken, setProofToken] = useState(() => {
    const fromRouter = extractVerificationTokenFromHash(location.hash);
    if (fromRouter) return fromRouter;
    if (typeof window !== "undefined") {
      return extractVerificationTokenFromHash(window.location.hash);
    }
    return null;
  });

  const [phase, setPhase] = useState(
    /** @type {"ready" | "completed" | "rejected"} */ (
      proofToken ? "ready" : "rejected"
    ),
  );
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  /** @type {[{ variant: "error" | "warning" | "info", title: string, message: string } | null, import("react").Dispatch<any>]} */
  const [formAlert, setFormAlert] = useState(null);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;

    function absorbHashFragment() {
      if (!window.location.hash) return;
      const nextToken = extractVerificationTokenFromHash(window.location.hash);
      const cleanUrl = `${window.location.pathname}${window.location.search}`;
      window.history.replaceState(window.history.state, "", cleanUrl);
      if (nextToken) {
        setProofToken(nextToken);
        setPhase("ready");
        setFormAlert(null);
      }
    }

    absorbHashFragment();
    window.addEventListener("hashchange", absorbHashFragment);
    return () => window.removeEventListener("hashchange", absorbHashFragment);
  }, []);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(resetFormSchema),
    defaultValues: {
      newPassword: "",
      confirmPassword: "",
    },
  });

  const callResetPassword =
    authApi.resetPassword ?? defaultAuthApi.resetPassword;

  async function onSubmit(values) {
    if (!proofToken) {
      setPhase("rejected");
      return;
    }

    setFormAlert(null);
    try {
      await callResetPassword({
        token: proofToken,
        newPassword: values.newPassword,
      });
      setProofToken(null);
      completeCredentialChange("password_reset");
      setPhase("completed");
    } catch (err) {
      if (
        err?.code === ERROR_CODES.VALIDATION_ERROR &&
        Array.isArray(err.details)
      ) {
        for (const item of err.details) {
          if (item.field === "newPassword") {
            setError("newPassword", {
              type: "server",
              message: localizeFieldError("newPassword", item.message),
            });
          }
        }
        return;
      }

      if (
        err?.code === ERROR_CODES.AUTH_VERIFICATION_INVALID ||
        err?.status === 400
      ) {
        setProofToken(null);
        setPhase("rejected");
        setFormAlert(mapAuthApiError(err, "reset_password"));
        return;
      }

      setFormAlert(mapAuthApiError(err, "reset_password"));
    }
  }

  return (
    <section
      aria-labelledby="reset-password-heading"
      className="mx-auto my-4 w-full max-w-md sm:my-8"
    >
      <Card className="space-y-6">
        <div className="space-y-2">
          <h1
            id="reset-password-heading"
            className="text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
          >
            Đặt lại mật khẩu
          </h1>
          <p className="text-sm text-[var(--muted-foreground)]">
            {phase === "completed"
              ? "Mật khẩu tài khoản của bạn đã được cập nhật."
              : phase === "rejected"
                ? "Không thể sử dụng liên kết đặt lại mật khẩu hiện tại."
                : "Nhập mật khẩu mới cho tài khoản của bạn. Liên kết chỉ sử dụng một lần và sẽ thu hồi mọi phiên đăng nhập hiện tại."}
          </p>
        </div>

        {phase === "completed" && (
          <div className="space-y-4">
            <Alert variant="success" title="Đặt lại mật khẩu thành công">
              Mật khẩu mới đã được áp dụng và toàn bộ phiên đăng nhập trước đó
              đã bị thu hồi. Vì lý do bảo mật, hệ thống không tự đăng nhập — vui
              lòng đăng nhập lại bằng mật khẩu mới.
            </Alert>
            <Link
              to="/sign-in"
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)]"
            >
              Đến trang đăng nhập
            </Link>
          </div>
        )}

        {phase === "rejected" && (
          <div className="space-y-4">
            <Alert
              variant="error"
              title={
                formAlert?.title ??
                "Liên kết đặt lại mật khẩu không hợp lệ hoặc thiếu mã khôi phục"
              }
            >
              {formAlert?.message ??
                "Liên kết đặt lại mật khẩu không hợp lệ, đã được sử dụng, đã bị thay thế hoặc đã hết hạn."}
            </Alert>
            <div className="flex flex-col gap-3">
              <Link
                to="/forgot-password"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)]"
              >
                Yêu cầu liên kết mới
              </Link>
              <Link
                to="/sign-in"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card)] px-4 py-2.5 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--muted)]"
              >
                Về trang đăng nhập
              </Link>
            </div>
          </div>
        )}

        {phase === "ready" && (
          <>
            {formAlert && (
              <Alert variant={formAlert.variant} title={formAlert.title}>
                {formAlert.message}
              </Alert>
            )}

            <form
              onSubmit={handleSubmit(onSubmit)}
              noValidate
              className="space-y-4"
            >
              <div className="space-y-2">
                <Label htmlFor="reset-new-password" required>
                  Mật khẩu mới
                </Label>
                <div className="relative flex items-center">
                  <Input
                    id="reset-new-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Tối thiểu 8 ký tự (8–72 byte UTF-8)"
                    className="pr-12"
                    invalid={Boolean(errors.newPassword)}
                    aria-describedby={
                      errors.newPassword
                        ? "reset-new-password-error reset-new-password-help"
                        : "reset-new-password-help"
                    }
                    {...register("newPassword")}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-0.5"
                    aria-label={
                      showPassword
                        ? "Ẩn mật khẩu vừa nhập"
                        : "Hiện mật khẩu vừa nhập"
                    }
                    onClick={() => setShowPassword((prev) => !prev)}
                  >
                    {showPassword ? (
                      <EyeOff aria-hidden="true" className="h-5 w-5" />
                    ) : (
                      <Eye aria-hidden="true" className="h-5 w-5" />
                    )}
                  </Button>
                </div>
                <p
                  id="reset-new-password-help"
                  className="text-xs text-[var(--muted-foreground)]"
                >
                  Độ dài từ 8 đến 72 byte UTF-8 (giữ nguyên khoảng trắng), không
                  trùng với email hoặc họ tên tài khoản.
                </p>
                {errors.newPassword && (
                  <p
                    id="reset-new-password-error"
                    role="alert"
                    className="text-sm font-medium text-[var(--error-fg)]"
                  >
                    {localizeFieldError("newPassword", errors.newPassword.message)}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="reset-confirm-password" required>
                  Xác nhận mật khẩu
                </Label>
                <div className="relative flex items-center">
                  <Input
                    id="reset-confirm-password"
                    type={showConfirmPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Nhập lại mật khẩu mới"
                    className="pr-12"
                    invalid={Boolean(errors.confirmPassword)}
                    aria-describedby={
                      errors.confirmPassword
                        ? "reset-confirm-password-error"
                        : undefined
                    }
                    {...register("confirmPassword")}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-0.5"
                    aria-label={
                      showConfirmPassword
                        ? "Ẩn mật khẩu xác nhận"
                        : "Hiện mật khẩu xác nhận"
                    }
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                  >
                    {showConfirmPassword ? (
                      <EyeOff aria-hidden="true" className="h-5 w-5" />
                    ) : (
                      <Eye aria-hidden="true" className="h-5 w-5" />
                    )}
                  </Button>
                </div>
                {errors.confirmPassword && (
                  <p
                    id="reset-confirm-password-error"
                    role="alert"
                    className="text-sm font-medium text-[var(--error-fg)]"
                  >
                    {localizeFieldError(
                      "confirmPassword",
                      errors.confirmPassword.message,
                    )}
                  </p>
                )}
              </div>

              <Button
                type="submit"
                className="w-full"
                loading={isSubmitting}
                loadingLabel="Đang đặt lại mật khẩu..."
              >
                Đặt lại mật khẩu
              </Button>
            </form>
          </>
        )}
      </Card>
    </section>
  );
}
