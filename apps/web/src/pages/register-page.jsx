import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { registerRequestSchema } from "@cinema-booking-system/shared/schemas";
import { Alert } from "../components/ui/alert.jsx";
import { Button } from "../components/ui/button.jsx";
import { Card } from "../components/ui/card.jsx";
import { Input } from "../components/ui/input.jsx";
import { Label } from "../components/ui/label.jsx";
import { useAuthSession } from "../features/auth/auth-context.jsx";
import { GoogleSignInButton } from "../features/auth/google-sign-in-button.jsx";
import {
  localizeFieldError,
  mapAuthApiError,
} from "../features/auth/validation-messages.js";

const DEFAULT_RESEND_COOLDOWN_SECONDS = 60;

/**
 * SCR-AUTH-02 — Customer self-registration (BR-98, DEC-03, AUTH-01, AUTH-02, COMMON-06/11).
 * Strictly collects ONLY `fullName` and `email` (NO password input); password is set on SCR-AUTH-03.
 */
export function RegisterPage() {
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
    resolver: zodResolver(registerRequestSchema),
    defaultValues: {
      fullName: "",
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

  async function onSubmit(values) {
    setFormAlert(null);
    try {
      await authApi.register({
        fullName: values.fullName,
        email: values.email,
      });
      setSubmittedEmail(values.email);
      setCooldownSeconds(DEFAULT_RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      if (err?.code === ERROR_CODES.VALIDATION_ERROR && Array.isArray(err.details)) {
        for (const item of err.details) {
          if (item.field === "fullName" || item.field === "email") {
            setError(item.field, {
              type: "server",
              message: localizeFieldError(item.field, item.message),
            });
          }
        }
        return;
      }
      const mapped = mapAuthApiError(err, "register");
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
      await authApi.resendVerification({ email: submittedEmail });
      setCooldownSeconds(DEFAULT_RESEND_COOLDOWN_SECONDS);
      setFormAlert({
        variant: "info",
        title: "Đã gửi lại yêu cầu xác thực",
        message:
          "Nếu địa chỉ email đủ điều kiện, một liên kết xác thực mới (hiệu lực 24 giờ) đã được gửi và liên kết cũ đã bị hủy.",
      });
    } catch (err) {
      const mapped = mapAuthApiError(err, "resend");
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
      aria-labelledby="register-heading"
      className="mx-auto my-4 w-full max-w-md sm:my-8"
    >
      <Card className="space-y-6">
        <div className="space-y-2">
          <h1
            id="register-heading"
            className="text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
          >
            Đăng ký tài khoản Customer
          </h1>
          <p className="text-sm text-[var(--muted-foreground)]">
            Nhập họ tên và email của bạn. Bạn sẽ thiết lập mật khẩu khi mở liên
            kết xác thực được gửi về hộp thư (hiệu lực 24 giờ).
          </p>
        </div>

        {formAlert && (
          <Alert variant={formAlert.variant} title={formAlert.title}>
            {formAlert.message}
          </Alert>
        )}

        {submittedEmail ? (
          <div className="space-y-4">
            <Alert variant="success" title="Vui lòng kiểm tra email của bạn">
              Nếu địa chỉ email hợp lệ và đủ điều kiện đăng ký, chúng tôi đã gửi
              liên kết xác thực có hiệu lực trong 24 giờ. Hãy mở liên kết trong
              email để đặt mật khẩu và kích hoạt tài khoản.
            </Alert>

            <div className="space-y-3">
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={cooldownSeconds > 0 || resending}
                loading={resending}
                loadingLabel="Đang gửi lại email xác thực..."
                onClick={handleResend}
              >
                {cooldownSeconds > 0
                  ? `Gửi lại email xác thực (sau ${cooldownSeconds}s)`
                  : "Gửi lại email xác thực"}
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
                Nhập lại thông tin hoặc dùng email khác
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
              <Label htmlFor="register-full-name" required>
                Họ tên
              </Label>
              <Input
                id="register-full-name"
                type="text"
                autoComplete="name"
                placeholder="Nguyễn Văn A"
                invalid={Boolean(errors.fullName)}
                aria-describedby={
                  errors.fullName ? "register-full-name-error" : undefined
                }
                {...register("fullName")}
              />
              {errors.fullName && (
                <p
                  id="register-full-name-error"
                  role="alert"
                  className="text-sm font-medium text-[var(--error-fg)]"
                >
                  {localizeFieldError("fullName", errors.fullName.message)}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="register-email" required>
                Email
              </Label>
              <Input
                id="register-email"
                type="email"
                autoComplete="email"
                placeholder="user@example.com"
                invalid={Boolean(errors.email)}
                aria-describedby={
                  errors.email ? "register-email-error" : undefined
                }
                {...register("email")}
              />
              {errors.email && (
                <p
                  id="register-email-error"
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
              loadingLabel="Đang gửi yêu cầu đăng ký..."
            >
              Đăng ký
            </Button>
          </form>
        )}

        {!submittedEmail && <GoogleSignInButton disabled={isSubmitting} />}

        <div className="border-t border-[var(--border-subtle)] pt-4 text-sm text-[var(--muted-foreground)]">
          Đã có tài khoản?{" "}
          <Link
            to="/sign-in"
            className="font-semibold text-[var(--primary)] underline underline-offset-2"
          >
            Đăng nhập
          </Link>
        </div>
      </Card>
    </section>
  );
}
