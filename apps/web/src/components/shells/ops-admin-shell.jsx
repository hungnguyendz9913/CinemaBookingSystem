import {
  BarChart3,
  Building2,
  CalendarClock,
  Film,
  KeyRound,
  LogOut,
  Menu,
  Popcorn,
  Receipt,
  Tags,
  Ticket,
  Users,
  X,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { useAuthSession } from "../../features/auth/auth-context.jsx";
import { cn } from "../../lib/cn.js";
import { Badge } from "../ui/badge.jsx";
import { Button } from "../ui/button.jsx";

const LazyChangePasswordDialog = lazy(() =>
  import("../../features/auth/change-password-dialog.jsx").then((mod) => ({
    default: mod.ChangePasswordDialog,
  })),
);

const ROLE_META = {
  [ROLES.STAFF]: {
    badge: "Nhân viên",
    scope: "Theo cụm rạp",
    subtitle: "Nhân viên cụm rạp",
  },
  [ROLES.MANAGER]: {
    badge: "Quản lý",
    scope: "Theo cụm rạp",
    subtitle: "Quản lý cụm rạp",
  },
  [ROLES.ADMIN]: {
    badge: "Admin",
    scope: "Toàn hệ thống",
    subtitle: "Quản trị viên hệ thống",
  },
};

function getInitials(fullName) {
  if (typeof fullName !== "string" || !fullName.trim()) {
    return "?";
  }
  const parts = fullName.trim().split(/\s+/);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Strictly role-scoped sidebar entries per sitemap.md §§2, 4 & ui-prototype.md §§3.2, 5.2.
 * Admin has 9 config/operational items and NEVER a check-in link.
 * @param {string | undefined} role
 */
function getSidebarItemsForRole(role) {
  if (role === ROLES.STAFF) {
    return [
      { to: "/operations/showtimes", label: "Suất chiếu", icon: CalendarClock },
    ];
  }
  if (role === ROLES.MANAGER) {
    return [
      { to: "/operations/showtimes", label: "Suất chiếu", icon: CalendarClock },
      { to: "/operations/bookings", label: "Đặt chỗ", icon: Ticket },
      { to: "/operations/reports", label: "Báo cáo", icon: BarChart3 },
    ];
  }
  if (role === ROLES.ADMIN) {
    return [
      { to: "/admin/cinemas", label: "Cụm rạp", icon: Building2 },
      { to: "/admin/genres", label: "Thể loại", icon: Tags },
      { to: "/admin/movies", label: "Phim", icon: Film },
      { to: "/admin/prices", label: "Bảng giá", icon: Receipt },
      { to: "/admin/combos", label: "Combo bắp nước", icon: Popcorn },
      { to: "/operations/showtimes", label: "Suất chiếu", icon: CalendarClock },
      { to: "/operations/bookings", label: "Đặt chỗ", icon: Ticket },
      { to: "/admin/users", label: "Người dùng", icon: Users },
      { to: "/operations/reports", label: "Báo cáo", icon: BarChart3 },
    ];
  }
  return [];
}

function sidebarLinkClasses({ isActive }) {
  return cn(
    "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold transition-colors",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
    isActive
      ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
      : "text-[var(--foreground)] hover:bg-[var(--muted)]",
  );
}

/**
 * Shared footer block displaying the authenticated operator, password-change action, and sign-out button.
 * @param {{
 *   user: { fullName?: string, hasLocalPassword?: boolean } | null | undefined,
 *   subtitle: string,
 *   loggingOut: boolean,
 *   onOpenChangePassword: () => void,
 *   onLogout: () => void,
 * }} props
 */
function SidebarAccountFooter({
  user,
  subtitle,
  loggingOut,
  onOpenChangePassword,
  onLogout,
}) {
  const canChangeLocalPassword = Boolean(user) && user?.hasLocalPassword !== false;
  return (
    <>
      {user && (
        <div className="mb-3 flex items-center gap-2.5 px-1">
          <span
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--secondary)] text-xs font-bold text-[var(--foreground)]"
          >
            {getInitials(user.fullName)}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[var(--foreground)]">
              {user.fullName}
            </p>
            <p className="truncate text-xs text-[var(--muted-foreground)]">
              {subtitle}
            </p>
          </div>
        </div>
      )}
      {canChangeLocalPassword && (
        <Button
          variant="outline"
          className="mb-2 w-full"
          onClick={onOpenChangePassword}
        >
          <KeyRound aria-hidden="true" className="h-4 w-4 shrink-0" />
          Đổi mật khẩu
        </Button>
      )}
      <Button
        variant="outline"
        className="w-full"
        onClick={onLogout}
        loading={loggingOut}
        loadingLabel="Đang đăng xuất..."
      >
        <LogOut aria-hidden="true" className="h-4 w-4 shrink-0" />
        Đăng xuất
      </Button>
    </>
  );
}

/**
 * Responsive Operational & Admin Shell (`1280 px` persistent 240px sidebar; `768 px` collapsible drawer).
 * @param {{ children?: import("react").ReactNode }} [props]
 */
