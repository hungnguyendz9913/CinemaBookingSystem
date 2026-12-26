import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  History,
  Info,
  KeyRound,
  Link2,
  Mail,
  RefreshCw,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useBlocker, useLocation, useNavigate } from "react-router";
import { z } from "zod";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import {
  contactFullNameSchema,
  contactPhoneSchema,
  emailChangeRequestSchema,
  googleLinkStartRequestSchema,
} from "@cinema-booking-system/shared/schemas";
import { Alert } from "../../components/ui/alert.jsx";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { Confirm } from "../../components/ui/confirm-dialog.jsx";
import { Input } from "../../components/ui/input.jsx";
import { Label } from "../../components/ui/label.jsx";
import { Skeleton } from "../../components/ui/skeleton.jsx";
import { Toast } from "../../components/ui/toast.jsx";
import { useAuthSession } from "../auth/auth-context.jsx";
import { ChangePasswordForm } from "../auth/change-password-form.jsx";
import {
  isSafeGoogleAuthorizationUrl,
  navigateBrowserExternal,
} from "../auth/redirect.js";
import { mapAuthApiError } from "../auth/validation-messages.js";
import {
  patchAccountProfile,
  requestAccountEmailChange,
  startGoogleAccountLink,
} from "./api.js";
import {
  formatBookingShowtime,
  localizeAccountFieldError,
  mapAccountApiError,
  resolveAccountReadAlert,
} from "./helpers.js";
import {
  accountQueryKeys,
  useAccountProfileQuery,
  useAccountReadGuard,
  useExpired,
  useAccountAction,
} from "./queries.js";

const profileFormSchema = z.object({
  fullName: contactFullNameSchema,
  phone: z
    .string()
    .max(30, "Phone must be at most 30 characters")
    .refine(
      (value) => value === "" || contactPhoneSchema.safeParse(value).success,
      {
        message: "Phone must be 7-15 digits with optional leading +",
      },
    ),
});

/**
 * Render live dual-mailbox pending email-change progress (`DEC-09`, `BR-111`).
 * Never exposes `proposedEmail` or raw confirmation proofs.
 * @param {{ pending: { status: string, expiresAt: string, confirmed: { current: boolean, proposed: boolean } } }} props
 */
function PendingEmailChangeNotice({ pending }) {
  return (
    <Alert
      variant="info"
      title="Đang chờ xác nhận cả hai hộp thư"
      className="space-y-3"
    >
      <p>
        Yêu cầu đổi email đang chờ bạn xác nhận từ cả hộp thư hiện tại và hộp
        thư mới. Email hiện tại vẫn dùng để đăng nhập cho đến khi cả hai liên
        kết được xác nhận thành công.
      </p>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Badge variant={pending.confirmed.current ? "success" : "warning"}>
          {pending.confirmed.current ? (
            <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
          ) : (
            <Clock aria-hidden="true" className="h-3.5 w-3.5" />
          )}
          Hộp thư hiện tại:{" "}
          {pending.confirmed.current ? "Đã xác nhận" : "Chờ xác nhận"}
        </Badge>
        <Badge variant={pending.confirmed.proposed ? "success" : "warning"}>
          {pending.confirmed.proposed ? (
            <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
          ) : (
            <Clock aria-hidden="true" className="h-3.5 w-3.5" />
          )}
          Hộp thư mới:{" "}
          {pending.confirmed.proposed ? "Đã xác nhận" : "Chờ xác nhận"}
        </Badge>
      </div>
      <p className="text-xs text-[var(--muted-foreground)]">
        Hạn xác nhận (giờ Việt Nam):{" "}
        <strong className="font-semibold text-[var(--foreground)]">
          {formatBookingShowtime(pending.expiresAt)}
        </strong>
      </p>
    </Alert>
  );
}

/**
 * `SCR-ACC-01` — Customer profile & verified email-change workflow
 * (`FR-10`, `UC-09`, `BR-99`, `BR-111`, `DEC-03`, `DEC-09`, `COMMON-02/05/06/08/09/11/13`).
 */
export function AccountProfilePage() {
  const { user } = useAuthSession();
  return <ProfileEditor key={user?.id} />;
}

