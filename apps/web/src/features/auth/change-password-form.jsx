import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate } from "react-router";
import { z } from "zod";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { changePasswordRequestSchema } from "@cinema-booking-system/shared/schemas";
import { Alert } from "../../components/ui/alert.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Input } from "../../components/ui/input.jsx";
import { Label } from "../../components/ui/label.jsx";
import { useAuthSession } from "./auth-context.jsx";
import { localizeFieldError, mapAuthApiError } from "./validation-messages.js";

const changePasswordFormSchema = z
  .object({
    currentPassword: z.string(),
    newPassword: z.string(),
    confirmNewPassword: z.string(),
  })
  .superRefine((data, ctx) => {
    const parsed = changePasswordRequestSchema.safeParse({
      currentPassword: data.currentPassword,
      newPassword: data.newPassword,
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === "currentPassword" || field === "newPassword") {
          ctx.addIssue({
            code: "custom",
            path: [field],
            message: issue.message,
          });
        }
      }
    }

    if (!data.confirmNewPassword) {
      ctx.addIssue({
        code: "custom",
        path: ["confirmNewPassword"],
        message: "Vui lòng xác nhận mật khẩu mới.",
      });
    } else if (data.confirmNewPassword !== data.newPassword) {
      ctx.addIssue({
        code: "custom",
        path: ["confirmNewPassword"],
        message: "Xác nhận mật khẩu mới không khớp.",
      });
    }
  });

/**
 * Shared authenticated password change form (`CRD-01`, `BR-109`, `AUTH-12`, `COMMON-06/07/11`).
 * Used inline on `SCR-ACC-01` (`/account/profile`) and inside the lazy `ChangePasswordDialog`
 * opened from `PublicShell` and `OpsAdminShell`.
 *
 * @param {{
 *   idPrefix?: string,
 *   onCancel?: () => void,
 *   onSuccess?: () => void,
 *   onSubmittingChange?: (submitting: boolean) => void,
 * }} [props]
 */
