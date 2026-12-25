import { KeyRound, ShieldCheck, UserCircle2 } from "lucide-react";
import { Alert } from "../components/ui/alert.jsx";
import { Badge } from "../components/ui/badge.jsx";
import { Card } from "../components/ui/card.jsx";
import { useAuthSession } from "../features/auth/auth-context.jsx";
import { ChangePasswordForm } from "../features/auth/change-password-form.jsx";

/**
 * SCR-ACC-01 — Customer profile & local account security settings (`FR-10`, `UC-08`, `BR-109`, `D-12`).
 * Preserves `<h1>Hồ sơ cá nhân</h1>` baseline heading and conditionally renders the local password-change form.
 */
export function AccountProfilePage() {
  const { user } = useAuthSession();
  const canChangeLocalPassword = user?.hasLocalPassword !== false;

  return (
    <section
      aria-labelledby="account-profile-heading"
      className="mx-auto w-full max-w-4xl space-y-6"
    >
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="neutral">SCR-ACC-01</Badge>
          {user?.role && <Badge variant="info">{user.role}</Badge>}
        </div>
        <h1
          id="account-profile-heading"
          className="text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
        >
          Hồ sơ cá nhân
        </h1>
        <p className="text-sm text-[var(--muted-foreground)]">
          Quản lý thông tin tài khoản khách hàng và bảo mật mật khẩu đăng nhập
          của bạn.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <Card className="space-y-4 lg:col-span-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--secondary)] text-[var(--foreground)]">
              <UserCircle2 aria-hidden="true" className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-bold text-[var(--foreground)]">
                Thông tin tài khoản
              </h2>
              <p className="text-xs text-[var(--muted-foreground)]">
                Thông tin định danh đã xác thực
              </p>
            </div>
          </div>

          <dl className="space-y-3 border-t border-[var(--border-subtle)] pt-4 text-sm">
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-[var(--muted-foreground)]">
                Họ và tên
              </dt>
              <dd className="mt-1 font-semibold text-[var(--foreground)]">
                {user?.fullName ?? "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-[var(--muted-foreground)]">
                Email
              </dt>
              <dd className="mt-1 break-all font-medium text-[var(--foreground)]">
                {user?.email ?? "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-[var(--muted-foreground)]">
                Trạng thái email
              </dt>
              <dd className="mt-1 inline-flex items-center gap-1.5 font-medium text-[var(--success-fg)]">
                <ShieldCheck aria-hidden="true" className="h-4 w-4 shrink-0" />
                Đã xác thực
              </dd>
            </div>
          </dl>
        </Card>

        <Card className="space-y-4 lg:col-span-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--error-bg)] text-[var(--primary)]">
              <KeyRound aria-hidden="true" className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-bold text-[var(--foreground)]">
                Đổi mật khẩu
              </h2>
              <p className="text-xs text-[var(--muted-foreground)]">
                Sau khi đổi mật khẩu, toàn bộ phiên đăng nhập hiện tại sẽ kết
                thúc để bảo vệ tài khoản.
              </p>
            </div>
          </div>

          <div className="border-t border-[var(--border-subtle)] pt-4">
            {canChangeLocalPassword ? (
              <ChangePasswordForm idPrefix="profile-change-password" />
            ) : (
              <Alert
                variant="info"
                title="Đăng nhập bằng Google"
              >
                <p>
                  Tài khoản này đang sử dụng đăng nhập bằng Google và hiện chưa
                  có mật khẩu cục bộ để thay đổi.
                </p>
              </Alert>
            )}
          </div>
        </Card>
      </div>
    </section>
  );
}
