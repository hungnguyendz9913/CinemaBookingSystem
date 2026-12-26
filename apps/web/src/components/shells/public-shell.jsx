import { Clapperboard, Film, KeyRound, LogOut, Menu, X } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useMatch, useNavigate } from "react-router";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { useAuthSession } from "../../features/auth/auth-context.jsx";
import { getDefaultHomeForRole } from "../../features/auth/redirect.js";
import { cn } from "../../lib/cn.js";
import { Alert } from "../ui/alert.jsx";
import { Button } from "../ui/button.jsx";

const LazyChangePasswordDialog = lazy(() =>
  import("../../features/auth/change-password-dialog.jsx").then((mod) => ({
    default: mod.ChangePasswordDialog,
  })),
);

function navLinkClasses({ isActive }) {
  return cn(
    "inline-flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-semibold transition-colors",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
    isActive
      ? "bg-[var(--error-bg)] text-[var(--primary)]"
      : "text-[var(--foreground)] hover:bg-[var(--muted)]",
  );
}

/**
 * Responsive customer/public navigation shell (`360` / `768` / `1280 px`) per sitemap.md §2 & design-system.md §6.
 * @param {{ children?: import("react").ReactNode, checkoutLayout?: boolean }} [props]
 */
export function PublicShell({
  children = undefined,
  checkoutLayout = false,
} = {}) {
  const { user, isAuthenticated, lastReason, logout } = useAuthSession();
  const navigate = useNavigate();
  const location = useLocation();
  const isLookup = Boolean(useMatch("/booking-lookup"));
  const isDetail = Boolean(useMatch("/bookings/:bookingId"));
  const hideFooter = checkoutLayout || isLookup || isDetail;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const menuButtonRef = useRef(null);
  const closeButtonRef = useRef(null);
  const prevPathRef = useRef(location.pathname);

  const isCustomer = isAuthenticated && user?.role === ROLES.CUSTOMER;
  const isOperational =
    isAuthenticated &&
    (user?.role === ROLES.STAFF ||
      user?.role === ROLES.MANAGER ||
      user?.role === ROLES.ADMIN);
  const showShellPasswordChange =
    isAuthenticated &&
    user?.hasLocalPassword !== false &&
    !checkoutLayout &&
    location.pathname !== "/account/profile";

  useEffect(() => {
    if (prevPathRef.current !== location.pathname) {
      prevPathRef.current = location.pathname;
      setDrawerOpen(false);
    }
  }, [location.pathname]);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    closeButtonRef.current?.focus();

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setDrawerOpen(false);
        menuButtonRef.current?.focus();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [drawerOpen]);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await logout();
      setDrawerOpen(false);
      navigate("/", { replace: true });
    } catch {
      setDrawerOpen(false);
      // Explicit server-side logout failure is surfaced via `lastReason === "logout_failed"`.
    } finally {
      setLoggingOut(false);
    }
  }

  function openChangePasswordDialog() {
    setDrawerOpen(false);
    setChangePasswordOpen(true);
  }

  function closeDrawer() {
    setDrawerOpen(false);
    menuButtonRef.current?.focus();
  }

  const navItems = isCustomer
    ? [
        { to: "/", label: "Phim", end: true },
        { to: "/account/profile", label: "Hồ sơ", end: false },
        { to: "/account/bookings", label: "Lịch sử vé", end: false },
      ]
    : isOperational
      ? [
          { to: "/", label: "Phim", end: true },
          {
            to: getDefaultHomeForRole(user?.role),
            label: user?.role === ROLES.ADMIN ? "Quản trị" : "Vận hành",
            end: false,
          },
        ]
      : [
          { to: "/", label: "Phim", end: true },
          { to: "/booking-lookup", label: "Tra cứu vé", end: false },
          { to: "/sign-in", label: "Đăng nhập", end: false },
        ];

  return (
    <div className="flex min-h-screen flex-col bg-[var(--background)] text-[var(--foreground)]">
      <a href="#main-content" className="skip-link">
        Chuyển đến nội dung chính
      </a>

      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--card)]">
        <div
          className={cn(
            "mx-auto flex w-full items-center justify-between gap-4 px-4 md:px-6",
            checkoutLayout
              ? "min-h-[72px] max-w-[1136px] xl:px-0"
              : "min-h-16 xl:px-10 2xl:px-12",
          )}
        >
          <Link
            to="/"
            className={cn(
              "inline-flex min-h-11 items-center gap-2 rounded-lg font-bold tracking-tight text-[var(--foreground)]",
              checkoutLayout ? "text-xl" : "text-lg",
            )}
          >
            {checkoutLayout ? (
              <span className="inline-flex size-9 items-center justify-center bg-[var(--primary)] text-[var(--primary-foreground)]">
                <Clapperboard aria-hidden="true" size={18} />
              </span>
            ) : (
              <Film
                aria-hidden="true"
                className="h-6 w-6 text-[var(--primary)]"
              />
            )}
            <span>Cinema Booking</span>
          </Link>

          <nav
            aria-label="Điều hướng chính"
            className="hidden items-center gap-2 md:flex"
          >
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    navLinkClasses({
                      isActive:
                        isActive ||
                        (isDetail && item.to === "/booking-lookup") ||
                        (checkoutLayout && item.to === "/"),
                    }),
                    checkoutLayout && "rounded-none px-4",
                    checkoutLayout && item.to === "/sign-in" &&
                      "min-w-31 justify-center border border-[var(--border)]",
                  )
                }
              >
                {item.label}
              </NavLink>
            ))}

            {showShellPasswordChange && (
              <Button
                variant="outline"
                size="compact"
                onClick={openChangePasswordDialog}
              >
                <KeyRound aria-hidden="true" className="h-4 w-4" />
                Đổi mật khẩu
              </Button>
            )}

            {isAuthenticated && (
              <Button
                variant="outline"
                size="compact"
                onClick={handleLogout}
                loading={loggingOut}
                loadingLabel="Đang đăng xuất..."
              >
                <LogOut aria-hidden="true" className="h-4 w-4" />
                Đăng xuất
              </Button>
            )}
          </nav>

          <Button
            ref={menuButtonRef}
            variant="outline"
            size="icon"
            className="md:hidden"
            aria-label="Mở menu điều hướng"
            aria-expanded={drawerOpen}
            aria-controls="public-mobile-drawer"
            onClick={() => setDrawerOpen((prev) => !prev)}
          >
            <Menu aria-hidden="true" className="h-5 w-5" />
          </Button>
        </div>
      </header>

      {drawerOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div
            aria-hidden="true"
            className="fixed inset-0 bg-slate-900/50"
            onClick={closeDrawer}
          />
          <div
            id="public-mobile-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Menu điều hướng"
            className="relative z-50 flex h-full w-[280px] max-w-[85vw] flex-col bg-[var(--card)] p-4 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
              <span className="text-base font-bold text-[var(--foreground)]">
                Cinema Booking
              </span>
              <Button
                ref={closeButtonRef}
                variant="ghost"
                size="icon"
                aria-label="Đóng menu điều hướng"
                onClick={closeDrawer}
              >
                <X aria-hidden="true" className="h-5 w-5" />
              </Button>
            </div>

            {isAuthenticated && user && (
              <div className="border-b border-[var(--border-subtle)] py-3 text-sm text-[var(--muted-foreground)]">
                <p className="font-semibold text-[var(--foreground)]">
                  {user.fullName}
                </p>
                <p className="truncate">{user.email}</p>
              </div>
            )}

            <nav
              aria-label="Điều hướng di động"
              className="mt-3 flex flex-1 flex-col gap-1"
            >
              {navItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setDrawerOpen(false)}
                  className={({ isActive }) =>
                    cn(navLinkClasses({ isActive }), "w-full justify-start")
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>

            {isAuthenticated && (
              <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                {showShellPasswordChange && (
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={openChangePasswordDialog}
                  >
                    <KeyRound aria-hidden="true" className="h-4 w-4" />
                    Đổi mật khẩu
                  </Button>
                )}
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={handleLogout}
                  loading={loggingOut}
                  loadingLabel="Đang đăng xuất..."
                >
                  <LogOut aria-hidden="true" className="h-4 w-4" />
                  Đăng xuất
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      <main
        id="main-content"
        tabIndex={-1}
        className="w-full flex-1 px-4 py-6 md:px-6 xl:px-10 2xl:px-12"
      >
        {lastReason === "logout_failed" && location.pathname !== "/sign-in" && (
          <Alert
            variant="error"
            title="Đăng xuất máy chủ chưa hoàn tất"
            className="mb-4"
          >
            <p>
              Dữ liệu phiên cục bộ đã được xóa, nhưng máy chủ chưa xác nhận thu
              hồi phiên đăng nhập. Vui lòng thử lại để đảm bảo phiên trên máy
              chủ đã kết thúc.
            </p>
            <div className="mt-3">
              <Button
                type="button"
                variant="outline"
                size="compact"
                onClick={handleLogout}
                loading={loggingOut}
                loadingLabel="Đang thử đăng xuất lại..."
              >
                Thử đăng xuất lại
              </Button>
            </div>
          </Alert>
        )}
        {children ?? <Outlet />}
      </main>

      {!hideFooter && (
        <footer className="border-t border-[var(--border-subtle)] bg-[var(--card)] py-6 text-sm text-[var(--muted-foreground)]">
          <div className="mx-auto flex w-full flex-col gap-2 px-4 sm:flex-row sm:items-center sm:justify-between md:px-6 xl:px-10 2xl:px-12">
            <p className="font-medium text-[var(--foreground)]">
              Cinema Booking — Hệ thống đặt vé xem phim
            </p>
            <p>Múi giờ hiển thị: Asia/Ho_Chi_Minh · Đơn vị: VND</p>
          </div>
        </footer>
      )}
      {changePasswordOpen && (
        <Suspense fallback={null}>
          <LazyChangePasswordDialog
            open={changePasswordOpen}
            onClose={() => setChangePasswordOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
