import { Link } from "react-router";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { useAuthSession } from "../features/auth/auth-context.jsx";
import { getDefaultHomeForRole } from "../features/auth/redirect.js";
import { Alert } from "../components/ui/alert.jsx";
import { Badge } from "../components/ui/badge.jsx";
import { Card } from "../components/ui/card.jsx";

/**
 * Public discovery landing shell entry (`SCR-PUB-01` foundation for Auth module).
 */
export function HomePage() {
  const { user, isAuthenticated } = useAuthSession();
  const isOperational =
    isAuthenticated &&
    (user?.role === ROLES.STAFF ||
      user?.role === ROLES.MANAGER ||
      user?.role === ROLES.ADMIN);

  return (
    <section aria-labelledby="home-heading" className="space-y-6">
      <div className="space-y-2">
        <Badge variant="neutral">Đang chiếu &amp; Lịch chiếu</Badge>
        <h1
          id="home-heading"
          className="text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
        >
          Khám phá phim và suất chiếu
        </h1>
        <p className="max-w-2xl text-base text-[var(--muted-foreground)]">
          Chào mừng đến với Cinema Booking. Đăng nhập hoặc tạo tài khoản Customer
          để quản lý hồ sơ và lịch sử đặt vé của bạn.
        </p>
      </div>

      {isAuthenticated && user?.role === ROLES.CUSTOMER && (
        <Alert variant="info" title={`Xin chào, ${user.fullName}`}>
          Bạn đang đăng nhập với vai trò Customer. Truy cập{" "}
          <Link to="/account/profile" className="font-semibold underline">
            Hồ sơ
          </Link>{" "}
          hoặc{" "}
          <Link to="/account/bookings" className="font-semibold underline">
            Lịch sử vé
          </Link>
          .
        </Alert>
      )}

      {isOperational && user && (
        <Alert
          variant="warning"
          title={`Tài khoản vận hành (${user.fullName})`}
        >
          Tài khoản nội bộ không sử dụng luồng đặt vé khách hàng. Vui lòng chuyển
          về{" "}
          <Link
            to={getDefaultHomeForRole(user.role)}
            className="font-semibold underline"
          >
            khu vực làm việc được phân quyền
          </Link>{" "}
          hoặc đăng xuất để sử dụng chế độ Khách vãng lai.
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Card className="space-y-3">
          <h2 className="text-xl font-semibold text-[var(--foreground)]">
            Tài khoản khách hàng
          </h2>
          <p className="text-sm text-[var(--muted-foreground)]">
            Đăng ký tài khoản mới chỉ với họ tên và email, xác thực qua liên kết
            24 giờ và thiết lập mật khẩu an toàn.
          </p>
          {!isAuthenticated && (
            <div className="flex flex-wrap gap-3 pt-1">
              <Link
                to="/register"
                className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)]"
              >
                Đăng ký tài khoản
              </Link>
              <Link
                to="/sign-in"
                className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card)] px-4 py-2 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--muted)]"
              >
                Đăng nhập
              </Link>
            </div>
          )}
        </Card>

        <Card className="space-y-3">
          <h2 className="text-xl font-semibold text-[var(--foreground)]">
            Tra cứu đặt chỗ
          </h2>
          <p className="text-sm text-[var(--muted-foreground)]">
            Khách vãng lai và khách hàng có thể kiểm tra thông tin vé bằng mã đặt
            chỗ mà không cần đăng nhập.
          </p>
          {!isOperational && (
            <Link
              to="/booking-lookup"
              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card)] px-4 py-2 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--muted)]"
            >
              Tra cứu vé
            </Link>
          )}
        </Card>
      </div>
    </section>
  );
}