export function OpsAdminShell({ children = undefined } = {}) {
  const { user, logout } = useAuthSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const toggleBtnRef = useRef(null);
  const closeBtnRef = useRef(null);
  const prevPathRef = useRef(location.pathname);

  const items = getSidebarItemsForRole(user?.role);
  const seatMap = /^\/admin\/rooms\/[^/]+\/seat-map\/?$/.test(
    location.pathname,
  );
  const venue = location.pathname.startsWith("/admin/cinemas") || seatMap;
  const roleMeta = ROLE_META[user?.role] ?? {
    badge: "Vận hành",
    scope: "Hệ thống",
    subtitle: "Tài khoản vận hành",
  };
  const roleBannerText = `Vai trò: ${roleMeta.badge} • ${roleMeta.scope}`;

  useEffect(() => {
    if (prevPathRef.current !== location.pathname) {
      prevPathRef.current = location.pathname;
      setDrawerOpen(false);
    }
  }, [location.pathname]);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    closeBtnRef.current?.focus();

    function onKeyDown(event) {
      if (event.key === "Escape") {
        setDrawerOpen(false);
        toggleBtnRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen]);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await logout();
      setDrawerOpen(false);
      navigate("/sign-in", { replace: true });
    } catch {
      setDrawerOpen(false);
      navigate("/sign-in", { replace: true });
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
    toggleBtnRef.current?.focus();
  }

  return (
    <div className="flex min-h-screen flex-col bg-[var(--background)] text-[var(--foreground)] xl:flex-row">
      <a href="#main-content" className="skip-link">
        Chuyển đến nội dung chính
      </a>

      {/* Persistent Desktop Sidebar (>= 1280 px) */}
      <aside
        className={cn(
          "hidden w-60 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--card)] xl:flex",
          venue && "venue-sidebar",
        )}
      >
        <div className="border-b border-[var(--border-subtle)] p-4">
          <div className="flex items-center gap-2.5 text-base font-bold leading-tight text-[var(--foreground)]">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)]">
              <Film aria-hidden="true" className="h-5 w-5" />
            </span>
            <span>Cinema Operations</span>
          </div>
          <p className="mt-3 rounded-md border border-[var(--border-subtle)] bg-[var(--muted)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)]">
            {roleBannerText}
          </p>
        </div>

        <nav
          aria-label="Điều hướng vận hành"
          className="flex flex-1 flex-col gap-1 p-3"
        >
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={(s) =>
                  sidebarLinkClasses({
                    isActive:
                      s.isActive || (seatMap && item.to === "/admin/cinemas"),
                  })
                }
                data-section-active={
                  (seatMap && item.to === "/admin/cinemas") || undefined
                }
              >
                <Icon aria-hidden="true" className="h-5 w-5 shrink-0" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="border-t border-[var(--border-subtle)] p-3">
          <SidebarAccountFooter
            user={user}
            subtitle={roleMeta.subtitle}
            loggingOut={loggingOut}
            onOpenChangePassword={openChangePasswordDialog}
            onLogout={handleLogout}
          />
        </div>
      </aside>

      {/* Tablet / Compact Topbar (< 1280 px) */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-16 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--card)] px-4 md:px-6 xl:hidden">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              ref={toggleBtnRef}
              variant="outline"
              size="compact"
              aria-label="Mở menu vận hành"
              aria-expanded={drawerOpen}
              aria-controls="ops-sidebar-drawer"
              onClick={() => setDrawerOpen((prev) => !prev)}
            >
              <Menu aria-hidden="true" className="h-5 w-5 shrink-0" />
              <span>Menu</span>
            </Button>
            <span className="truncate font-bold text-[var(--foreground)]">
              Cinema Operations
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Badge variant="info">{roleMeta.badge}</Badge>
            <Button
              variant="outline"
              size="compact"
              onClick={handleLogout}
              loading={loggingOut}
              loadingLabel="Đang đăng xuất..."
            >
              <LogOut aria-hidden="true" className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline">Đăng xuất</span>
            </Button>
          </div>
        </header>

        {drawerOpen && (
          <div className="fixed inset-0 z-40 flex xl:hidden">
            <div
              aria-hidden="true"
              className="fixed inset-0 bg-slate-900/50"
              onClick={closeDrawer}
            />
            <div
              id="ops-sidebar-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="Menu vận hành"
              className="relative z-50 flex h-full w-[280px] max-w-[85vw] flex-col bg-[var(--card)] p-4 shadow-xl"
            >
              <div className="border-b border-[var(--border-subtle)] pb-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)]">
                      <Film aria-hidden="true" className="h-4 w-4" />
                    </span>
                    <span className="font-bold text-[var(--foreground)]">
                      Cinema Operations
                    </span>
                  </div>
                  <Button
                    ref={closeBtnRef}
                    variant="ghost"
                    size="icon"
                    aria-label="Đóng menu vận hành"
                    onClick={closeDrawer}
                  >
                    <X aria-hidden="true" className="h-5 w-5" />
                  </Button>
                </div>
                <p className="mt-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--muted)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)]">
                  {roleBannerText}
                </p>
              </div>

              <nav
                aria-label="Điều hướng vận hành ngăn kéo"
                className="mt-3 flex flex-1 flex-col gap-1 overflow-y-auto"
              >
                {items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      onClick={() => setDrawerOpen(false)}
                      className={(s) =>
                        sidebarLinkClasses({
                          isActive:
                            s.isActive ||
                            (seatMap && item.to === "/admin/cinemas"),
                        })
                      }
                    >
                      <Icon aria-hidden="true" className="h-5 w-5 shrink-0" />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </nav>

              <div className="border-t border-[var(--border-subtle)] pt-3">
                <SidebarAccountFooter
                  user={user}
                  subtitle={roleMeta.subtitle}
                  loggingOut={loggingOut}
                  onOpenChangePassword={openChangePasswordDialog}
                  onLogout={handleLogout}
                />
              </div>
            </div>
          </div>
        )}

        <main
          id="main-content"
          tabIndex={-1}
          className="min-w-0 flex-1 px-4 py-6 md:px-6 xl:px-8"
        >
          {children ?? <Outlet />}
        </main>
      </div>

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
