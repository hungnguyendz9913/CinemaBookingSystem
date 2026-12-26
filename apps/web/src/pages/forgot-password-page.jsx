import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { forgotPasswordRequestSchema } from "@cinema-booking-system/shared/schemas";
import { Alert } from "../components/ui/alert.jsx";
import { Button } from "../components/ui/button.jsx";
import { Card } from "../components/ui/card.jsx";
import { Input } from "../components/ui/input.jsx";
import { Label } from "../components/ui/label.jsx";
import { defaultAuthApi } from "../features/auth/api.js";
import { useAuthSession } from "../features/auth/auth-context.jsx";
import {
  localizeFieldError,
  mapAuthApiError,
} from "../features/auth/validation-messages.js";

const DEFAULT_RESEND_COOLDOWN_SECONDS = 60;

/**
 * Password recovery request page (`/forgot-password`, `CRD-02`, `BR-110`, `AUTH-11`, `COMMON-06/11`).
 * Never discloses whether an email exists, is verified, is Google-only, or belongs to an Admin.
 */
export function ForgotPasswordPage() {
  const { authApi } = useAuthSession();
  const [submittedEmail, setSubmittedEmail] = useState(
    /** @type {string | null} */ (null),
  );
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [resending, setResending] = useState(false);
  /** @type {[{ variant: "error" | "warning" | "info" | "success", title: string, message: string } | null, import("react").Dispatch<any>]} */
  const [formAlert, setFormAlert] = useState(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(forgotPasswordRequestSchema),
    defaultValues: {
      email: "",
    },
  });

  useEffect(() => {
    if (cooldownSeconds <= 0) return undefined;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const callForgotPassword =
    authApi.forgotPassword ?? defaultAuthApi.forgotPassword;

  async function onSubmit(values) {
    setFormAlert(null);
    try {
      await callForgotPassword({ email: values.email });
      setSubmittedEmail(values.email);
      setCooldownSeconds(DEFAULT_RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      if (
        err?.code === ERROR_CODES.VALIDATION_ERROR &&
        Array.isArray(err.details)
      ) {
        for (const item of err.details) {
          if (item.field === "email") {
            setError("email", {
              type: "server",
              message: localizeFieldError("email", item.message),
            });
          }
        }
        return;
      }
      const mapped = mapAuthApiError(err, "forgot_password");
      setFormAlert(mapped);
      if (mapped.retryAfterSeconds) {
        setCooldownSeconds(mapped.retryAfterSeconds);
      }
    }
  }

  async function handleResend() {
    if (!submittedEmail || cooldownSeconds > 0 || resending) return;
    setFormAlert(null);
    setResending(true);
    try {
      await callForgotPassword({ email: submittedEmail });
      setCooldownSeconds(DEFAULT_RESEND_COOLDOWN_SECONDS);
      setFormAlert({
        variant: "info",
        title: "Đã gửi lại yêu cầu khôi phục",
        message:
          "Nếu địa chỉ email hợp lệ và đủ điều kiện, chúng tôi đã gửi liên kết đặt lại mật khẩu mới (hiệu lực 30 phút) và hủy liên kết trước đó.",
      });
    } catch (err) {
      const mapped = mapAuthApiError(err, "forgot_password");
      setFormAlert(mapped);
      if (mapped.retryAfterSeconds) {
        setCooldownSeconds(mapped.retryAfterSeconds);
      }
    } finally {
      setResending(false);
    }
  }

  return (
    <section
      aria-labelledby="forgot-password-heading"
      className="mx-auto my-4 w-full max-w-md sm:my-8"
    >
      <Card className="space-y-6">
        <div className="space-y-2">
          <h1
            id="forgot-password-heading"
            className="text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
          >
            Quên mật khẩu
          </h1>
          <p className="text-sm text-[var(--muted-foreground)]">
            Nhập địa chỉ email tài khoản của bạn. Nếu đủ điều kiện khôi phục,
            chúng tôi sẽ gửi liên kết đặt lại mật khẩu dùng một lần có hiệu lực
            trong 30 phút.
          </p>
        </div>

        {formAlert && (
          <Alert variant={formAlert.variant} title={formAlert.title}>
            {formAlert.message}
          </Alert>
        )}

        {submittedEmail ? (
          <div className="space-y-4">
            <Alert variant="success" title="Vui lòng kiểm tra hộp thư của bạn">
              Nếu địa chỉ email hợp lệ và đủ điều kiện khôi phục, chúng tôi đã
              gửi liên kết đặt lại mật khẩu dùng một lần có hiệu lực trong 30
              phút. Hãy kiểm tra cả thư mục thư rác nếu không thấy email.
            </Alert>

            <div className="space-y-3">
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={cooldownSeconds > 0 || resending}
                loading={resending}
                loadingLabel="Đang gửi lại liên kết khôi phục..."
                onClick={handleResend}
              >
                {cooldownSeconds > 0
                  ? `Gửi lại hướng dẫn (sau ${cooldownSeconds}s)`
                  : "Gửi lại hướng dẫn"}
              </Button>

              <Button
                type="button"
                variant="ghost"
                className="w-full"
                onClick={() => {
                  setSubmittedEmail(null);
                  setFormAlert(null);
                }}
              >
                Dùng địa chỉ email khác
              </Button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit(onSubmit)}
            noValidate
            className="space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor="forgot-password-email" required>
                Email
              </Label>
              <Input
                id="forgot-password-email"
                type="email"
                autoComplete="email"
                placeholder="ten@example.com"
                invalid={Boolean(errors.email)}
                aria-describedby={
                  errors.email ? "forgot-password-email-error" : undefined
                }
                {...register("email")}
              />
              {errors.email && (
                <p
                  id="forgot-password-email-error"
                  role="alert"
                  className="text-sm font-medium text-[var(--error-fg)]"
                >
                  {localizeFieldError("email", errors.email.message)}
                </p>
              )}
            </div>

            <Button
              type="submit"
              className="w-full"
              loading={isSubmitting}
              loadingLabel="Đang gửi yêu cầu khôi phục..."
            >
              Gửi hướng dẫn đặt lại mật khẩu
            </Button>
          </form>
        )}

        <div className="border-t border-[var(--border-subtle)] pt-4 text-sm text-[var(--muted-foreground)]">
          Đã nhớ mật khẩu?{" "}
          <Link
            to="/sign-in"
            className="font-semibold text-[var(--primary)] underline underline-offset-2"
          >
            Quay lại đăng nhập
          </Link>
        </div>
      </Card>
    </section>
  );
}