function ProfileEditor() {
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, authorizedRequest, updateUserProfile, captureSession } =
    useAuthSession();
  const profileQuery = useAccountProfileQuery();
  const profile = profileQuery.data ?? null;
  const profileRead = useAccountReadGuard("profile-load");
  const profileLoadAlert = resolveAccountReadAlert(
    profileRead.alert,
    profileQuery.isError,
    profileQuery.error,
    "profile-load",
  );
  const save = useAccountAction("profile-save");
  const retry = useAccountAction("email-change");
  const pending = profile?.pendingEmailChange;
  const expired = useExpired(pending?.expiresAt);
  const { refetch } = profileQuery;
  useEffect(() => {
    if (expired) void refetch();
  }, [expired, refetch]);
  const [attempt, setAttempt] = useState(
    /** @type {Record<string, unknown> | null} */ (null),
  );

  const [toastMessage, setToastMessage] = useState(
    /** @type {string | null} */ (
      location.state?.googleLinkedNotice
        ? "Đã liên kết tài khoản Google thành công."
        : null
    ),
  );
  const [localProfileAlert, setProfileAlert] = useState(
    /** @type {any} */ (null),
  );
  const [showEmailChangeForm, setShowEmailChangeForm] = useState(false);
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [localEmailAlert, setEmailChangeAlert] = useState(
    /** @type {any} */ (null),
  );
  const [showGoogleLinkForm, setShowGoogleLinkForm] = useState(false);
  const [showGoogleLinkPassword, setShowGoogleLinkPassword] = useState(false);
  const [googleLinkAlert, setGoogleLinkAlert] = useState(
    /** @type {any} */ (null),
  );

  const profileAlert = localProfileAlert ?? save.alert;
  const emailChangeAlert = localEmailAlert ?? retry.alert;
  const canChangeLocalPassword =
    Boolean(profile?.canChangeEmail) && user?.hasLocalPassword !== false;
  const googleAccount = profile?.googleAccount ?? {
    linked: false,
    linkedAt: null,
    canLink: false,
  };

  useEffect(() => {
    if (location.state?.googleLinkedNotice) {
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.pathname, location.state, navigate]);

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, dirtyFields, isDirty, isSubmitting },
  } = useForm({
    resolver: zodResolver(profileFormSchema),
    defaultValues: {
      fullName: "",
      phone: "",
    },
  });

  const emailForm = useForm({
    resolver: zodResolver(emailChangeRequestSchema),
    defaultValues: {
      newEmail: "",
      currentPassword: "",
    },
  });

  const googleLinkForm = useForm({
    resolver: zodResolver(googleLinkStartRequestSchema),
    defaultValues: {
      currentPassword: "",
    },
  });

  useEffect(() => {
    if (!profile) return;
    reset(
      {
        fullName: profile.fullName ?? "",
        phone: profile.phone ?? "",
      },
      { keepDirtyValues: true },
    );
  }, [profile, reset]);

  // `COMMON-09`: protect unsaved edits against accidental SPA or browser exit
  const hasUnsavedChanges =
    isDirty ||
    emailForm.formState.isDirty ||
    googleLinkForm.formState.isDirty;
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      hasUnsavedChanges && currentLocation.pathname !== nextLocation.pathname,
  );

  useEffect(() => {
    if (!hasUnsavedChanges) return undefined;
    /** @param {BeforeUnloadEvent} event */
    function handleBeforeUnload(event) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedChanges]);

  async function onSubmitProfile(values) {
    if (
      !profile ||
      attempt ||
      save.blocked ||
      save.sending ||
      retry.sending ||
      profileQuery.isFetching ||
      profileQuery.isError
    )
      return;
    setProfileAlert(null);
    setToastMessage(null);

    const normalizedFullName = values.fullName.trim();
    const rawPhone = values.phone;
    /** @type {{ fullName?: string, phone?: string | null }} */
    const patch = {};

    if (dirtyFields.fullName && normalizedFullName !== profile.fullName) {
      patch.fullName = normalizedFullName;
    }

    const currentPhone = profile.phone ?? "";
    if (dirtyFields.phone && rawPhone !== currentPhone) {
      patch.phone = rawPhone === "" ? null : contactPhoneSchema.parse(rawPhone);
    }

    if (Object.keys(patch).length === 0) {
      reset({ fullName: profile.fullName, phone: currentPhone });
      return;
    }

    if (!save.begin()) return;
    const isCurrent = captureSession();
    try {
      const updated = await patchAccountProfile(authorizedRequest, patch);
      if (!isCurrent()) return;
      save.finish();
      if (!mounted.current) return;
      queryClient.setQueryData(accountQueryKeys.profile(user?.id), updated);
      updateUserProfile({ fullName: updated.fullName });
      reset({
        fullName: updated.fullName ?? "",
        phone: updated.phone ?? "",
      });
      setToastMessage("Đã cập nhật hồ sơ thành công.");
    } catch (err) {
      if (!isCurrent()) return;
      const alert = mapAccountApiError(err, "profile-save");
      save.finish(alert);
      if (!mounted.current) return;
      if (
        err?.code === ERROR_CODES.VALIDATION_ERROR &&
        Array.isArray(err.details)
      ) {
        for (const item of err.details) {
          if (item.field === "fullName" || item.field === "phone") {
            setError(item.field, {
              type: "server",
              message: item.message,
            });
          }
        }
        return;
      }
      if (alert.unknownOutcome) setAttempt(patch);
      setProfileAlert(
        alert.unknownOutcome || alert.retryAfterSeconds ? null : alert,
      );
    }
  }

  function handleResetProfile() {
    if (!profile) return;
    setProfileAlert(null);
    reset({
      fullName: profile.fullName ?? "",
      phone: profile.phone ?? "",
    });
  }

  async function onSubmitEmailChange(values) {
    if (
      save.sending ||
      retry.blocked ||
      emailChangeAlert?.unknownOutcome ||
      profileQuery.isFetching ||
      profileQuery.isError
    )
      return;
    if (!retry.begin()) return;
    const isCurrent = captureSession();
    setEmailChangeAlert(null);
    setToastMessage(null);

    try {
      const progress = await requestAccountEmailChange(authorizedRequest, {
        newEmail: values.newEmail,
        currentPassword: values.currentPassword,
      });

      if (!isCurrent()) return;
      retry.finish();
      queryClient.setQueryData(
        accountQueryKeys.profile(user?.id),
        /** @param {any} prev */
        (prev) =>
          prev && typeof prev === "object"
            ? {
                ...prev,
                pendingEmailChange: progress,
              }
            : prev,
      );
      if (!mounted.current) return;
      emailForm.reset({ newEmail: "", currentPassword: "" });
      setShowEmailChangeForm(false);
      setToastMessage(
        "Đã gửi liên kết xác nhận đến cả hộp thư hiện tại và hộp thư mới. Vui lòng kiểm tra cả hai hộp thư trong vòng 30 phút.",
      );
    } catch (err) {
      if (!isCurrent()) return;
      const alert = mapAccountApiError(err, "email-change");
      retry.finish(alert);
      if (!mounted.current) return;
      if (
        err?.code === ERROR_CODES.VALIDATION_ERROR &&
        Array.isArray(err.details)
      ) {
        for (const item of err.details) {
          if (item.field === "newEmail" || item.field === "currentPassword") {
            emailForm.setError(item.field, {
              type: "server",
              message: item.message,
            });
          }
        }
        return;
      }

      if (alert.unknownOutcome) emailForm.resetField("currentPassword");
      setEmailChangeAlert(
        alert.unknownOutcome || alert.retryAfterSeconds ? null : alert,
      );
    }
  }

  async function onSubmitGoogleLink(values) {
    if (
      save.sending ||
      retry.sending ||
      profileQuery.isFetching ||
      profileQuery.isError
    ) {
      return;
    }
    setGoogleLinkAlert(null);
    setToastMessage(null);
    const isCurrent = captureSession();
    try {
      const result = await startGoogleAccountLink(authorizedRequest, {
        currentPassword: values.currentPassword,
      });
      if (!isCurrent() || !mounted.current) return;
      const authorizationUrl = result?.authorizationUrl;
      if (!isSafeGoogleAuthorizationUrl(authorizationUrl)) {
        setGoogleLinkAlert(
          mapAuthApiError(
            { status: 401, code: ERROR_CODES.AUTH_OAUTH_INVALID },
            "google_link",
          ),
        );
        return;
      }
      // Clear dirty password form before external redirect so beforeunload guard does not block consent navigation.
      googleLinkForm.reset({ currentPassword: "" });
      navigateBrowserExternal(authorizationUrl);
    } catch (err) {
      if (!isCurrent() || !mounted.current) return;
      if (
        err?.code === ERROR_CODES.VALIDATION_ERROR &&
        Array.isArray(err.details)
      ) {
        for (const item of err.details) {
          if (item.field === "currentPassword") {
            googleLinkForm.setError("currentPassword", {
              type: "server",
              message: item.message,
            });
          }
        }
        return;
      }
      setGoogleLinkAlert(mapAuthApiError(err, "google_link"));
    }
  }

  /** @param {"profile" | "email"} kind */
  async function reconcile(kind) {
    if (profileRead.isBlockedNow()) return;
    const isCurrent = captureSession();
    const { data, isSuccess } = await refetch();
    if (!isCurrent() || !mounted.current || !isSuccess || !data) return;
    if (kind === "email") {
      retry.finish();
      setEmailChangeAlert(null);
      if (data.pendingEmailChange) {
        emailForm.reset();
        setShowEmailChangeForm(false);
        setToastMessage(
          "Có yêu cầu đang chờ. Hãy kiểm tra cả hai hộp thư trước khi tạo yêu cầu thay thế.",
        );
      }
      return;
    }
    save.finish();
    if (!attempt) return;
    if (Object.entries(attempt).every(([key, value]) => data[key] === value)) {
      updateUserProfile({ fullName: data.fullName });
      reset({ fullName: data.fullName, phone: data.phone ?? "" });
      setToastMessage("Hồ sơ hiện tại đã khớp với thông tin bạn gửi.");
    } else {
      setToastMessage(
        "Hồ sơ hiện tại khác thông tin bạn gửi. Hãy kiểm tra bản nháp trước khi lưu.",
      );
    }
    setProfileAlert(null);
    setAttempt(null);
  }

  return (
    <section
      aria-labelledby="account-profile-heading"
      className="mx-auto my-2 w-full max-w-2xl space-y-6 sm:my-6"
    >
      {blocker.state === "blocked" && (
        <Confirm
          confirmLabel="Rời trang"
          onCancel={() => blocker.reset()}
          onConfirm={() => blocker.proceed()}
        >
          Bạn có thay đổi chưa lưu trong hồ sơ. Rời khỏi trang này sẽ hủy các
          chỉnh sửa chưa được lưu.
        </Confirm>
      )}

      <Toast message={toastMessage} onDismiss={() => setToastMessage(null)} />

      <Card className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4 sm:flex-nowrap">
          <div className="min-w-0 flex-1 space-y-1">
            <h1
              id="account-profile-heading"
              className="text-2xl font-bold tracking-tight text-[var(--foreground)] sm:text-[28px]"
            >
              Hồ sơ cá nhân
            </h1>
            <p className="text-sm text-[var(--muted-foreground)]">
              Quản lý thông tin liên hệ và trạng thái xác thực email của tài
              khoản khách hàng.
            </p>
          </div>

          {profile && (
            <Badge
              variant={profile.emailVerified ? "success" : "warning"}
              className="shrink-0 whitespace-nowrap"
            >
              <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
              {profile.emailVerified
                ? "Email: Đã xác thực"
                : "Email: Chưa xác thực"}
            </Badge>
          )}
        </div>

        {profileQuery.isPending && (
          <div
            role="status"
            aria-live="polite"
            aria-label="Đang tải thông tin hồ sơ"
            className="space-y-4"
          >
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
            <div className="flex gap-3">
              <Skeleton className="h-11 w-32" />
              <Skeleton className="h-11 w-24" />
            </div>
          </div>
        )}

        {profile && profileQuery.isFetching && !profileQuery.isPending && (
          <p
            role="status"
            aria-live="polite"
            className="text-xs font-medium text-[var(--muted-foreground)]"
          >
            Đang làm mới thông tin hồ sơ...
          </p>
        )}

        {profileLoadAlert && (
          <Alert
            variant={profileLoadAlert.variant}
            title={profileLoadAlert.title}
          >
            <p>{profileLoadAlert.message}</p>
            {profile && (
              <p className="mt-1 text-xs">
                Dữ liệu hồ sơ hiển thị bên dưới được tải trước đó và có thể đã
                cũ.
              </p>
            )}
            <div className="mt-3">
              <Button
                type="button"
                variant="outline"
                size="compact"
                disabled={profileRead.blocked || profileQuery.isFetching}
                onClick={() => {
                  if (!profileRead.isBlockedNow()) void profileQuery.refetch();
                }}
              >
                <RefreshCw aria-hidden="true" className="h-4 w-4" />
                Thử lại
              </Button>
            </div>
          </Alert>
        )}

        {profile && (
          <>
            {profileAlert && (
              <Alert variant={profileAlert.variant} title={profileAlert.title}>
                <p>{profileAlert.message}</p>
                {profileAlert.unknownOutcome && (
                  <div className="mt-3">
                    <Button
                      type="button"
                      variant="outline"
                      size="compact"
                      disabled={profileQuery.isFetching || profileRead.blocked}
                      onClick={() => void reconcile("profile")}
                    >
                      <RefreshCw aria-hidden="true" className="h-4 w-4" />
                      Kiểm tra trạng thái mới nhất
                    </Button>
                  </div>
                )}
              </Alert>
            )}

            <form
              onSubmit={(event) => handleSubmit(onSubmitProfile)(event)}
              noValidate
              className="space-y-5"
            >
              <div className="space-y-2">
                <Label htmlFor="profile-full-name" required>
                  Họ và tên
                </Label>
                <Input
                  id="profile-full-name"
                  type="text"
                  autoComplete="name"
                  maxLength={150}
                  invalid={Boolean(errors.fullName)}
                  aria-describedby={
                    errors.fullName
                      ? "profile-full-name-error profile-full-name-help"
                      : "profile-full-name-help"
                  }
                  readOnly={!!attempt || isSubmitting}
                  {...register("fullName")}
                />
                <p
                  id="profile-full-name-help"
                  className="text-xs text-[var(--muted-foreground)]"
                >
                  Thông tin hồ sơ được phép cập nhật
                </p>
                {errors.fullName && (
                  <p
                    id="profile-full-name-error"
                    role="alert"
                    className="text-sm font-medium text-[var(--error-fg)]"
                  >
                    {localizeAccountFieldError(
                      "fullName",
                      errors.fullName.message,
                    )}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="profile-phone">Số điện thoại</Label>
                <Input
                  id="profile-phone"
                  type="tel"
                  autoComplete="tel"
                  placeholder="Ví dụ: 0901234567 hoặc +84901234567"
                  maxLength={30}
                  invalid={Boolean(errors.phone)}
                  aria-describedby={
                    errors.phone
                      ? "profile-phone-error profile-phone-help"
                      : "profile-phone-help"
                  }
                  readOnly={!!attempt || isSubmitting}
                  {...register("phone")}
                />
                <p
                  id="profile-phone-help"
                  className="text-xs text-[var(--muted-foreground)]"
                >
                  Tùy chọn (7–15 chữ số, có thể bắt đầu bằng +). Để trống rồi
                  lưu để xóa số điện thoại đã lưu.
                </p>
                {errors.phone && (
                  <p
                    id="profile-phone-error"
                    role="alert"
                    className="text-sm font-medium text-[var(--error-fg)]"
                  >
                    {localizeAccountFieldError("phone", errors.phone.message)}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="profile-email">Email</Label>
                <Input
                  id="profile-email"
                  type="email"
                  value={profile.email}
                  readOnly
                  disabled
                  aria-describedby="profile-email-help"
                />
                <p
                  id="profile-email-help"
                  className="text-xs text-[var(--muted-foreground)]"
                >
                  Các đơn đặt vé đã tạo trước đây vẫn giữ nguyên thông tin liên
                  hệ tại thời điểm đặt vé.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
                  <Button
                    type="submit"
                    loading={isSubmitting}
                    loadingLabel="Đang lưu thay đổi..."
                    disabled={
                      !isDirty ||
                      save.blocked ||
                      save.sending ||
                      !!save.alert?.unknownOutcome ||
                      retry.sending ||
                      isSubmitting ||
                      !!attempt ||
                      profileQuery.isFetching ||
                      profileQuery.isError
                    }
                  >
                    Lưu thay đổi
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={handleResetProfile}
                    disabled={
                      !isDirty ||
                      isSubmitting ||
                      !!attempt ||
                      profileQuery.isFetching ||
                      profileQuery.isError
                    }
                  >
                    Hủy sửa
                  </Button>
                </div>

                <Link
                  to="/account/bookings"
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--card)] px-3.5 py-2 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                >
                  <History aria-hidden="true" className="h-4 w-4" />
                  Lịch sử đặt vé
                </Link>
              </div>
            </form>
          </>
        )}
      </Card>

      {profile && (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--foreground)]">
                <Mail
                  aria-hidden="true"
                  className="h-5 w-5 text-[var(--primary)]"
                />
                Địa chỉ email đăng nhập
              </h2>
              <p className="text-sm text-[var(--muted-foreground)]">
                Đổi email yêu cầu xác thực lại mật khẩu hiện tại và xác nhận từ
                cả hai hộp thư (hiện tại và mới) trong 30 phút.
              </p>
            </div>

            {profile.canChangeEmail && !showEmailChangeForm && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  googleLinkForm.reset({ currentPassword: "" });
                  setGoogleLinkAlert(null);
                  setShowGoogleLinkForm(false);
                  setEmailChangeAlert(null);
                  setShowEmailChangeForm(true);
                }}
              >
                Đổi email
              </Button>
            )}
          </div>

          {pending && !expired && (
            <PendingEmailChangeNotice pending={pending} />
          )}

          {!profile.canChangeEmail && (
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--muted)] px-4 py-3 text-sm text-[var(--muted-foreground)]">
              <Info
                aria-hidden="true"
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--foreground)]"
              />
              <p>
                Tài khoản hiện không có mật khẩu cục bộ (ví dụ tài khoản chỉ
                đăng nhập bằng Google) nên chưa hỗ trợ đổi email tại đây. Email
                hiện tại vẫn được giữ nguyên.
              </p>
            </div>
          )}

          {profile.canChangeEmail && showEmailChangeForm && (
            <div className="space-y-4 border-t border-[var(--border-subtle)] pt-4">
              {pending && !expired && (
                <Alert variant="warning" title="Thay thế yêu cầu đang chờ">
                  Gửi yêu cầu đổi email mới sẽ vô hiệu hóa cả hai liên kết xác
                  nhận trước đó. Giới hạn tối đa 1 yêu cầu mỗi 60 giây và 5 yêu
                  cầu mỗi giờ.
                </Alert>
              )}

              {emailChangeAlert && (
                <Alert
                  variant={emailChangeAlert.variant}
                  title={emailChangeAlert.title}
                >
                  <p>{emailChangeAlert.message}</p>
                  {emailChangeAlert.unknownOutcome && (
                    <div className="mt-3">
                      <Button
                        type="button"
                        variant="outline"
                        size="compact"
                        disabled={profileQuery.isFetching || profileRead.blocked}
                        onClick={() => void reconcile("email")}
                      >
                        <RefreshCw aria-hidden="true" className="h-4 w-4" />
                        Kiểm tra trạng thái mới nhất
                      </Button>
                    </div>
                  )}
                </Alert>
              )}

              <form
                onSubmit={(event) =>
                  emailForm.handleSubmit(onSubmitEmailChange)(event)
                }
                noValidate
                className="space-y-4"
              >
                <div className="space-y-2">
                  <Label htmlFor="email-change-new-email" required>
                    Email mới
                  </Label>
                  <Input
                    id="email-change-new-email"
                    type="email"
                    autoComplete="email"
                    placeholder="email-moi@example.com"
                    invalid={Boolean(emailForm.formState.errors.newEmail)}
                    aria-describedby={
                      emailForm.formState.errors.newEmail
                        ? "email-change-new-email-error"
                        : undefined
                    }
                    {...emailForm.register("newEmail")}
                  />
                  {emailForm.formState.errors.newEmail && (
                    <p
                      id="email-change-new-email-error"
                      role="alert"
                      className="text-sm font-medium text-[var(--error-fg)]"
                    >
                      {localizeAccountFieldError(
                        "newEmail",
                        emailForm.formState.errors.newEmail.message,
                      )}
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="email-change-password" required>
                    Mật khẩu hiện tại
                  </Label>
                  <div className="relative flex items-center">
                    <Input
                      id="email-change-password"
                      type={showCurrentPassword ? "text" : "password"}
                      autoComplete="current-password"
                      placeholder="Nhập mật khẩu hiện tại để xác thực"
                      className="pr-12"
                      invalid={Boolean(
                        emailForm.formState.errors.currentPassword,
                      )}
                      aria-describedby={
                        emailForm.formState.errors.currentPassword
                          ? "email-change-password-error"
                          : undefined
                      }
                      {...emailForm.register("currentPassword")}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="absolute right-0.5"
                      aria-label={
                        showCurrentPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"
                      }
                      onClick={() => setShowCurrentPassword((prev) => !prev)}
                    >
                      {showCurrentPassword ? (
                        <EyeOff aria-hidden="true" className="h-5 w-5" />
                      ) : (
                        <Eye aria-hidden="true" className="h-5 w-5" />
                      )}
                    </Button>
                  </div>
                  {emailForm.formState.errors.currentPassword && (
                    <p
                      id="email-change-password-error"
                      role="alert"
                      className="text-sm font-medium text-[var(--error-fg)]"
                    >
                      {localizeAccountFieldError(
                        "currentPassword",
                        emailForm.formState.errors.currentPassword.message,
                      )}
                    </p>
                  )}
                </div>

                <p className="text-xs text-[var(--muted-foreground)]">
                  Sau khi cả hai hộp thư đều được xác nhận, toàn bộ phiên đăng
                  nhập trên mọi thiết bị sẽ kết thúc để bảo mật tài khoản.
                </p>

                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="submit"
                    disabled={
                      save.sending ||
                      retry.blocked ||
                      retry.sending ||
                      !!emailChangeAlert?.unknownOutcome ||
                      profileQuery.isFetching ||
                      profileQuery.isError
                    }
                    loading={emailForm.formState.isSubmitting}
                    loadingLabel="Đang gửi liên kết xác nhận..."
                  >
                    Gửi liên kết xác nhận
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={
                      emailForm.formState.isSubmitting ||
                      !!emailChangeAlert?.unknownOutcome
                    }
                    onClick={() => {
                      emailForm.reset({ newEmail: "", currentPassword: "" });
                      setEmailChangeAlert(null);
                      setShowEmailChangeForm(false);
                    }}
                  >
                    Hủy
                  </Button>
                </div>
              </form>
            </div>
          )}
        </Card>
      )}

      {profile && (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--foreground)]">
                  <Link2
                    aria-hidden="true"
                    className="h-5 w-5 text-[var(--primary)]"
                  />
                  Tài khoản Google
                </h2>
                <Badge
                  variant={googleAccount.linked ? "success" : "neutral"}
                  className="shrink-0 whitespace-nowrap"
                >
                  {googleAccount.linked && (
                    <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
                  )}
                  {googleAccount.linked
                    ? "Đã liên kết Google"
                    : "Chưa liên kết Google"}
                </Badge>
              </div>
              <p className="text-sm text-[var(--muted-foreground)]">
                {googleAccount.linked
                  ? "Bạn có thể dùng tài khoản Google đã liên kết để đăng nhập. Thay đổi email trên Google không làm thay đổi email đăng nhập tại hệ thống và hiện chưa hỗ trợ hủy liên kết."
                  : googleAccount.canLink
                    ? "Liên kết tài khoản Google có cùng địa chỉ email đã xác thực để đăng nhập nhanh hơn. Bạn cần xác nhận mật khẩu hiện tại trước khi chuyển sang Google."
                    : "Liên kết tài khoản Google hiện chưa khả dụng cho tài khoản này."}
              </p>
              {googleAccount.linked && googleAccount.linkedAt && (
                <p className="text-xs text-[var(--muted-foreground)]">
                  Thời điểm liên kết (giờ Việt Nam):{" "}
                  <strong className="font-semibold text-[var(--foreground)]">
                    {formatBookingShowtime(googleAccount.linkedAt)}
                  </strong>
                </p>
              )}
            </div>

            {googleAccount.canLink && !showGoogleLinkForm && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  emailForm.reset({ newEmail: "", currentPassword: "" });
                  setEmailChangeAlert(null);
                  setShowEmailChangeForm(false);
                  setGoogleLinkAlert(null);
                  setShowGoogleLinkForm(true);
                }}
              >
                Liên kết Google
              </Button>
            )}
          </div>

          {googleAccount.canLink && showGoogleLinkForm && (
            <div className="space-y-4 border-t border-[var(--border-subtle)] pt-4">
              {googleLinkAlert && (
                <Alert
                  variant={googleLinkAlert.variant}
                  title={googleLinkAlert.title}
                >
                  <p>{googleLinkAlert.message}</p>
                </Alert>
              )}

              <form
                onSubmit={(event) =>
                  googleLinkForm.handleSubmit(onSubmitGoogleLink)(event)
                }
                noValidate
                className="space-y-4"
              >
                <div className="space-y-2">
                  <Label htmlFor="google-link-password" required>
                    Mật khẩu hiện tại
                  </Label>
                  <div className="relative flex items-center">
                    <Input
                      id="google-link-password"
                      type={showGoogleLinkPassword ? "text" : "password"}
                      autoComplete="current-password"
                      placeholder="Nhập mật khẩu hiện tại để xác nhận liên kết"
                      className="pr-12"
                      invalid={Boolean(
                        googleLinkForm.formState.errors.currentPassword,
                      )}
                      aria-describedby={
                        googleLinkForm.formState.errors.currentPassword
                          ? "google-link-password-error"
                          : undefined
                      }
                      {...googleLinkForm.register("currentPassword")}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="absolute right-0.5"
                      aria-label={
                        showGoogleLinkPassword
                          ? "Ẩn mật khẩu"
                          : "Hiện mật khẩu"
                      }
                      onClick={() =>
                        setShowGoogleLinkPassword((prev) => !prev)
                      }
                    >
                      {showGoogleLinkPassword ? (
                        <EyeOff aria-hidden="true" className="h-5 w-5" />
                      ) : (
                        <Eye aria-hidden="true" className="h-5 w-5" />
                      )}
                    </Button>
                  </div>
                  {googleLinkForm.formState.errors.currentPassword && (
                    <p
                      id="google-link-password-error"
                      role="alert"
                      className="text-sm font-medium text-[var(--error-fg)]"
                    >
                      {localizeAccountFieldError(
                        "currentPassword",
                        googleLinkForm.formState.errors.currentPassword.message,
                      )}
                    </p>
                  )}
                </div>

                <p className="text-xs text-[var(--muted-foreground)]">
                  Tài khoản Google được chọn phải có email đã xác thực trùng
                  khớp với email hiện tại ({profile.email}).
                </p>

                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="submit"
                    disabled={
                      save.sending ||
                      retry.sending ||
                      profileQuery.isFetching ||
                      profileQuery.isError
                    }
                    loading={googleLinkForm.formState.isSubmitting}
                    loadingLabel="Đang chuyển sang Google..."
                  >
                    Tiếp tục xác nhận với Google
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={googleLinkForm.formState.isSubmitting}
                    onClick={() => {
                      googleLinkForm.reset({ currentPassword: "" });
                      setGoogleLinkAlert(null);
                      setShowGoogleLinkForm(false);
                    }}
                  >
                    Hủy
                  </Button>
                </div>
              </form>
            </div>
          )}
        </Card>
      )}

      {profile && (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--foreground)]">
                <KeyRound
                  aria-hidden="true"
                  className="h-5 w-5 text-[var(--primary)]"
                />
                Đổi mật khẩu
              </h2>
              <p className="text-sm text-[var(--muted-foreground)]">
                Sau khi đổi mật khẩu, toàn bộ phiên đăng nhập hiện tại sẽ kết
                thúc để bảo vệ tài khoản.
              </p>
            </div>
          </div>

          <div className="border-t border-[var(--border-subtle)] pt-4">
            {canChangeLocalPassword ? (
              showEmailChangeForm || showGoogleLinkForm ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--muted)] px-4 py-3 text-sm text-[var(--muted-foreground)]">
                  <p>
                    {showEmailChangeForm
                      ? "Hoàn tất hoặc hủy biểu mẫu đổi email trước khi cập nhật mật khẩu."
                      : "Hoàn tất hoặc hủy biểu mẫu liên kết Google trước khi cập nhật mật khẩu."}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="compact"
                    onClick={() => {
                      emailForm.reset({ newEmail: "", currentPassword: "" });
                      setEmailChangeAlert(null);
                      setShowEmailChangeForm(false);
                      googleLinkForm.reset({ currentPassword: "" });
                      setGoogleLinkAlert(null);
                      setShowGoogleLinkForm(false);
                    }}
                  >
                    Chuyển sang đổi mật khẩu
                  </Button>
                </div>
              ) : (
                <ChangePasswordForm idPrefix="profile-change-password" />
              )
            ) : (
              <Alert variant="info" title="Đăng nhập bằng Google">
                <p>
                  Tài khoản này đang sử dụng đăng nhập bằng Google và không hỗ
                  trợ đổi mật khẩu trực tiếp.
                </p>
              </Alert>
            )}
          </div>
        </Card>
      )}
    </section>
  );
}
