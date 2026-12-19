import {
  BarChart3,
  Building2,
  CalendarClock,
  Film,
  LogOut,
  Menu,
  Popcorn,
  Receipt,
  Tags,
  Ticket,
  Users,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { useAuthSession } from "../../features/auth/auth-context.jsx";
import { cn } from "../../lib/cn.js";
import { Badge } from "../ui/badge.jsx";
import { Button } from "../ui/button.jsx";

const ROLE_LABELS = {
  [ROLES.STAFF]: "Nhân viên",
  [ROLES.MANAGER]: "Quản lý",
  [ROLES.ADMIN]: "Quản trị viên",
};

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
      { to: "/admin/combos", label: "Combo", icon: Popcorn },
      { to: "/admin/users", label: "Người dùng", icon: Users },
      { to: "/operations/showtimes", label: "Suất chiếu", icon: CalendarClock },
      { to: "/operations/bookings", label: "Đặt chỗ", icon: Ticket },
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
      ? "bg-[var(--error-bg)] text-[var(--primary)] underline decoration-2 underline-offset-4"
      : "text-[var(--foreground)] hover:bg-[var(--muted)]",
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
  const [loggingOut, setLoggingOut] = useState(false);
  const toggleBtnRef = useRef(null);
  const closeBtnRef = useRef(null);
  const prevPathRef = useRef(location.pathname);

  const items = getSidebarItemsForRole(user?.role);
  const seatMap = /^\/admin\/rooms\/[^/]+\/seat-map\/?$/.test(
    location.pathname,
  );
  const venue = location.pathname.startsWith("/admin/cinemas") || seatMap;
  const roleLabel = ROLE_LABELS[user?.role] ?? "Vận hành";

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
          <div className="flex items-center gap-2 text-base font-bold text-[var(--foreground)]">
            <Film
              aria-hidden="true"
              className="h-5 w-5 text-[var(--primary)]"
            />
            <span>Cinema Operations</span>
          </div>
          {venue ? (
            <p className="mt-2 border border-border-subtle bg-muted py-1 text-center text-sm text-muted-foreground">
              Vai trò: Admin • Toàn hệ thống
            </p>
          ) : (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Badge variant="info">{roleLabel}</Badge>
            </div>
          )}
          {user && !venue && (
            <p className="mt-2 truncate text-xs text-[var(--muted-foreground)]">
              {user.fullName}
            </p>
          )}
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
          {venue && (
            <div className="mb-3 flex items-center gap-3 text-sm">
              <span
                className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary font-bold"
                aria-hidden
              >
                {user.fullName
                  ?.trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((word) => word[0])
                  .join("")
                  .toUpperCase()}
              </span>
              <div className="min-w-0">
                <p className="truncate font-bold">{user.fullName}</p>
                <p className="text-muted-foreground">Quản trị viên hệ thống</p>
              </div>
            </div>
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
      </aside>

      {/* Tablet / Compact Topbar (< 1280 px) */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-16 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--card)] px-4 md:px-6 xl:hidden">
          <div className="flex items-center gap-3">
            <Button
              ref={toggleBtnRef}
              variant="outline"
              size="compact"
              aria-label="Mở menu vận hành"
              aria-expanded={drawerOpen}
              aria-controls="ops-sidebar-drawer"
              onClick={() => setDrawerOpen((prev) => !prev)}
            >
              <Menu aria-hidden="true" className="h-5 w-5" />
              <span>Menu</span>
            </Button>
            <span className="font-bold text-[var(--foreground)]">
              Cinema Operations
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Badge variant="info">{roleLabel}</Badge>
            <Button
              variant="outline"
              size="compact"
              onClick={handleLogout}
              loading={loggingOut}
              loadingLabel="Đang đăng xuất..."
            >
              <LogOut aria-hidden="true" className="h-4 w-4" />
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
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-[var(--foreground)]">
                    Cinema Operations
                  </span>
                  <Badge variant="info">{roleLabel}</Badge>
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
    </div>
  );
}
