import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { createAppRoutes } from "../../src/routes/router.jsx";

/**
 * Helper to mount the Data Router with an explicit auth state & mocked API client.
 * @param {{
 *   initialEntries?: string[],
 *   initialAuthState?: any,
 *   authApi?: Record<string, any>,
 *   queryClient?: QueryClient,
 *   extraRoutes?: import("react-router").RouteObject[],
 * }} [options]
 */
function renderApp({
  initialEntries = ["/"],
  initialAuthState = undefined,
  authApi = undefined,
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  }),
  extraRoutes = [],
} = {}) {
  const routes = createAppRoutes({ extraRoutes });
  const router = createMemoryRouter(routes, { initialEntries });

  const mockApi = {
    login: vi.fn(),
    register: vi.fn(),
    resendVerification: vi.fn(),
    verifyEmail: vi.fn(),
    refresh: vi.fn().mockRejectedValue({
      status: 401,
      code: "AUTH_REFRESH_INVALID",
      message: "No refresh session",
    }),
    logout: vi.fn().mockResolvedValue(undefined),
    requestAuthorized: vi.fn(),
    ...authApi,
  };

  const view = render(
    <QueryClientProvider client={queryClient}>
      <AuthSessionProvider
        initialState={initialAuthState}
        authApi={mockApi}
        skipBootstrap={Boolean(initialAuthState)}
      >
        <RouterProvider router={router} />
      </AuthSessionProvider>
    </QueryClientProvider>,
  );

  return { ...view, router, mockApi, queryClient };
}

const DEMO_USERS = {
  customer: {
    id: "aaaa1111-1111-4111-8111-111111111111",
    email: "customer@cinema.local",
    fullName: "Nguyễn Khách Hàng",
    role: ROLES.CUSTOMER,
    cinemaClusterId: null,
  },
  staff: {
    id: "aaaa2222-2222-4222-8222-222222222222",
    email: "staff.q1@cinema.local",
    fullName: "Trần Nhân Viên Q1",
    role: ROLES.STAFF,
    cinemaClusterId: "11111111-1111-4111-8111-111111111111",
  },
  manager: {
    id: "aaaa3333-3333-4333-8333-333333333333",
    email: "manager.q1@cinema.local",
    fullName: "Lê Quản Lý Q1",
    role: ROLES.MANAGER,
    cinemaClusterId: "11111111-1111-4111-8111-111111111111",
  },
  admin: {
    id: "aaaa4444-4444-4444-8444-444444444444",
    email: "admin@cinema.local",
    fullName: "Phạm Quản Trị",
    role: ROLES.ADMIN,
    cinemaClusterId: null,
  },
};

function authedState(user) {
  return {
    status: "authenticated",
    accessToken: "in-memory-jwt",
    expiresAt: Date.now() + 900_000,
    user,
    lastReason: null,
    refreshBlocked: false,
  };
}

