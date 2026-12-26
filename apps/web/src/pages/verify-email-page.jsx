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
import { useAuthSession } from "../features/auth/auth-context.jsx";
import { extractVerificationTokenFromHash } from "../features/auth/redirect.js";
import {
  localizeFieldError,
  mapAuthApiError,
} from "../features/auth/validation-messages.js";

const verifyFormSchema = z
  .object({
    password: setupPasswordSchema,
    confirmPassword: z.string().min(1, "Vui lòng xác nhận mật khẩu."),
  })
  .superRefine((values, ctx) => {
    if (values.password !== values.confirmPassword) {
      ctx.addIssue({
        code: "custom",
        path: ["confirmPassword"],
        message: "Mật khẩu xác nhận không khớp.",
      });
    }
  });

/**
 * SCR-AUTH-03 — Email verification & password setup (UC-07, BR-98, DEC-03, AUTH-03..05).
 * Reads `#token=` from URL fragment into RAM ONLY, immediately strips it from URL/history,
 * triggers ZERO mutations on GET, preserves token across 422 retries, and NEVER auto-logs in.
 */
export function VerifyEmailPage() {
  const { authApi } = useAuthSession();
  const location = useLocation();

  // Extract token once into RAM from router location.hash or window.location.hash.
  const [proofToken, setProofToken] = useState(() => {
    const fromRouter = extractVerificationTokenFromHash(location.hash);
    if (fromRouter) return fromRouter;
    if (typeof window !== "undefined") {
      return extractVerificationTokenFromHash(window.location.hash);
    }
    return null;
  });

  const [phase, setPhase] = useState(
    /** @type {"ready" | "verified" | "rejected"} */ (
      proofToken ? "ready" : "rejected"
    ),
  );
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  /** @type {[{ variant: "error" | "warning" | "info", title: string, message: string } | null, import("react").Dispatch<any>]} */
  const [formAlert, setFormAlert] = useState(null);

  // Immediately clear the fragment from browser URL/history without triggering any API request,
  // and handle same-tab navigation to a new `/verify-email#token=...` fragment via `hashchange`.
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
    resolver: zodResolver(verifyFormSchema),
    defaultValues: {
      password: "",
      confirmPassword: "",
    },
  });

  async function onSubmit(values) {
    if (!proofToken) {
      setPhase("rejected");
      return;
    }

    setFormAlert(null);
    try {
      await authApi.verifyEmail({
        token: proofToken,
        password: values.password,
      });
      // Wipe proof from RAM and transition to AUTH-04 WITHOUT auto-login.
      setProofToken(null);
      setPhase("verified");
    } catch (err) {
      if (err?.code === ERROR_CODES.VALIDATION_ERROR && Array.isArray(err.details)) {
        // Keep proofToken intact in RAM so user can fix non-compliant password and retry.
        for (const item of err.details) {
          if (item.field === "password") {
            setError("password", {
              type: "server",
              message: localizeFieldError("password", item.message),
            });
          }
        }
        return;
      }

      if (err?.code === ERROR_CODES.AUTH_VERIFICATION_INVALID || err?.status === 400) {
        setProofToken(null);
        setPhase("rejected");
        setFormAlert(mapAuthApiError(err, "verify"));
        return;
      }

      setFormAlert(mapAuthApiError(err, "verify"));
    }
  }

  return (
    <section
      aria-labelledby="verify-heading"
      className="mx-auto my-4 w-full max-w-md sm:my-8"
    >
      <Card className="space-y-6">
        <div className="space-y-2">
          <h1
            id="verify-heading"
            className="text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
          >
            Xác thực email và đặt mật khẩu
          </h1>
          <p className="text-sm text-[var(--muted-foreground)]">
            {phase === "verified"
              ? "Tài khoản của bạn đã được kích hoạt."
              : phase === "rejected"
                ? "Không thể sử dụng liên kết xác thực hiện tại."
                : "Thiết lập mật khẩu mới để hoàn tất kích hoạt tài khoản. Liên kết chỉ sử dụng một lần."}
          </p>
        </div>

        {phase === "verified" && (
          <div className="space-y-4">
            <Alert variant="success" title="Email đã được xác thực thành công">
              Mật khẩu đã được thiết lập và tài khoản đã sẵn sàng. Vì lý do bảo
              mật, hệ thống không tự đăng nhập — vui lòng đăng nhập riêng bằng
              mật khẩu vừa tạo.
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
                "Liên kết xác thực không hợp lệ hoặc thiếu mã xác thực"
              }
            >
              {formAlert?.message ??
                "Liên kết xác thực không hợp lệ, đã được sử dụng, đã bị thay thế hoặc đã hết hạn."}
            </Alert>
            <p className="text-sm text-[var(--muted-foreground)]">
              Khách hàng có thể yêu cầu liên kết mới tại trang đăng ký. Nếu bạn
              là Nhân viên hoặc Quản lý được mời, vui lòng liên hệ Quản trị viên
              để cấp lại liên kết.
            </p>
            <div className="flex flex-col gap-3">
              <Link
                to="/register"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)]"
              >
                Yêu cầu gửi lại liên kết xác thực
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
                <Label htmlFor="verify-password" required>
                  Mật khẩu mới
                </Label>
                <div className="relative flex items-center">
                  <Input
                    id="verify-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Tối thiểu 8 ký tự (8–72 byte UTF-8)"
                    className="pr-12"
                    invalid={Boolean(errors.password)}
                    aria-describedby={
                      errors.password
                        ? "verify-password-error verify-password-help"
                        : "verify-password-help"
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
                <p
                  id="verify-password-help"
                  className="text-xs text-[var(--muted-foreground)]"
                >
                  Độ dài từ 8 đến 72 byte UTF-8 (giữ nguyên khoảng trắng), không
                  trùng với email hoặc họ tên tài khoản.
                </p>
                {errors.password && (
                  <p
                    id="verify-password-error"
                    role="alert"
                    className="text-sm font-medium text-[var(--error-fg)]"
                  >
                    {localizeFieldError("password", errors.password.message)}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="verify-confirm-password" required>
                  Xác nhận mật khẩu
                </Label>
                <div className="relative flex items-center">
                  <Input
                    id="verify-confirm-password"
                    type={showConfirmPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Nhập lại mật khẩu mới"
                    className="pr-12"
                    invalid={Boolean(errors.confirmPassword)}
                    aria-describedby={
                      errors.confirmPassword
                        ? "verify-confirm-password-error"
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
                    id="verify-confirm-password-error"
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
                loadingLabel="Đang xác thực và kích hoạt tài khoản..."
              >
                Kích hoạt tài khoản
              </Button>
            </form>
          </>
        )}
      </Card>
    </section>
  );
}