export function ChangePasswordForm({
  idPrefix = "change-password",
  onCancel,
  onSuccess,
  onSubmittingChange,
} = {}) {
  const { authorizedRequest, completeCredentialChange } = useAuthSession();
  const navigate = useNavigate();
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  /** @type {[{ variant: "error" | "warning" | "info", title: string, message: string } | null, import("react").Dispatch<any>]} */
  const [formAlert, setFormAlert] = useState(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(changePasswordFormSchema),
    defaultValues: {
      currentPassword: "",
      newPassword: "",
      confirmNewPassword: "",
    },
  });

  useEffect(() => {
    onSubmittingChange?.(isSubmitting);
  }, [isSubmitting, onSubmittingChange]);

  async function onSubmit(values) {
    setFormAlert(null);

    try {
      await authorizedRequest("/auth/change-password", {
        method: "POST",
        body: {
          currentPassword: values.currentPassword,
          newPassword: values.newPassword,
        },
      });
      completeCredentialChange("password_changed");
      onSuccess?.();
      navigate("/sign-in", { replace: true });
    } catch (err) {
      if (
        err?.code === ERROR_CODES.VALIDATION_ERROR &&
        Array.isArray(err.details)
      ) {
        let appliedFieldError = false;
        for (const item of err.details) {
          if (
            item.field === "currentPassword" ||
            item.field === "newPassword"
          ) {
            setError(item.field, {
              type: "server",
              message: localizeFieldError(item.field, item.message),
            });
            appliedFieldError = true;
          }
        }
        if (appliedFieldError) {
          return;
        }
      }
      setFormAlert(mapAuthApiError(err, "change_password"));
    }
  }

  const currentId = `${idPrefix}-current`;
  const newId = `${idPrefix}-new`;
  const confirmId = `${idPrefix}-confirm`;

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      noValidate
      className="space-y-4"
    >
      {formAlert && (
        <Alert variant={formAlert.variant} title={formAlert.title}>
          <p>{formAlert.message}</p>
        </Alert>
      )}

      <div className="space-y-2">
        <Label htmlFor={currentId} required>
          Mật khẩu hiện tại
        </Label>
        <div className="relative flex items-center">
          <Input
            id={currentId}
            type={showCurrent ? "text" : "password"}
            autoComplete="current-password"
            placeholder="Nhập mật khẩu hiện tại"
            className="pr-12"
            invalid={Boolean(errors.currentPassword)}
            aria-describedby={
              errors.currentPassword ? `${currentId}-error` : undefined
            }
            {...register("currentPassword")}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute right-0.5"
            aria-label={
              showCurrent ? "Ẩn mật khẩu cũ" : "Hiện mật khẩu cũ"
            }
            onClick={() => setShowCurrent((prev) => !prev)}
          >
            {showCurrent ? (
              <EyeOff aria-hidden="true" className="h-5 w-5" />
            ) : (
              <Eye aria-hidden="true" className="h-5 w-5" />
            )}
          </Button>
        </div>
        {errors.currentPassword && (
          <p
            id={`${currentId}-error`}
            role="alert"
            className="text-sm font-medium text-[var(--error-fg)]"
          >
            {localizeFieldError("currentPassword", errors.currentPassword.message)}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor={newId} required>
          Mật khẩu mới
        </Label>
        <div className="relative flex items-center">
          <Input
            id={newId}
            type={showNew ? "text" : "password"}
            autoComplete="new-password"
            placeholder="Ít nhất 8 ký tự, khác email, họ tên và mật khẩu cũ"
            className="pr-12"
            invalid={Boolean(errors.newPassword)}
            aria-describedby={
              errors.newPassword ? `${newId}-error` : `${newId}-hint`
            }
            {...register("newPassword")}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute right-0.5"
            aria-label={showNew ? "Ẩn mật khẩu vừa nhập" : "Hiện mật khẩu vừa nhập"}
            onClick={() => setShowNew((prev) => !prev)}
          >
            {showNew ? (
              <EyeOff aria-hidden="true" className="h-5 w-5" />
            ) : (
              <Eye aria-hidden="true" className="h-5 w-5" />
            )}
          </Button>
        </div>
        <p
          id={`${newId}-hint`}
          className="text-xs text-[var(--muted-foreground)]"
        >
          Mật khẩu từ 8 đến 72 byte UTF-8, không trùng email, họ tên hoặc mật
          khẩu hiện tại.
        </p>
        {errors.newPassword && (
          <p
            id={`${newId}-error`}
            role="alert"
            className="text-sm font-medium text-[var(--error-fg)]"
          >
            {localizeFieldError("newPassword", errors.newPassword.message)}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor={confirmId} required>
          Xác nhận mật khẩu mới
        </Label>
        <div className="relative flex items-center">
          <Input
            id={confirmId}
            type={showConfirm ? "text" : "password"}
            autoComplete="new-password"
            placeholder="Nhập lại mật khẩu mới"
            className="pr-12"
            invalid={Boolean(errors.confirmNewPassword)}
            aria-describedby={
              errors.confirmNewPassword ? `${confirmId}-error` : undefined
            }
            {...register("confirmNewPassword")}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute right-0.5"
            aria-label={
              showConfirm
                ? "Ẩn mật khẩu xác nhận"
                : "Hiện mật khẩu xác nhận"
            }
            onClick={() => setShowConfirm((prev) => !prev)}
          >
            {showConfirm ? (
              <EyeOff aria-hidden="true" className="h-5 w-5" />
            ) : (
              <Eye aria-hidden="true" className="h-5 w-5" />
            )}
          </Button>
        </div>
        {errors.confirmNewPassword && (
          <p
            id={`${confirmId}-error`}
            role="alert"
            className="text-sm font-medium text-[var(--error-fg)]"
          >
            {localizeFieldError(
              "confirmNewPassword",
              errors.confirmNewPassword.message,
            )}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
        {onCancel && (
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={isSubmitting}
          >
            Hủy
          </Button>
        )}
        <Button
          type="submit"
          loading={isSubmitting}
          loadingLabel="Đang cập nhật mật khẩu..."
        >
          Cập nhật mật khẩu
        </Button>
      </div>
    </form>
  );
}