describe("PublicShell — Guest vs Customer navigation and mobile 360px drawer", () => {
  it("shows Guest navigation (Phim, Tra cứu vé, Đăng nhập) and omits Customer-only items", async () => {
    renderApp({
      initialEntries: ["/"],
      initialAuthState: {
        status: "unauthenticated",
        accessToken: null,
        expiresAt: null,
        user: null,
        lastReason: null,
        refreshBlocked: false,
      },
    });

    const nav = await screen.findByRole("navigation", {
      name: /điều hướng chính/i,
    });
    expect(within(nav).getByRole("link", { name: "Phim" })).toHaveAttribute(
      "href",
      "/",
    );
    expect(
      within(nav).getByRole("link", { name: "Tra cứu vé" }),
    ).toHaveAttribute("href", "/booking-lookup");
    expect(
      within(nav).getByRole("link", { name: "Đăng nhập" }),
    ).toHaveAttribute("href", "/sign-in");

    expect(within(nav).queryByRole("link", { name: "Hồ sơ" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Lịch sử vé" })).toBeNull();
    expect(within(nav).queryByRole("button", { name: "Đăng xuất" })).toBeNull();
  });

  it("shows Customer navigation (Phim, Hồ sơ, Lịch sử vé, Đăng xuất) and clears private cache on logout", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    queryClient.setQueryData(["customer", "bookings"], [{ id: "private-1" }]);

    const { mockApi } = renderApp({
      initialEntries: ["/"],
      initialAuthState: authedState(DEMO_USERS.customer),
      queryClient,
    });

    const nav = await screen.findByRole("navigation", {
      name: /điều hướng chính/i,
    });
    expect(within(nav).getByRole("link", { name: "Phim" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Hồ sơ" })).toHaveAttribute(
      "href",
      "/account/profile",
    );
    expect(
      within(nav).getByRole("link", { name: "Lịch sử vé" }),
    ).toHaveAttribute("href", "/account/bookings");

    const logoutBtn = within(nav).getByRole("button", { name: "Đăng xuất" });
    await user.click(logoutBtn);

    await waitFor(() => {
      expect(mockApi.logout).toHaveBeenCalledTimes(1);
    });
    expect(queryClient.getQueryData(["customer", "bookings"])).toBeUndefined();
    expect(
      await within(nav).findByRole("link", { name: "Đăng nhập" }),
    ).toBeInTheDocument();
  });

  it("supports accessible mobile drawer toggle with >= 44px touch targets and Escape close", async () => {
    const user = userEvent.setup();
    renderApp({
      initialEntries: ["/"],
      initialAuthState: authedState(DEMO_USERS.customer),
    });

    const menuButton = await screen.findByRole("button", {
      name: /mở menu điều hướng/i,
    });
    expect(menuButton.className).toMatch(/min-h-11/);
    expect(menuButton).toHaveAttribute("aria-expanded", "false");

    await user.click(menuButton);
    expect(menuButton).toHaveAttribute("aria-expanded", "true");

    const drawer = screen.getByRole("dialog", { name: /menu điều hướng/i });
    expect(within(drawer).getByRole("link", { name: "Phim" })).toBeInTheDocument();
    expect(within(drawer).getByRole("link", { name: "Hồ sơ" })).toBeInTheDocument();
    expect(
      within(drawer).getByRole("link", { name: "Lịch sử vé" }),
    ).toBeInTheDocument();
    expect(
      within(drawer).getByRole("button", { name: "Đăng xuất" }),
    ).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: /menu điều hướng/i })).toBeNull();
    expect(menuButton).toHaveFocus();
  });
});

describe("OpsAdminShell — strict role-permitted sidebar items", () => {
  it("shows ONLY Suất chiếu for Staff", async () => {
    renderApp({
      initialEntries: ["/operations/showtimes"],
      initialAuthState: authedState(DEMO_USERS.staff),
    });

    const sidebar = await screen.findByRole("navigation", {
      name: /điều hướng vận hành/i,
    });
    const links = within(sidebar).getAllByRole("link");
    expect(links.map((el) => el.textContent?.trim())).toEqual(["Suất chiếu"]);
    expect(within(sidebar).queryByText("Đặt chỗ")).toBeNull();
    expect(within(sidebar).queryByText("Báo cáo")).toBeNull();
    expect(within(sidebar).queryByText("Cụm rạp")).toBeNull();
  });

  it("shows Suất chiếu, Đặt chỗ, and Báo cáo for Manager", async () => {
    renderApp({
      initialEntries: ["/operations/showtimes"],
      initialAuthState: authedState(DEMO_USERS.manager),
    });

    const sidebar = await screen.findByRole("navigation", {
      name: /điều hướng vận hành/i,
    });
    const links = within(sidebar).getAllByRole("link");
    expect(links.map((el) => el.textContent?.trim())).toEqual([
      "Suất chiếu",
      "Đặt chỗ",
      "Báo cáo",
    ]);
    expect(within(sidebar).queryByText("Cụm rạp")).toBeNull();
    expect(within(sidebar).queryByText("Người dùng")).toBeNull();
  });

  it("shows exactly 9 configuration/operational items for Admin and NO check-in entry", async () => {
    renderApp({
      initialEntries: ["/admin/cinemas"],
      initialAuthState: authedState(DEMO_USERS.admin),
    });

    const sidebar = await screen.findByRole("navigation", {
      name: /điều hướng vận hành/i,
    });
    const links = within(sidebar).getAllByRole("link");
    expect(links.map((el) => el.textContent?.trim())).toEqual([
      "Cụm rạp",
      "Thể loại",
      "Phim",
      "Bảng giá",
      "Combo",
      "Người dùng",
      "Suất chiếu",
      "Đặt chỗ",
      "Báo cáo",
    ]);
    expect(within(sidebar).queryByText(/check-?in|soát vé/i)).toBeNull();
  });

  it("supports collapsible tablet drawer in OpsAdminShell", async () => {
    const user = userEvent.setup();
    renderApp({
      initialEntries: ["/operations/showtimes"],
      initialAuthState: authedState(DEMO_USERS.manager),
    });

    const toggle = await screen.findByRole("button", {
      name: /mở menu vận hành/i,
    });
    await user.click(toggle);
    const drawer = screen.getByRole("dialog", { name: /menu vận hành/i });
    expect(within(drawer).getByRole("link", { name: "Báo cáo" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: /menu vận hành/i })).toBeNull();
  });

  it("redirects cleanly to /sign-in without leaking private returnTo on OpsAdminShell logout", async () => {
    const user = userEvent.setup();
    const { router, mockApi } = renderApp({
      initialEntries: ["/operations/showtimes"],
      initialAuthState: authedState(DEMO_USERS.staff),
    });

    const sidebar = await screen.findByRole("navigation", {
      name: /điều hướng vận hành/i,
    });
    const aside = sidebar.closest("aside");
    expect(aside).not.toBeNull();
    await user.click(
      within(/** @type {HTMLElement} */ (aside)).getByRole("button", {
        name: "Đăng xuất",
      }),
    );

    await waitFor(() => {
      expect(mockApi.logout).toHaveBeenCalledTimes(1);
      expect(router.state.location.pathname).toBe("/sign-in");
      expect(router.state.location.search).toBe("");
    });
  });
});

describe("Route guards & SCR-SYS-01 safe recovery without loops", () => {
  it("shows AUTH-07 checking progress before redirecting unauthenticated user to /sign-in with safe returnTo", async () => {
    /** @type {(reason?: any) => void} */
    let rejectRefresh = () => {};
    const refreshMock = vi.fn(
      () =>
        new Promise((_resolve, reject) => {
          rejectRefresh = reject;
        }),
    );

    const { router } = renderApp({
      initialEntries: ["/account/bookings"],
      authApi: { refresh: refreshMock },
    });

    const statusText = await screen.findByText(/đang kiểm tra phiên/i);
    expect(statusText.closest('[role="status"]')).toHaveAttribute(
      "aria-live",
      "polite",
    );

    rejectRefresh({
      status: 401,
      code: "AUTH_REFRESH_INVALID",
      message: "Unauthenticated",
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/sign-in");
      expect(router.state.location.search).toBe(
        "?returnTo=%2Faccount%2Fbookings",
      );
    });
    expect(refreshMock).toHaveBeenCalledTimes(1);
  });

  it("renders SCR-SYS-01 (/forbidden) for unauthorized roles without triggering refresh loops", async () => {
    const { router, mockApi } = renderApp({
      initialEntries: ["/operations/showtimes/show-1/check-in"],
      initialAuthState: authedState(DEMO_USERS.admin),
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/forbidden");
    });
    expect(
      await screen.findByRole("heading", { name: /không có quyền truy cập/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /về trang được phép/i }),
    ).toHaveAttribute("href", "/admin/cinemas");
    expect(mockApi.refresh).not.toHaveBeenCalled();
  });

  it("renders SCR-SYS-01 404 on unknown routes without leaking private details", async () => {
    renderApp({
      initialEntries: ["/duong-dan-khong-ton-tai"],
      initialAuthState: authedState(DEMO_USERS.customer),
    });

    expect(
      await screen.findByRole("heading", { name: /không tìm thấy trang/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /về trang được phép/i }),
    ).toHaveAttribute("href", "/");
  });

  it("stops refresh loops on 403 AUTH_ORIGIN_FORBIDDEN (AUTH-10) and shows safe recovery", async () => {
    const refreshMock = vi.fn().mockRejectedValue({
      status: 403,
      code: "AUTH_ORIGIN_FORBIDDEN",
      message: "Origin rejected",
    });

    renderApp({
      initialEntries: ["/account/profile"],
      authApi: { refresh: refreshMock },
    });

    expect(
      await screen.findByRole("heading", {
        name: /không thể xác minh phiên đăng nhập/i,
      }),
    ).toBeInTheDocument();
    expect(refreshMock).toHaveBeenCalledTimes(1);
    const main = screen.getByRole("main");
    expect(
      within(main).getByRole("link", { name: /đăng nhập/i }),
    ).toHaveAttribute("href", "/sign-in");
  });

  it("catches route render errors in SCR-SYS-01 boundary without leaking stack traces", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    /** @returns {import("react").ReactNode} */
    function ExplodingRoute() {
      throw new Error("SECRET_INTERNAL_SQL_STACK_TRACE_XYZ");
    }

    renderApp({
      initialEntries: ["/boom"],
      initialAuthState: authedState(DEMO_USERS.customer),
      extraRoutes: [{ path: "/boom", Component: ExplodingRoute }],
    });

    expect(
      await screen.findByRole("heading", { name: /đã xảy ra lỗi hệ thống/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/SECRET_INTERNAL_SQL_STACK_TRACE_XYZ/)).toBeNull();
    consoleErrorSpy.mockRestore();
  });

  it("loads lazy route chunks and enforces skip link, focus ring tokens, >=44px targets, and aria-live cues", async () => {
    renderApp({
      initialEntries: ["/account/profile"],
      initialAuthState: authedState(DEMO_USERS.customer),
    });

    expect(
      await screen.findByRole("heading", { name: /hồ sơ cá nhân/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /chuyển đến nội dung chính/i }),
    ).toHaveAttribute("href", "#main-content");

    const nav = screen.getByRole("navigation", { name: /điều hướng chính/i });
    for (const link of within(nav).getAllByRole("link")) {
      expect(link.className).toMatch(/min-h-11/);
      expect(link.className).toMatch(/focus-visible:outline-\[var\(--ring\)\]/);
    }
  });
});
