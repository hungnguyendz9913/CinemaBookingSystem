import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import {
  AuthSessionProvider,
  useAuthSession,
} from "../../src/features/auth/auth-context.jsx";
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
    status: /** @type {const} */ ("authenticated"),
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

  it("shows exactly 9 configuration/operational items for Admin in prototype order, active red highlight, footer user identity, and NO check-in entry", async () => {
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
      "Combo bắp nước",
      "Suất chiếu",
      "Đặt chỗ",
      "Người dùng",
      "Báo cáo",
    ]);
    expect(within(sidebar).queryByText(/check-?in|soát vé/i)).toBeNull();

    const activeLink = within(sidebar).getByRole("link", { name: "Cụm rạp" });
    expect(activeLink.className).toMatch(/bg-\[var\(--primary\)\]/);
    expect(activeLink.className).toMatch(/text-\[var\(--primary-foreground\)\]/);
    expect(activeLink.className).not.toMatch(/underline/);

    const aside = sidebar.closest("aside");
    expect(aside).not.toBeNull();
    const asideEl = /** @type {HTMLElement} */ (aside);
    expect(
      within(asideEl).getByText(/vai trò:.*toàn hệ thống/i),
    ).toBeInTheDocument();

    const logoutBtn = within(asideEl).getByRole("button", {
      name: "Đăng xuất",
    });
    const footer = logoutBtn.parentElement;
    expect(footer).not.toBeNull();
    expect(
      within(/** @type {HTMLElement} */ (footer)).getByText(
        DEMO_USERS.admin.fullName,
      ),
    ).toBeInTheDocument();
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

describe("AuthSessionProvider — private cache isolation across refresh and cross-tab switches", () => {
  it("clears private query cache on refreshSession when user, role, or cinemaClusterId changes, but keeps cache on same-identity rotation", async () => {
    /** @type {any} */
    let capturedAuth = null;
    function PrivateDataProbe() {
      const auth = useAuthSession();
      capturedAuth = auth;
      const { data } = useQuery({
        queryKey: ["private", "summary"],
        queryFn: async () => "NEVER_FETCHED",
        enabled: false,
      });
      return (
        <div>
          <span data-testid="active-email">{auth.user?.email ?? "none"}</span>
          <span data-testid="private-cache">{data ?? "EMPTY"}</span>
        </div>
      );
    }

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(["private", "summary"], "STAFF_Q1_SECRET");
    const refreshMock = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <AuthSessionProvider
          initialState={authedState(DEMO_USERS.staff)}
          authApi={{
            login: vi.fn(),
            register: vi.fn(),
            resendVerification: vi.fn(),
            verifyEmail: vi.fn(),
            refresh: refreshMock,
            logout: vi.fn(),
            requestAuthorized: vi.fn(),
          }}
          skipBootstrap
        >
          <PrivateDataProbe />
        </AuthSessionProvider>
      </QueryClientProvider>,
    );

    // 1) Same identity token rotation preserves cache
    expect(screen.getByTestId("private-cache")).toHaveTextContent("STAFF_Q1_SECRET");

    refreshMock.mockResolvedValueOnce({
      accessToken: "rotated-jwt-same-user",
      expiresInSeconds: 900,
      user: { ...DEMO_USERS.staff },
    });
    await act(async () => {
      await capturedAuth.refreshSession();
    });
    expect(queryClient.getQueryData(["private", "summary"])).toBe("STAFF_Q1_SECRET");

    // 2) Role change on same user id clears private cache
    refreshMock.mockResolvedValueOnce({
      accessToken: "rotated-jwt-promoted",
      expiresInSeconds: 900,
      user: { ...DEMO_USERS.staff, role: ROLES.MANAGER },
    });
    await act(async () => {
      await capturedAuth.refreshSession();
    });
    expect(queryClient.getQueryData(["private", "summary"])).toBeUndefined();
    expect(screen.getByTestId("private-cache")).toHaveTextContent("EMPTY");

    // 3) Cinema cluster change on same user id and role clears private cache
    act(() => {
      queryClient.setQueryData(["private", "summary"], "CLUSTER_Q1_SECRET");
    });
    refreshMock.mockResolvedValueOnce({
      accessToken: "rotated-jwt-q2",
      expiresInSeconds: 900,
      user: {
        ...DEMO_USERS.staff,
        role: ROLES.MANAGER,
        cinemaClusterId: "22222222-2222-4222-8222-222222222222",
      },
    });
    await act(async () => {
      await capturedAuth.refreshSession();
    });
    expect(queryClient.getQueryData(["private", "summary"])).toBeUndefined();

    // 4) Different user id clears private cache
    act(() => {
      queryClient.setQueryData(["private", "summary"], "CLUSTER_Q2_SECRET");
    });
    refreshMock.mockResolvedValueOnce({
      accessToken: "rotated-jwt-customer",
      expiresInSeconds: 900,
      user: DEMO_USERS.customer,
    });
    await act(async () => {
      await capturedAuth.refreshSession();
    });
    expect(queryClient.getQueryData(["private", "summary"])).toBeUndefined();
    expect(screen.getByTestId("active-email")).toHaveTextContent(
      DEMO_USERS.customer.email,
    );
  });

  it("clears private query cache and updates active account when another tab switches accounts via BroadcastChannel", async () => {
    const originalBroadcastChannel = globalThis.BroadcastChannel;
    const localSetSpy = vi.spyOn(Storage.prototype, "setItem");
    /** @type {Set<(event: { data: any }) => void>} */
    const bus = new Set();
    class FakeBroadcastChannel {
      constructor() {
        this.onmessage = null;
        this._handler = (event) => {
          if (this.onmessage) this.onmessage(event);
        };
        bus.add(this._handler);
      }
      postMessage(data) {
        for (const handler of bus) {
          if (handler !== this._handler) handler({ data });
        }
      }
      close() {
        bus.delete(this._handler);
      }
    }

    globalThis.BroadcastChannel = /** @type {any} */ (FakeBroadcastChannel);

    try {
      /** @type {any} */
      let tabAAuth = null;
      function TabAProbe() {
        tabAAuth = useAuthSession();
        return <span data-testid="tab-a-email">{tabAAuth.user?.email ?? "none"}</span>;
      }

      function TabBProbe() {
        const auth = useAuthSession();
        const { data } = useQuery({
          queryKey: ["private", "bookings"],
          queryFn: async () => "NEVER_FETCHED",
          enabled: false,
        });
        return (
          <div>
            <span data-testid="tab-b-email">{auth.user?.email ?? "none"}</span>
            <span data-testid="tab-b-cache">{data ?? "CLEARED"}</span>
          </div>
        );
      }

      const tabAQueryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const tabBQueryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      tabBQueryClient.setQueryData(
        ["private", "bookings"],
        "CUSTOMER_A_PRIVATE_BOOKINGS",
      );

      const loginMock = vi.fn().mockResolvedValue({
        accessToken: "jwt-manager-q1",
        expiresInSeconds: 900,
        user: DEMO_USERS.manager,
      });
      const refreshMock = vi.fn().mockResolvedValue({
        accessToken: "jwt-manager-q2",
        expiresInSeconds: 900,
        user: {
          ...DEMO_USERS.manager,
          cinemaClusterId: "22222222-2222-4222-8222-222222222222",
        },
      });

      const sharedApi = {
        login: loginMock,
        register: vi.fn(),
        resendVerification: vi.fn(),
        verifyEmail: vi.fn(),
        refresh: refreshMock,
        logout: vi.fn(),
        requestAuthorized: vi.fn(),
      };

      render(
        <>
          <QueryClientProvider client={tabAQueryClient}>
            <AuthSessionProvider
              initialState={authedState(DEMO_USERS.customer)}
              authApi={sharedApi}
              skipBootstrap
            >
              <TabAProbe />
            </AuthSessionProvider>
          </QueryClientProvider>
          <QueryClientProvider client={tabBQueryClient}>
            <AuthSessionProvider
              initialState={authedState(DEMO_USERS.customer)}
              authApi={sharedApi}
              skipBootstrap
            >
              <TabBProbe />
            </AuthSessionProvider>
          </QueryClientProvider>
        </>,
      );

      expect(screen.getByTestId("tab-b-cache")).toHaveTextContent(
        "CUSTOMER_A_PRIVATE_BOOKINGS",
      );

      // Tab A logs in as Manager -> Tab B switches to Manager AND clears Customer A's private cache
      await act(async () => {
        await tabAAuth.login({
          email: DEMO_USERS.manager.email,
          password: "DemoPassword123!",
        });
      });

      await waitFor(() => {
        expect(screen.getByTestId("tab-b-email")).toHaveTextContent(
          DEMO_USERS.manager.email,
        );
      });
      expect(tabBQueryClient.getQueryData(["private", "bookings"])).toBeUndefined();
      expect(screen.getByTestId("tab-b-cache")).toHaveTextContent("CLEARED");

      // Tab A refreshes with a different cinemaClusterId -> Tab B clears Q1 cache
      act(() => {
        tabBQueryClient.setQueryData(
          ["private", "bookings"],
          "MANAGER_Q1_CLUSTER_DATA",
        );
      });
      await act(async () => {
        await tabAAuth.refreshSession();
      });

      await waitFor(() => {
        expect(tabBQueryClient.getQueryData(["private", "bookings"])).toBeUndefined();
      });
      expect(screen.getByTestId("tab-b-cache")).toHaveTextContent("CLEARED");
      expect(localSetSpy).not.toHaveBeenCalled();
    } finally {
      localSetSpy.mockRestore();
      globalThis.BroadcastChannel = originalBroadcastChannel;
    }
  });
});

describe("AuthSessionProvider — logout coordination, stale refresh discarding, and server failure handling", () => {
  it("prevents an in-flight refresh resolving after logout from restoring authentication", async () => {
    /** @type {(value: any) => void} */
    let resolveRefresh = () => {};
    const refreshMock = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    const logoutMock = vi.fn().mockResolvedValue(undefined);

    /** @type {any} */
    let capturedAuth = null;
    function SessionProbe() {
      capturedAuth = useAuthSession();
      return (
        <div>
          <span data-testid="probe-status">{capturedAuth.status}</span>
          <span data-testid="probe-email">{capturedAuth.user?.email ?? "none"}</span>
          <span data-testid="probe-reason">{capturedAuth.lastReason ?? "none"}</span>
        </div>
      );
    }

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <AuthSessionProvider
          initialState={authedState(DEMO_USERS.customer)}
          authApi={{
            login: vi.fn(),
            register: vi.fn(),
            resendVerification: vi.fn(),
            verifyEmail: vi.fn(),
            refresh: refreshMock,
            logout: logoutMock,
            requestAuthorized: vi.fn(),
          }}
          skipBootstrap
        >
          <SessionProbe />
        </AuthSessionProvider>
      </QueryClientProvider>,
    );

    // 1) Start an in-flight refresh
    /** @type {Promise<any>} */
    let pendingRefresh = Promise.resolve(null);
    act(() => {
      pendingRefresh = capturedAuth.refreshSession();
    });
    expect(refreshMock).toHaveBeenCalledTimes(1);

    // 2) User logs out while refresh is still pending
    await act(async () => {
      await capturedAuth.logout();
    });
    expect(screen.getByTestId("probe-status")).toHaveTextContent("unauthenticated");
    expect(screen.getByTestId("probe-email")).toHaveTextContent("none");
    expect(screen.getByTestId("probe-reason")).toHaveTextContent("logout");

    // 3) Pending refresh completes late -> MUST be discarded and MUST NOT restore session
    await act(async () => {
      resolveRefresh({
        accessToken: "zombie-restored-jwt",
        expiresInSeconds: 900,
        user: DEMO_USERS.customer,
      });
      await pendingRefresh;
    });

    expect(screen.getByTestId("probe-status")).toHaveTextContent("unauthenticated");
    expect(screen.getByTestId("probe-email")).toHaveTextContent("none");
    expect(capturedAuth.accessToken).toBeNull();
    expect(screen.getByTestId("probe-reason")).toHaveTextContent("logout");
  });

  it("handles server-side logout failures explicitly in PublicShell and allows retrying logout", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(["customer", "bookings"], [{ id: "private-1" }]);

    const logoutMock = vi
      .fn()
      .mockRejectedValueOnce({
        status: 500,
        code: "INTERNAL_ERROR",
        message: "Server unavailable",
      })
      .mockResolvedValueOnce(undefined);

    renderApp({
      initialEntries: ["/"],
      initialAuthState: authedState(DEMO_USERS.customer),
      authApi: { logout: logoutMock },
      queryClient,
    });

    const nav = await screen.findByRole("navigation", {
      name: /điều hướng chính/i,
    });
    await user.click(within(nav).getByRole("button", { name: "Đăng xuất" }));

    // Local cache & RAM wiped fail-closed, AND explicit failure warning with retry button shown
    const failureAlert = await screen.findByRole("alert");
    expect(failureAlert).toHaveTextContent(/đăng xuất máy chủ chưa hoàn tất/i);
    expect(queryClient.getQueryData(["customer", "bookings"])).toBeUndefined();

    // Retrying logout succeeds and clears the failure warning
    await user.click(
      within(failureAlert).getByRole("button", { name: /thử đăng xuất lại/i }),
    );
    await waitFor(() => {
      expect(logoutMock).toHaveBeenCalledTimes(2);
      expect(screen.queryByText(/đăng xuất máy chủ chưa hoàn tất/i)).toBeNull();
    });
  });

  it("shows explicit server logout failure alert instead of logout success notice when OpsAdminShell logout fails", async () => {
    const user = userEvent.setup();
    const logoutMock = vi
      .fn()
      .mockRejectedValueOnce({
        status: 0,
        code: "NETWORK_ERROR",
        message: "Network failure",
      })
      .mockResolvedValueOnce(undefined);

    const { router } = renderApp({
      initialEntries: ["/operations/showtimes"],
      initialAuthState: authedState(DEMO_USERS.staff),
      authApi: { logout: logoutMock },
    });

    const sidebar = await screen.findByRole("navigation", {
      name: /điều hướng vận hành/i,
    });
    const aside = /** @type {HTMLElement} */ (sidebar.closest("aside"));
    await user.click(within(aside).getByRole("button", { name: "Đăng xuất" }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/sign-in");
      expect(router.state.location.search).toBe("");
    });

    // Must NOT claim logout succeeded; must render explicit error alert + retry control
    expect(screen.queryByText(/bạn đã đăng xuất khỏi hệ thống/i)).toBeNull();
    const failureAlert = await screen.findByRole("alert");
    expect(failureAlert).toHaveTextContent(/đăng xuất máy chủ chưa hoàn tất/i);

    await user.click(
      within(failureAlert).getByRole("button", {
        name: /thử kết thúc phiên máy chủ lại/i,
      }),
    );
    await waitFor(() => {
      expect(logoutMock).toHaveBeenCalledTimes(2);
      expect(
        screen.getByText(/bạn đã đăng xuất khỏi hệ thống/i),
      ).toBeInTheDocument();
    });
  });

  it("rejects logout() promise explicitly when authApi.logout fails", async () => {
    /** @type {any} */
    let capturedAuth = null;
    function CaptureAuth() {
      capturedAuth = useAuthSession();
      return null;
    }

    const serverError = new Error("Logout endpoint failed");
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <AuthSessionProvider
          initialState={authedState(DEMO_USERS.customer)}
          authApi={{
            login: vi.fn(),
            register: vi.fn(),
            resendVerification: vi.fn(),
            verifyEmail: vi.fn(),
            refresh: vi.fn(),
            logout: vi.fn().mockRejectedValue(serverError),
            requestAuthorized: vi.fn(),
          }}
          skipBootstrap
        >
          <CaptureAuth />
        </AuthSessionProvider>
      </QueryClientProvider>,
    );

    await act(async () => {
      await expect(capturedAuth.logout()).rejects.toThrow(
        "Logout endpoint failed",
      );
    });
    expect(capturedAuth.status).toBe("unauthenticated");
    expect(capturedAuth.lastReason).toBe("logout_failed");
    expect(capturedAuth.refreshBlocked).toBe(true);
  });

  it("ignores stale 401 responses from authorizedRequest after logout or account switch", async () => {
    /** @type {(err: any) => void} */
    let rejectExpiredCall = () => {};
    /** @type {(err: any) => void} */
    let rejectRevokedCall = () => {};
    let callCount = 0;

    const requestAuthorizedMock = vi.fn(() => {
      callCount += 1;
      return new Promise((_resolve, reject) => {
        if (callCount === 1) {
          rejectExpiredCall = reject;
        } else {
          rejectRevokedCall = reject;
        }
      });
    });
    const refreshMock = vi.fn();
    const loginMock = vi.fn().mockResolvedValue({
      accessToken: "jwt-manager-new",
      expiresInSeconds: 900,
      user: DEMO_USERS.manager,
    });
    const logoutMock = vi.fn().mockResolvedValue(undefined);

    /** @type {any} */
    let capturedAuth = null;
    function CaptureAuth() {
      capturedAuth = useAuthSession();
      return (
        <div>
          <span data-testid="auth-status">{capturedAuth.status}</span>
          <span data-testid="auth-email">{capturedAuth.user?.email ?? "none"}</span>
          <span data-testid="auth-reason">{capturedAuth.lastReason ?? "none"}</span>
        </div>
      );
    }

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <AuthSessionProvider
          initialState={authedState(DEMO_USERS.customer)}
          authApi={{
            login: loginMock,
            register: vi.fn(),
            resendVerification: vi.fn(),
            verifyEmail: vi.fn(),
            refresh: refreshMock,
            logout: logoutMock,
            requestAuthorized: requestAuthorizedMock,
          }}
          skipBootstrap
        >
          <CaptureAuth />
        </AuthSessionProvider>
      </QueryClientProvider>,
    );

    // Case A: 401 AUTH_TOKEN_EXPIRED settling after logout MUST NOT invoke refreshSession
    const reqBeforeLogout = capturedAuth
      .authorizedRequest("/account/bookings")
      .catch((err) => err);
    await act(async () => {
      await capturedAuth.logout();
    });
    await act(async () => {
      rejectExpiredCall({
        status: 401,
        code: "AUTH_TOKEN_EXPIRED",
        message: "Expired",
      });
      await reqBeforeLogout;
    });
    expect(refreshMock).not.toHaveBeenCalled();
    expect(screen.getByTestId("auth-status")).toHaveTextContent("unauthenticated");
    expect(screen.getByTestId("auth-reason")).toHaveTextContent("logout");

    // Case B: 401 AUTH_SESSION_REVOKED from old session settling after new login MUST NOT clear new session
    await act(async () => {
      await capturedAuth.login({
        email: DEMO_USERS.manager.email,
        password: "DemoPassword123!",
      });
    });
    const reqUnderManager1 = capturedAuth
      .authorizedRequest("/operations/showtimes")
      .catch((err) => err);
    loginMock.mockResolvedValueOnce({
      accessToken: "jwt-admin-new",
      expiresInSeconds: 900,
      user: DEMO_USERS.admin,
    });
    await act(async () => {
      await capturedAuth.login({
        email: DEMO_USERS.admin.email,
        password: "DemoPassword123!",
      });
    });
    queryClient.setQueryData(["admin", "cinemas"], [{ id: "c-1" }]);

    await act(async () => {
      rejectRevokedCall({
        status: 401,
        code: "AUTH_SESSION_REVOKED",
        message: "Old session revoked",
      });
      await reqUnderManager1;
    });
    expect(screen.getByTestId("auth-status")).toHaveTextContent("authenticated");
    expect(screen.getByTestId("auth-email")).toHaveTextContent(
      DEMO_USERS.admin.email,
    );
    expect(queryClient.getQueryData(["admin", "cinemas"])).toEqual([
      { id: "c-1" },
    ]);
  });

  it("prevents a stale refresh in Tab A from restoring Account A after Tab B signs in to Account B (Issue #49 Bug A)", async () => {
    const originalBroadcastChannel = globalThis.BroadcastChannel;
    const originalLocks = navigator.locks;
    const localSetSpy = vi.spyOn(Storage.prototype, "setItem");

    /** @type {Set<(event: { data: any }) => void>} */
    const bus = new Set();
    class FakeBroadcastChannel {
      constructor() {
        this.onmessage = null;
        this._handler = (event) => {
          if (this.onmessage) this.onmessage(event);
        };
        bus.add(this._handler);
      }
      postMessage(data) {
        for (const handler of bus) {
          if (handler !== this._handler) handler({ data });
        }
      }
      close() {
        bus.delete(this._handler);
      }
    }

    let lockChain = Promise.resolve();
    const fakeLocks = {
      request(_name, callback) {
        const run = lockChain.then(() => callback({ name: _name }));
        lockChain = run.catch(() => {});
        return run;
      },
    };

    globalThis.BroadcastChannel = /** @type {any} */ (FakeBroadcastChannel);
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: fakeLocks,
    });

    try {
      /** @type {any} */
      let tabAAuth = null;
      /** @type {any} */
      let tabBAuth = null;

      function TabProbe({ prefix, onCapture }) {
        const auth = useAuthSession();
        onCapture(auth);
        const { data } = useQuery({
          queryKey: ["private", "account-data"],
          queryFn: async () => "NEVER_FETCHED",
          enabled: false,
        });
        return (
          <div>
            <span data-testid={`${prefix}-status`}>{auth.status}</span>
            <span data-testid={`${prefix}-email`}>{auth.user?.email ?? "none"}</span>
            <span data-testid={`${prefix}-token`}>{auth.accessToken ?? "none"}</span>
            <span data-testid={`${prefix}-cache`}>{data ?? "CLEARED"}</span>
          </div>
        );
      }

      const tabAQueryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const tabBQueryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      tabAQueryClient.setQueryData(["private", "account-data"], "ACCOUNT_A_PRIVATE");
      tabBQueryClient.setQueryData(["private", "account-data"], "ACCOUNT_A_PRIVATE");

      /** @type {(value: any) => void} */
      let resolveStaleRefresh = () => {};
      /** @type {AbortSignal | undefined} */
      let capturedRefreshSignal;
      const tabARefreshMock = vi.fn(({ signal } = {}) => {
        capturedRefreshSignal = signal;
        return new Promise((resolve) => {
          resolveStaleRefresh = resolve;
        });
      });
      const tabBLoginMock = vi.fn().mockResolvedValue({
        accessToken: "jwt-account-b",
        expiresInSeconds: 900,
        user: DEMO_USERS.manager,
      });

      const baseApi = {
        login: vi.fn(),
        register: vi.fn(),
        resendVerification: vi.fn(),
        verifyEmail: vi.fn(),
        refresh: vi.fn(),
        logout: vi.fn(),
        requestAuthorized: vi.fn(),
      };

      render(
        <>
          <QueryClientProvider client={tabAQueryClient}>
            <AuthSessionProvider
              initialState={authedState(DEMO_USERS.customer)}
              authApi={{ ...baseApi, refresh: tabARefreshMock }}
              skipBootstrap
            >
              <TabProbe prefix="tab-a" onCapture={(auth) => { tabAAuth = auth; }} />
            </AuthSessionProvider>
          </QueryClientProvider>
          <QueryClientProvider client={tabBQueryClient}>
            <AuthSessionProvider
              initialState={authedState(DEMO_USERS.customer)}
              authApi={{ ...baseApi, login: tabBLoginMock }}
              skipBootstrap
            >
              <TabProbe prefix="tab-b" onCapture={(auth) => { tabBAuth = auth; }} />
            </AuthSessionProvider>
          </QueryClientProvider>
        </>,
      );

      // 1. Tab A starts refreshing Account A
      /** @type {Promise<any>} */
      let pendingRefresh = Promise.resolve(null);
      await act(async () => {
        pendingRefresh = tabAAuth.refreshSession();
        await Promise.resolve();
      });
      expect(tabARefreshMock).toHaveBeenCalledTimes(1);

      // 2. Tab B signs in to Account B while Tab A's refresh is still in flight
      await act(async () => {
        await tabBAuth.login({
          email: DEMO_USERS.manager.email,
          password: "DemoPassword123!",
        });
      });

      expect(capturedRefreshSignal?.aborted).toBe(true);
      expect(screen.getByTestId("tab-b-email")).toHaveTextContent(DEMO_USERS.manager.email);
      expect(screen.getByTestId("tab-a-email")).toHaveTextContent(DEMO_USERS.manager.email);
      expect(tabAQueryClient.getQueryData(["private", "account-data"])).toBeUndefined();
      expect(tabBQueryClient.getQueryData(["private", "account-data"])).toBeUndefined();

      // 3. Tab A's pending refresh resolves late with Account A -> MUST NOT restore Account A anywhere
      await act(async () => {
        resolveStaleRefresh({
          accessToken: "jwt-account-a-stale",
          expiresInSeconds: 900,
          user: DEMO_USERS.customer,
        });
        await pendingRefresh;
      });

      expect(screen.getByTestId("tab-b-email")).toHaveTextContent(DEMO_USERS.manager.email);
      expect(screen.getByTestId("tab-b-token")).toHaveTextContent("jwt-account-b");
      expect(screen.getByTestId("tab-a-email")).toHaveTextContent(DEMO_USERS.manager.email);
      expect(screen.getByTestId("tab-a-token")).toHaveTextContent("jwt-account-b");
      expect(localSetSpy).not.toHaveBeenCalled();
    } finally {
      localSetSpy.mockRestore();
      globalThis.BroadcastChannel = originalBroadcastChannel;
      Object.defineProperty(navigator, "locks", {
        configurable: true,
        value: originalLocks,
      });
    }
  });

  it("synchronizes re-login across tabs after logout in AuthSessionProvider (Issue #49 Bug B)", async () => {
    const originalBroadcastChannel = globalThis.BroadcastChannel;
    /** @type {Set<(event: { data: any }) => void>} */
    const bus = new Set();
    class FakeBroadcastChannel {
      constructor() {
        this.onmessage = null;
        this._handler = (event) => {
          if (this.onmessage) this.onmessage(event);
        };
        bus.add(this._handler);
      }
      postMessage(data) {
        for (const handler of bus) {
          if (handler !== this._handler) handler({ data });
        }
      }
      close() {
        bus.delete(this._handler);
      }
    }

    globalThis.BroadcastChannel = /** @type {any} */ (FakeBroadcastChannel);

    try {
      /** @type {any} */
      let tabAAuth = null;
      /** @type {any} */
      let tabBAuth = null;

      function TabProbe({ prefix, onCapture }) {
        const auth = useAuthSession();
        onCapture(auth);
        return (
          <div>
            <span data-testid={`${prefix}-status`}>{auth.status}</span>
            <span data-testid={`${prefix}-email`}>{auth.user?.email ?? "none"}</span>
            <span data-testid={`${prefix}-token`}>{auth.accessToken ?? "none"}</span>
          </div>
        );
      }

      const tabAQueryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const tabBQueryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      tabBQueryClient.setQueryData(["private", "bookings"], "OLD_BOOKINGS");

      const sharedApi = {
        login: vi.fn().mockResolvedValue({
          accessToken: "jwt-relogin-admin",
          expiresInSeconds: 900,
          user: DEMO_USERS.admin,
        }),
        register: vi.fn(),
        resendVerification: vi.fn(),
        verifyEmail: vi.fn(),
        refresh: vi.fn().mockResolvedValue({
          accessToken: "jwt-relogin-admin-rotated",
          expiresInSeconds: 900,
          user: DEMO_USERS.admin,
        }),
        logout: vi.fn().mockResolvedValue(undefined),
        requestAuthorized: vi.fn(),
      };

      render(
        <>
          <QueryClientProvider client={tabAQueryClient}>
            <AuthSessionProvider
              initialState={authedState(DEMO_USERS.customer)}
              authApi={sharedApi}
              skipBootstrap
            >
              <TabProbe prefix="relogin-a" onCapture={(auth) => { tabAAuth = auth; }} />
            </AuthSessionProvider>
          </QueryClientProvider>
          <QueryClientProvider client={tabBQueryClient}>
            <AuthSessionProvider
              initialState={authedState(DEMO_USERS.customer)}
              authApi={sharedApi}
              skipBootstrap
            >
              <TabProbe prefix="relogin-b" onCapture={(auth) => { tabBAuth = auth; }} />
            </AuthSessionProvider>
          </QueryClientProvider>
        </>,
      );

      // 1. Tab A logs out -> Tab B clears session and private cache
      await act(async () => {
        await tabAAuth.logout();
      });
      expect(screen.getByTestId("relogin-a-status")).toHaveTextContent("unauthenticated");
      expect(screen.getByTestId("relogin-b-status")).toHaveTextContent("unauthenticated");
      expect(tabBQueryClient.getQueryData(["private", "bookings"])).toBeUndefined();

      // 2. Tab A signs in again -> Tab B MUST synchronize to the new authenticated session
      await act(async () => {
        await tabAAuth.login({
          email: DEMO_USERS.admin.email,
          password: "DemoPassword123!",
        });
      });

      expect(screen.getByTestId("relogin-a-status")).toHaveTextContent("authenticated");
      expect(screen.getByTestId("relogin-a-email")).toHaveTextContent(DEMO_USERS.admin.email);
      expect(screen.getByTestId("relogin-b-status")).toHaveTextContent("authenticated");
      expect(screen.getByTestId("relogin-b-email")).toHaveTextContent(DEMO_USERS.admin.email);
      expect(screen.getByTestId("relogin-b-token")).toHaveTextContent("jwt-relogin-admin");

      // 3. Subsequent refresh in Tab B works cleanly for the synced session
      await act(async () => {
        await tabBAuth.refreshSession();
      });
      expect(screen.getByTestId("relogin-b-token")).toHaveTextContent("jwt-relogin-admin-rotated");
      expect(screen.getByTestId("relogin-a-token")).toHaveTextContent("jwt-relogin-admin-rotated");
    } finally {
      globalThis.BroadcastChannel = originalBroadcastChannel;
    }
  });

  it("keeps sibling tab sessions intact when a concurrent login attempt fails with invalid credentials", async () => {
    const originalBroadcastChannel = globalThis.BroadcastChannel;
    /** @type {Set<(event: { data: any }) => void>} */
    const bus = new Set();
    class FakeBroadcastChannel {
      constructor() {
        this.onmessage = null;
        this._handler = (event) => {
          if (this.onmessage) this.onmessage(event);
        };
        bus.add(this._handler);
      }
      postMessage(data) {
        for (const handler of bus) {
          if (handler !== this._handler) handler({ data });
        }
      }
      close() {
        bus.delete(this._handler);
      }
    }
    globalThis.BroadcastChannel = /** @type {any} */ (FakeBroadcastChannel);

    try {
      /** @type {any} */
      let tabBAuth = null;
      function TabAProbe() {
        const auth = useAuthSession();
        return (
          <div>
            <span data-testid="fail-login-a-status">{auth.status}</span>
            <span data-testid="fail-login-a-email">{auth.user?.email ?? "none"}</span>
          </div>
        );
      }
      function TabBProbe() {
        tabBAuth = useAuthSession();
        return null;
      }

      const tabAQueryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const tabBQueryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      tabAQueryClient.setQueryData(["private", "bookings"], "CUSTOMER_A_BOOKINGS");

      const baseApi = {
        login: vi.fn().mockRejectedValue({
          status: 401,
          code: "AUTH_INVALID_CREDENTIALS",
          message: "Invalid credentials",
        }),
        register: vi.fn(),
        resendVerification: vi.fn(),
        verifyEmail: vi.fn(),
        refresh: vi.fn(),
        logout: vi.fn(),
        requestAuthorized: vi.fn(),
      };

      render(
        <>
          <QueryClientProvider client={tabAQueryClient}>
            <AuthSessionProvider
              initialState={authedState(DEMO_USERS.customer)}
              authApi={baseApi}
              skipBootstrap
            >
              <TabAProbe />
            </AuthSessionProvider>
          </QueryClientProvider>
          <QueryClientProvider client={tabBQueryClient}>
            <AuthSessionProvider
              initialState={{
                status: "unauthenticated",
                accessToken: null,
                expiresAt: null,
                user: null,
                lastReason: null,
                refreshBlocked: false,
              }}
              authApi={baseApi}
              skipBootstrap
            >
              <TabBProbe />
            </AuthSessionProvider>
          </QueryClientProvider>
        </>,
      );

      await act(async () => {
        await expect(
          tabBAuth.login({
            email: "wrong@cinema.local",
            password: "WrongPassword!",
          }),
        ).rejects.toMatchObject({ code: "AUTH_INVALID_CREDENTIALS" });
      });

      expect(screen.getByTestId("fail-login-a-status")).toHaveTextContent("authenticated");
      expect(screen.getByTestId("fail-login-a-email")).toHaveTextContent(
        DEMO_USERS.customer.email,
      );
      expect(tabAQueryClient.getQueryData(["private", "bookings"])).toBe(
        "CUSTOMER_A_BOOKINGS",
      );
    } finally {
      globalThis.BroadcastChannel = originalBroadcastChannel;
    }
  });

  it("serializes concurrent logins across two tabs so the last lock-holding login wins in both tabs", async () => {
    const originalBroadcastChannel = globalThis.BroadcastChannel;
    const originalLocks = navigator.locks;
    /** @type {Set<(event: { data: any }) => void>} */
    const bus = new Set();
    class FakeBroadcastChannel {
      constructor() {
        this.onmessage = null;
        this._handler = (event) => {
          if (this.onmessage) this.onmessage(event);
        };
        bus.add(this._handler);
      }
      postMessage(data) {
        for (const handler of bus) {
          if (handler !== this._handler) handler({ data });
        }
      }
      close() {
        bus.delete(this._handler);
      }
    }
    let lockChain = Promise.resolve();
    const fakeLocks = {
      request(_name, callback) {
        const run = lockChain.then(() => callback({ name: _name }));
        lockChain = run.catch(() => {});
        return run;
      },
    };
    globalThis.BroadcastChannel = /** @type {any} */ (FakeBroadcastChannel);
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: fakeLocks,
    });

    try {
      /** @type {any} */
      let tabAAuth = null;
      /** @type {any} */
      let tabBAuth = null;

      function TabProbe({ prefix, onCapture }) {
        const auth = useAuthSession();
        onCapture(auth);
        return (
          <div>
            <span data-testid={`${prefix}-email`}>{auth.user?.email ?? "none"}</span>
            <span data-testid={`${prefix}-token`}>{auth.accessToken ?? "none"}</span>
          </div>
        );
      }

      const tabAQueryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const tabBQueryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });

      /** @type {(v: any) => void} */
      let resolveLoginA = () => {};
      const loginAMock = vi.fn(
        () =>
          new Promise((resolve) => {
            resolveLoginA = resolve;
          }),
      );
      const loginBMock = vi.fn().mockResolvedValue({
        accessToken: "jwt-concurrent-b",
        expiresInSeconds: 900,
        user: DEMO_USERS.admin,
      });

      const baseApi = {
        login: vi.fn(),
        register: vi.fn(),
        resendVerification: vi.fn(),
        verifyEmail: vi.fn(),
        refresh: vi.fn(),
        logout: vi.fn(),
        requestAuthorized: vi.fn(),
      };

      const guestState = {
        status: /** @type {const} */ ("unauthenticated"),
        accessToken: null,
        expiresAt: null,
        user: null,
        lastReason: null,
        refreshBlocked: false,
      };

      render(
        <>
          <QueryClientProvider client={tabAQueryClient}>
            <AuthSessionProvider
              initialState={guestState}
              authApi={{ ...baseApi, login: loginAMock }}
              skipBootstrap
            >
              <TabProbe prefix="conc-a" onCapture={(auth) => { tabAAuth = auth; }} />
            </AuthSessionProvider>
          </QueryClientProvider>
          <QueryClientProvider client={tabBQueryClient}>
            <AuthSessionProvider
              initialState={guestState}
              authApi={{ ...baseApi, login: loginBMock }}
              skipBootstrap
            >
              <TabProbe prefix="conc-b" onCapture={(auth) => { tabBAuth = auth; }} />
            </AuthSessionProvider>
          </QueryClientProvider>
        </>,
      );

      // Tab A starts logging in (holds lock); Tab B queues its login behind Tab A
      let loginAPromise;
      let loginBPromise;
      await act(async () => {
        loginAPromise = tabAAuth.login({
          email: DEMO_USERS.customer.email,
          password: "DemoPassword123!",
        });
        loginBPromise = tabBAuth.login({
          email: DEMO_USERS.admin.email,
          password: "DemoPassword123!",
        });
        await Promise.resolve();
      });

      // Tab A resolves first -> Tab B then acquires lock and logs in as Admin -> BOTH tabs must end on Admin
      await act(async () => {
        resolveLoginA({
          accessToken: "jwt-concurrent-a",
          expiresInSeconds: 900,
          user: DEMO_USERS.customer,
        });
        await Promise.all([loginAPromise, loginBPromise]);
      });

      expect(screen.getByTestId("conc-a-email")).toHaveTextContent(DEMO_USERS.admin.email);
      expect(screen.getByTestId("conc-a-token")).toHaveTextContent("jwt-concurrent-b");
      expect(screen.getByTestId("conc-b-email")).toHaveTextContent(DEMO_USERS.admin.email);
      expect(screen.getByTestId("conc-b-token")).toHaveTextContent("jwt-concurrent-b");
    } finally {
      globalThis.BroadcastChannel = originalBroadcastChannel;
      Object.defineProperty(navigator, "locks", {
        configurable: true,
        value: originalLocks,
      });
    }
  });

  function setupQueuedCrossTabEnv() {
    const originalBroadcastChannel = globalThis.BroadcastChannel;
    const originalLocks = navigator.locks;

    /** @type {Array<{ from: any, data: any }>} */
    const queue = [];
    /** @type {Set<any>} */
    const channels = new Set();
    class QueuedBroadcastChannel {
      constructor() {
        this.onmessage = null;
        channels.add(this);
      }
      postMessage(data) {
        queue.push({ from: this, data });
      }
      close() {
        channels.delete(this);
      }
    }
    function flushBroadcastQueue() {
      while (queue.length > 0) {
        const next = queue.shift();
        if (!next) break;
        for (const ch of channels) {
          if (ch !== next.from && ch.onmessage) {
            ch.onmessage({ data: next.data });
          }
        }
      }
    }

    let lockChain = Promise.resolve();
    const fakeLocks = {
      request(_name, callback) {
        const run = lockChain.then(() => callback({ name: _name }));
        lockChain = run.catch(() => {});
        return run;
      },
    };

    globalThis.BroadcastChannel = /** @type {any} */ (QueuedBroadcastChannel);
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: fakeLocks,
    });

    return {
      queue,
      flushBroadcastQueue,
      restore() {
        globalThis.BroadcastChannel = originalBroadcastChannel;
        Object.defineProperty(navigator, "locks", {
          configurable: true,
          value: originalLocks,
        });
      },
    };
  }

  it("keeps the later lock-holding login in both tabs and clears private caches when an earlier login broadcast arrives asynchronously mid-request", async () => {
    const localSetSpy = vi.spyOn(Storage.prototype, "setItem");
    const env = setupQueuedCrossTabEnv();

    try {
      /** @type {any} */
      let tabAAuth = null;
      /** @type {any} */
      let tabBAuth = null;

      function TabProbe({ prefix, onCapture }) {
        const auth = useAuthSession();
        onCapture(auth);
        const { data } = useQuery({
          queryKey: ["private", "bookings"],
          queryFn: async () => "NEVER_FETCHED",
          enabled: false,
        });
        return (
          <div>
            <span data-testid={`${prefix}-status`}>{auth.status}</span>
            <span data-testid={`${prefix}-email`}>{auth.user?.email ?? "none"}</span>
            <span data-testid={`${prefix}-token`}>{auth.accessToken ?? "none"}</span>
            <span data-testid={`${prefix}-cache`}>{data ?? "CLEARED"}</span>
          </div>
        );
      }

      const tabAQueryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const tabBQueryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      tabAQueryClient.setQueryData(["private", "bookings"], "STAFF_A_INITIAL");
      tabBQueryClient.setQueryData(["private", "bookings"], "STAFF_B_INITIAL");

      /** @type {(v: any) => void} */
      let resolveLoginA = () => {};
      /** @type {(v: any) => void} */
      let resolveLoginB = () => {};
      const loginAMock = vi.fn(
        () =>
          new Promise((resolve) => {
            resolveLoginA = resolve;
          }),
      );
      const loginBMock = vi.fn(
        () =>
          new Promise((resolve) => {
            resolveLoginB = resolve;
          }),
      );

      const baseApi = {
        login: vi.fn(),
        register: vi.fn(),
        resendVerification: vi.fn(),
        verifyEmail: vi.fn(),
        refresh: vi.fn(),
        logout: vi.fn(),
        requestAuthorized: vi.fn(),
      };

      render(
        <>
          <QueryClientProvider client={tabAQueryClient}>
            <AuthSessionProvider
              initialState={authedState(DEMO_USERS.staff)}
              authApi={{ ...baseApi, login: loginAMock }}
              skipBootstrap
            >
              <TabProbe
                prefix="queued-a"
                onCapture={(auth) => {
                  tabAAuth = auth;
                }}
              />
            </AuthSessionProvider>
          </QueryClientProvider>
          <QueryClientProvider client={tabBQueryClient}>
            <AuthSessionProvider
              initialState={authedState(DEMO_USERS.staff)}
              authApi={{ ...baseApi, login: loginBMock }}
              skipBootstrap
            >
              <TabProbe
                prefix="queued-b"
                onCapture={(auth) => {
                  tabBAuth = auth;
                }}
              />
            </AuthSessionProvider>
          </QueryClientProvider>
        </>,
      );

      // 1. Tab A acquires the Web Lock for Customer login; Tab B queues Admin login behind Tab A.
      let loginAPromise;
      let loginBPromise;
      await act(async () => {
        loginAPromise = tabAAuth.login({
          email: DEMO_USERS.customer.email,
          password: "DemoPassword123!",
        });
        loginBPromise = tabBAuth.login({
          email: DEMO_USERS.admin.email,
          password: "DemoPassword123!",
        });
        await Promise.resolve();
      });
      expect(loginAMock).toHaveBeenCalledTimes(1);
      expect(loginBMock).not.toHaveBeenCalled();

      // 2. Tab A completes Customer login, queues SESSION_AUTHENTICATED (undelivered), and releases lock.
      //    Tab B acquires the lock and starts its Admin HTTP request (still pending).
      await act(async () => {
        resolveLoginA({
          accessToken: "jwt-queued-customer",
          expiresInSeconds: 900,
          user: DEMO_USERS.customer,
        });
        await loginAPromise;
        await Promise.resolve();
      });

      expect(loginBMock).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("queued-a-email")).toHaveTextContent(
        DEMO_USERS.customer.email,
      );
      expect(tabAQueryClient.getQueryData(["private", "bookings"])).toBeUndefined();

      // Seed Customer's private query cache in Tab A before Admin broadcast arrives.
      act(() => {
        tabAQueryClient.setQueryData(
          ["private", "bookings"],
          "CUSTOMER_A_PRIVATE_BOOKINGS",
        );
      });
      expect(
        env.queue.some((item) => item.data.type === "SESSION_AUTHENTICATED"),
      ).toBe(true);

      // 3. Deliver Tab A's queued Customer authentication broadcast to Tab B WHILE B's Admin request is pending.
      await act(async () => {
        env.flushBroadcastQueue();
      });

      // 4. Tab B's Admin login resolves -> MUST remain Admin in Tab B AND broadcast Admin to Tab A.
      await act(async () => {
        resolveLoginB({
          accessToken: "jwt-queued-admin",
          expiresInSeconds: 900,
          user: DEMO_USERS.admin,
        });
        await loginBPromise;
        env.flushBroadcastQueue();
      });

      expect(screen.getByTestId("queued-b-status")).toHaveTextContent("authenticated");
      expect(screen.getByTestId("queued-b-email")).toHaveTextContent(
        DEMO_USERS.admin.email,
      );
      expect(screen.getByTestId("queued-b-token")).toHaveTextContent(
        "jwt-queued-admin",
      );
      expect(screen.getByTestId("queued-a-status")).toHaveTextContent("authenticated");
      expect(screen.getByTestId("queued-a-email")).toHaveTextContent(
        DEMO_USERS.admin.email,
      );
      expect(screen.getByTestId("queued-a-token")).toHaveTextContent(
        "jwt-queued-admin",
      );
      expect(tabAQueryClient.getQueryData(["private", "bookings"])).toBeUndefined();
      expect(tabBQueryClient.getQueryData(["private", "bookings"])).toBeUndefined();
      expect(screen.getByTestId("queued-a-cache")).toHaveTextContent("CLEARED");
      expect(screen.getByTestId("queued-b-cache")).toHaveTextContent("CLEARED");
      expect(localSetSpy).not.toHaveBeenCalled();
    } finally {
      localSetSpy.mockRestore();
      env.restore();
    }
  });

  it("preserves logout invalidation for an executing login even after an earlier queued login broadcast arrives", async () => {
    const env = setupQueuedCrossTabEnv();

    try {
      /** @type {any} */
      let tabAAuth = null;
      /** @type {any} */
      let tabBAuth = null;

      function TabProbe({ prefix, onCapture }) {
        const auth = useAuthSession();
        onCapture(auth);
        return (
          <div>
            <span data-testid={`${prefix}-status`}>{auth.status}</span>
            <span data-testid={`${prefix}-email`}>{auth.user?.email ?? "none"}</span>
            <span data-testid={`${prefix}-token`}>{auth.accessToken ?? "none"}</span>
          </div>
        );
      }

      const tabAQueryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const tabBQueryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      tabAQueryClient.setQueryData(["private", "bookings"], "CUSTOMER_A_PRIVATE");
      tabBQueryClient.setQueryData(["private", "bookings"], "STAFF_B_PRIVATE");

      /** @type {(v: any) => void} */
      let resolveLoginA = () => {};
      /** @type {(v: any) => void} */
      let resolveLoginB = () => {};
      const loginAMock = vi.fn(
        () =>
          new Promise((resolve) => {
            resolveLoginA = resolve;
          }),
      );
      const loginBMock = vi.fn(
        () =>
          new Promise((resolve) => {
            resolveLoginB = resolve;
          }),
      );
      const logoutMock = vi.fn().mockResolvedValue(undefined);

      const baseApi = {
        login: vi.fn(),
        register: vi.fn(),
        resendVerification: vi.fn(),
        verifyEmail: vi.fn(),
        refresh: vi.fn(),
        logout: logoutMock,
        requestAuthorized: vi.fn(),
      };

      const guestState = {
        status: /** @type {const} */ ("unauthenticated"),
        accessToken: null,
        expiresAt: null,
        user: null,
        lastReason: null,
        refreshBlocked: false,
      };

      render(
        <>
          <QueryClientProvider client={tabAQueryClient}>
            <AuthSessionProvider
              initialState={guestState}
              authApi={{ ...baseApi, login: loginAMock }}
              skipBootstrap
            >
              <TabProbe
                prefix="logout-race-a"
                onCapture={(auth) => {
                  tabAAuth = auth;
                }}
              />
            </AuthSessionProvider>
          </QueryClientProvider>
          <QueryClientProvider client={tabBQueryClient}>
            <AuthSessionProvider
              initialState={guestState}
              authApi={{ ...baseApi, login: loginBMock }}
              skipBootstrap
            >
              <TabProbe
                prefix="logout-race-b"
                onCapture={(auth) => {
                  tabBAuth = auth;
                }}
              />
            </AuthSessionProvider>
          </QueryClientProvider>
        </>,
      );

      // 1. Tab A completes Customer login; Tab B acquires lock and starts Admin login.
      let loginAPromise;
      let loginBPromise;
      await act(async () => {
        loginAPromise = tabAAuth.login({
          email: DEMO_USERS.customer.email,
          password: "DemoPassword123!",
        });
        loginBPromise = tabBAuth.login({
          email: DEMO_USERS.admin.email,
          password: "DemoPassword123!",
        });
        await Promise.resolve();
      });

      await act(async () => {
        resolveLoginA({
          accessToken: "jwt-logout-race-a",
          expiresInSeconds: 900,
          user: DEMO_USERS.customer,
        });
        await loginAPromise;
        await Promise.resolve();
      });
      expect(loginBMock).toHaveBeenCalledTimes(1);

      // 2. Deliver A's queued authentication message, then trigger logout in Tab B while Admin login is still pending.
      let logoutPromise;
      await act(async () => {
        env.flushBroadcastQueue();
        logoutPromise = tabBAuth.logout();
        env.flushBroadcastQueue();
      });

      // 3. Admin login resolves late -> MUST NOT apply or broadcast Admin; logout finishes and clears both tabs.
      await act(async () => {
        resolveLoginB({
          accessToken: "jwt-logout-race-admin",
          expiresInSeconds: 900,
          user: DEMO_USERS.admin,
        });
        await Promise.all([loginBPromise, logoutPromise]);
        env.flushBroadcastQueue();
      });

      expect(logoutMock).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("logout-race-a-status")).toHaveTextContent(
        "unauthenticated",
      );
      expect(screen.getByTestId("logout-race-a-email")).toHaveTextContent("none");
      expect(screen.getByTestId("logout-race-b-status")).toHaveTextContent(
        "unauthenticated",
      );
      expect(screen.getByTestId("logout-race-b-email")).toHaveTextContent("none");
      expect(tabAQueryClient.getQueryData(["private", "bookings"])).toBeUndefined();
      expect(tabBQueryClient.getQueryData(["private", "bookings"])).toBeUndefined();
    } finally {
      env.restore();
    }
  });

  it("adopts an earlier queued login and clears stale private cache if the later lock-holding login fails", async () => {
    const env = setupQueuedCrossTabEnv();

    try {
      /** @type {any} */
      let tabAAuth = null;
      /** @type {any} */
      let tabBAuth = null;

      function TabProbe({ prefix, onCapture }) {
        const auth = useAuthSession();
        onCapture(auth);
        return (
          <div>
            <span data-testid={`${prefix}-email`}>{auth.user?.email ?? "none"}</span>
            <span data-testid={`${prefix}-token`}>{auth.accessToken ?? "none"}</span>
          </div>
        );
      }

      const tabAQueryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const tabBQueryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      tabBQueryClient.setQueryData(["private", "bookings"], "STAFF_B_STALE_PRIVATE");

      /** @type {(v: any) => void} */
      let resolveLoginA = () => {};
      /** @type {(err: any) => void} */
      let rejectLoginB = () => {};
      const loginAMock = vi.fn(
        () =>
          new Promise((resolve) => {
            resolveLoginA = resolve;
          }),
      );
      const loginBMock = vi.fn(
        () =>
          new Promise((_resolve, reject) => {
            rejectLoginB = reject;
          }),
      );

      const baseApi = {
        login: vi.fn(),
        register: vi.fn(),
        resendVerification: vi.fn(),
        verifyEmail: vi.fn(),
        refresh: vi.fn(),
        logout: vi.fn(),
        requestAuthorized: vi.fn(),
      };

      render(
        <>
          <QueryClientProvider client={tabAQueryClient}>
            <AuthSessionProvider
              initialState={authedState(DEMO_USERS.staff)}
              authApi={{ ...baseApi, login: loginAMock }}
              skipBootstrap
            >
              <TabProbe
                prefix="fail-queued-a"
                onCapture={(auth) => {
                  tabAAuth = auth;
                }}
              />
            </AuthSessionProvider>
          </QueryClientProvider>
          <QueryClientProvider client={tabBQueryClient}>
            <AuthSessionProvider
              initialState={authedState(DEMO_USERS.staff)}
              authApi={{ ...baseApi, login: loginBMock }}
              skipBootstrap
            >
              <TabProbe
                prefix="fail-queued-b"
                onCapture={(auth) => {
                  tabBAuth = auth;
                }}
              />
            </AuthSessionProvider>
          </QueryClientProvider>
        </>,
      );

      let loginAPromise;
      let loginBPromise;
      await act(async () => {
        loginAPromise = tabAAuth.login({
          email: DEMO_USERS.customer.email,
          password: "DemoPassword123!",
        });
        loginBPromise = tabBAuth.login({
          email: DEMO_USERS.admin.email,
          password: "WrongPassword!",
        });
        await Promise.resolve();
      });

      await act(async () => {
        resolveLoginA({
          accessToken: "jwt-fail-fallback-customer",
          expiresInSeconds: 900,
          user: DEMO_USERS.customer,
        });
        await loginAPromise;
        await Promise.resolve();
      });
      expect(loginBMock).toHaveBeenCalledTimes(1);

      // Deliver Tab A's queued Customer broadcast while Tab B's invalid Admin login is pending.
      await act(async () => {
        env.flushBroadcastQueue();
      });

      // Tab B's Admin login fails -> Tab B MUST reject with 401 AND converge to Customer A, clearing Staff cache.
      await act(async () => {
        rejectLoginB({
          status: 401,
          code: "AUTH_INVALID_CREDENTIALS",
          message: "Invalid credentials",
        });
        await expect(loginBPromise).rejects.toMatchObject({
          code: "AUTH_INVALID_CREDENTIALS",
        });
        env.flushBroadcastQueue();
      });

      expect(screen.getByTestId("fail-queued-a-email")).toHaveTextContent(
        DEMO_USERS.customer.email,
      );
      expect(screen.getByTestId("fail-queued-b-email")).toHaveTextContent(
        DEMO_USERS.customer.email,
      );
      expect(screen.getByTestId("fail-queued-b-token")).toHaveTextContent(
        "jwt-fail-fallback-customer",
      );
      expect(tabBQueryClient.getQueryData(["private", "bookings"])).toBeUndefined();
    } finally {
      env.restore();
    }
  });
});

const showtimeApi = "/operations/showtimes";
const showtimeId = "11111111-1111-4111-8111-111111111142";
const showtimeDetail = {
  id: showtimeId,
  movie: { id: "11111111-1111-4111-8111-111111111143", title: "Mai" },
  cinema: { id: DEMO_USERS.manager.cinemaClusterId, name: "Cụm rạp Quận 1" },
  room: { id: "11111111-1111-4111-8111-111111111144", name: "Phòng 01" },
  scheduledStart: "2027-06-20T12:30:00Z",
  scheduledEnd: "2027-06-20T14:41:00Z",
  status: "draft",
  format: "2d",
  canEdit: true,
  editableFields: ["movieId", "roomId", "scheduledStart", "format"],
  allowedActions: ["open_sales"],
  blocks: [],
};

function showtimePage(items) {
  return { items, page: 1, pageSize: 20, totalItems: items.length };
}

describe("Showtime operations — SCR-OPS-01 through SCR-OPS-03", () => {
  it("keeps date filters when Staff returns from scoped read-only details", async () => {
    const user = userEvent.setup();
    const { mockApi, router } = renderApp({
      initialEntries: [showtimeApi + "?dateFrom=2027-06-20&dateTo=2027-06-20"],
      initialAuthState: authedState(DEMO_USERS.staff),
      authApi: {
        requestAuthorized: vi.fn((path) => Promise.resolve(path.includes(showtimeId)
          ? { ...showtimeDetail, canEdit: false, allowedActions: [] }
          : showtimePage([showtimeDetail]))),
      },
    });
    await screen.findByRole("heading", { name: /danh sách suất chiếu/i });
    expect(screen.queryByRole("link", { name: /tạo suất chiếu/i })).toBeNull();
    expect(await screen.findByRole("link", { name: "Soát vé" })).toBeInTheDocument();
    expect(mockApi.requestAuthorized.mock.calls[0][0]).toContain("dateFrom=2027-06-20");
    await user.click(screen.getByRole("link", { name: "Chi tiết" }));
    await screen.findByRole("heading", { name: /Mai — Phòng 01/ });
    expect(screen.queryByRole("link", { name: /chỉnh sửa/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mở bán" })).toBeNull();
    await user.click(screen.getByRole("link", { name: /quay lại danh sách/i }));
    await screen.findByRole("heading", { name: /danh sách suất chiếu/i });
    expect(router.state.location.search).toContain("dateTo=2027-06-20");
  });

  it("preserves Manager scheduling input after overlap and opens saved draft detail", async () => {
    const user = userEvent.setup();
    const writes = vi.fn()
      .mockRejectedValueOnce({ status: 409, code: "SHOWTIME_OVERLAP" })
      .mockResolvedValueOnce(showtimeDetail);
    renderApp({
      initialEntries: [showtimeApi + "/new"],
      initialAuthState: authedState(DEMO_USERS.manager),
      authApi: {
        requestAuthorized: vi.fn((path, options) => {
          if (options.method === "POST") return writes(options.body);
          if (path.includes("type=movie")) return Promise.resolve(showtimePage([
            { id: showtimeDetail.movie.id, label: "Mai", cinemaClusterId: null },
          ]));
          if (path.includes("type=room")) return Promise.resolve(showtimePage([
            { id: showtimeDetail.room.id, label: "Phòng 01", cinemaClusterId: showtimeDetail.cinema.id },
          ]));
          return Promise.resolve(showtimeDetail);
        }),
      },
    });
    await screen.findByRole("option", { name: "Mai" });
    const save = screen.getByRole("button", { name: /lưu suất chiếu/i });
    await user.click(save);
    expect(screen.getByLabelText("Phim")).toHaveAttribute("aria-invalid", "true");
    expect(writes).not.toHaveBeenCalled();
    await user.selectOptions(screen.getByLabelText("Phim"), showtimeDetail.movie.id);
    await user.selectOptions(screen.getByLabelText("Phòng chiếu"), showtimeDetail.room.id);
    await user.type(screen.getByLabelText(/ngày và giờ bắt đầu/i), "2027-06-20T19:30");
    await user.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent(/trùng lịch/i);
    expect(screen.getByLabelText("Phim")).toHaveValue(showtimeDetail.movie.id);
    expect(screen.getByLabelText(/ngày và giờ bắt đầu/i)).toHaveValue("2027-06-20T19:30");
    expect(writes).toHaveBeenLastCalledWith({
      movieId: showtimeDetail.movie.id, roomId: showtimeDetail.room.id,
      format: "2d", scheduledStart: "2027-06-20T12:30:00.000Z",
    });
    await user.click(save);
    expect(await screen.findByRole("heading", { name: /Mai — Phòng 01/ })).toBeInTheDocument();
  });

  it("returns a list-origin edit to the previously filtered list on cancel", async () => {
    const user = userEvent.setup();
    const filters = "?status=draft";
    const { router } = renderApp({
      initialEntries: [showtimeApi + filters],
      initialAuthState: authedState(DEMO_USERS.manager),
      authApi: {
        requestAuthorized: vi.fn((path) => {
          if (path.includes(showtimeId)) return Promise.resolve(showtimeDetail);
          const items = path.includes("showtime-options") ? [] : [showtimeDetail];
          return Promise.resolve(showtimePage(items));
        }),
      },
    });
    await user.click(await screen.findByRole("link", { name: "Chỉnh sửa" }));
    await user.click(await screen.findByRole("button", { name: "Hủy" }));
    await screen.findByRole("heading", { name: /danh sách suất chiếu/i });
    expect(router.state.location.search).toBe(filters);
  });

  it.each(["breadcrumb", "cancel", "browser back"])(
    "guards dirty showtime navigation via %s",
    async (exit) => {
      const user = userEvent.setup();
      const filters = "?status=draft";
      const { router } = renderApp({
        initialEntries: [showtimeApi + filters],
        initialAuthState: authedState(DEMO_USERS.manager),
        authApi: {
          requestAuthorized: vi.fn(async (path) => {
            if (path.includes(showtimeId)) return showtimeDetail;
            return showtimePage(
              path.includes("showtime-options") ? [] : [showtimeDetail],
            );
          }),
        },
      });
      await user.click(await screen.findByRole("link", { name: "Chỉnh sửa" }));
      const format = await screen.findByLabelText("Định dạng chiếu");
      await user.selectOptions(format, "3d");

      const leave = () => {
        if (exit === "browser back") return act(() => router.navigate(-1));
        const main = within(screen.getByRole("main"));
        return user.click(
          exit === "breadcrumb"
            ? main.getByRole("link", { name: "Suất chiếu" })
            : main.getByRole("button", { name: "Hủy" }),
        );
      };
      await leave();
      const dialog = await screen.findByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: "Ở lại" }));
      expect(dialog).not.toBeInTheDocument();
      expect(format).toHaveValue("3d");

      await leave();
      await user.click(
        within(await screen.findByRole("dialog")).getByRole("button", {
          name: "Bỏ thay đổi",
        }),
      );
      await screen.findByRole("heading", { name: /danh sách suất chiếu/i });
      expect(router.state.location.search).toBe(filters);
    },
  );

  it("identifies same-named scheduling rooms by cinema for Admin", async () => {
    const first = showtimeDetail.cinema;
    const second = { id: "11111111-1111-4111-8111-111111111155", name: "Cụm rạp Quận 5" };
    renderApp({
      initialEntries: [showtimeApi + "/new"],
      initialAuthState: authedState(DEMO_USERS.admin),
      authApi: {
        requestAuthorized: vi.fn((path) => {
          let items = [];
          if (path.includes("cinema-clusters")) items = [first, second];
          if (path.includes("type=room")) items = [
            { id: showtimeDetail.room.id, label: "Phòng 01", cinemaClusterId: first.id },
            { id: "11111111-1111-4111-8111-111111111156", label: "Phòng 01", cinemaClusterId: second.id },
          ];
          return Promise.resolve(showtimePage(items));
        }),
      },
    });
    expect(await screen.findByRole("option", { name: "Phòng 01 — Cụm rạp Quận 1" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Phòng 01 — Cụm rạp Quận 5" })).toBeInTheDocument();
  });

  it("confirms a Core-provided action and refreshes eligibility after a stale transition", async () => {
    const user = userEvent.setup();
    const read = vi.fn()
      .mockResolvedValueOnce(showtimeDetail)
      .mockResolvedValue({
        ...showtimeDetail, status: "on_sale", allowedActions: [],
        blocks: [{ target: "start", reason: "too_early" }],
      });
    const write = vi.fn().mockRejectedValue({ status: 409, code: "INVALID_SHOWTIME_TRANSITION" });
    renderApp({
      initialEntries: [showtimeApi + "/" + showtimeId],
      initialAuthState: authedState(DEMO_USERS.manager),
      authApi: {
        requestAuthorized: vi.fn((_path, options) => options.method === "POST" ? write(options) : read()),
      },
    });
    await user.click(await screen.findByRole("button", { name: "Mở bán" }));
    const confirmation = screen.getByRole("dialog", { name: /mở bán/i });
    expect(write).not.toHaveBeenCalled();
    await user.click(within(confirmation).getByRole("button", { name: "Xác nhận" }));
    expect(await screen.findByText(/trạng thái suất chiếu đã thay đổi/i)).toBeInTheDocument();
    expect(write).toHaveBeenCalledWith(expect.objectContaining({
      body: { action: "open_sales" }, idempotencyKey: expect.any(String),
    }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Mở bán" })).toBeNull());
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("refreshes current detail after replaying an uncertain lifecycle result over HTTP", async () => {
    const user = userEvent.setup();
    const read = vi.fn()
      .mockResolvedValueOnce(showtimeDetail)
      .mockResolvedValue({ ...showtimeDetail, status: "started", canEdit: false, allowedActions: [] });
    const write = vi.fn()
      .mockRejectedValueOnce({ status: 0, code: "NETWORK_ERROR" })
      .mockResolvedValue({ ...showtimeDetail, status: "on_sale", allowedActions: [] });
    renderApp({
      initialEntries: [showtimeApi + "/" + showtimeId],
      initialAuthState: authedState(DEMO_USERS.manager),
      authApi: {
        requestAuthorized: vi.fn((_path, options) => options.method === "POST" ? write(options) : read()),
      },
    });
    const openSales = await screen.findByRole("button", { name: "Mở bán" });
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    try {
      await user.click(openSales);
    } finally {
      vi.unstubAllGlobals();
    }
    const dialog = screen.getByRole("dialog", { name: /mở bán/i });
    const confirm = within(dialog).getByRole("button", { name: "Xác nhận" });
    await user.click(confirm);
    await within(dialog).findByRole("alert");
    await user.click(confirm);
    expect(await screen.findByText("Đang chiếu", { exact: true })).toBeInTheDocument();
    expect(write.mock.calls[0][0].idempotencyKey).toMatch(
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
    );
    expect(write.mock.calls[0][0].idempotencyKey).toBe(write.mock.calls[1][0].idempotencyKey);
    expect(read).toHaveBeenCalledTimes(2);
  });
});

describe("SCR-BKG-01 seat selection", () => {
  const id = "00000000-0000-4000-8000-000000000005";
  const unitId = "00000000-0000-4000-8000-000000000008";
  const bookingId = "00000000-0000-4000-8000-000000000006";
  const seatPath = `/showtimes/${id}/seats`;
  const concessionsPath = `/checkout/${bookingId}/concessions`;
  const snapshot = {
    showtime: { id, movieTitle: "River", cinema: { name: "Riverside" }, roomName: "Room 1",
      scheduledStart: "2030-12-20T12:00:00Z", format: "2d", bookable: true },
    serverTime: "2030-12-20T11:00:00Z", seatVersion: "1", screenSide: "top", pricingStatus: "no_match", prices: null,
    units: [{ unitId, seatType: "regular", status: "available", slots: [{ label: "A1", gridX: 0, gridY: 0, rowLabel: "A", segmentIndex: 0 }] }],
  };

  beforeEach(() => vi.stubGlobal("WebSocket", class { constructor() { throw new Error("Offline feed"); } }));
  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it("supports keyboard selection, shows a server hold and continues to the authorized checkout route", async () => {
    const held = { bookingId, showtimeId: id, unitIds: [unitId], bookingVersion: "b1", serverTime: snapshot.serverTime, expiresAt: "2030-12-20T11:10:00Z" };
    const requestAuthorized = vi.fn().mockImplementation((path) => path.endsWith("/holds") ? held : snapshot);
    const { router } = renderApp({ initialEntries: [seatPath], initialAuthState: authedState(DEMO_USERS.customer),
      authApi: { requestAuthorized },
      extraRoutes: [{ path: "checkout/:bookingId/concessions", element: <h1>Concessions fixture</h1> }],
    });
    const user = userEvent.setup();
    const seat = await screen.findByRole("button", { name: /A1.*Còn trống/i });
    seat.focus();
    await user.keyboard("{Enter}");
    expect(seat).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText(/Thời gian giữ ghế/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Giữ ghế" }));
    expect(await screen.findByText("Thời gian giữ ghế")).toBeInTheDocument();
    expect(requestAuthorized).toHaveBeenCalledWith(`/showtimes/${id}/holds`, expect.objectContaining({
      method: "POST", idempotencyKey: expect.any(String), body: { unitIds: [unitId] },
    }), "in-memory-jwt");
    await user.click(screen.getByRole("button", { name: "Tiếp tục" }));
    expect(router.state.location.pathname).toBe(concessionsPath);
    expect(await screen.findByRole("heading", { name: "Concessions fixture" })).toBeInTheDocument();
  });

  it("refreshes conflicts and never displays ownership inferred from a public held flag", async () => {
    const requestAuthorized = vi.fn()
      .mockResolvedValueOnce(snapshot)
      .mockRejectedValueOnce({ status: 409, code: "SEAT_UNAVAILABLE" })
      .mockResolvedValue({ ...snapshot, units: [{ ...snapshot.units[0], status: "held" }] });
    renderApp({ initialEntries: [seatPath], initialAuthState: authedState(DEMO_USERS.customer), authApi: { requestAuthorized } });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /A1.*Còn trống/i }));
    await user.click(screen.getByRole("button", { name: "Giữ ghế" }));
    expect(await screen.findByRole("button", { name: /A1.*Đang được giữ/i })).toBeDisabled();
    expect(screen.queryByText(/Thời gian giữ ghế/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tiếp tục" })).not.toBeInTheDocument();
  });

  it("restores a held selection only through the authorized booking read on reload", async () => {
    sessionStorage.setItem(`cinema:seat-booking:${DEMO_USERS.customer.id}:${id}`, bookingId);
    const heldSnapshot = { ...snapshot, units: [{ ...snapshot.units[0], status: "held" }] };
    const requestAuthorized = vi.fn().mockImplementation((path) => path === `/bookings/${bookingId}` ? {
      id: bookingId, showtime: snapshot.showtime, status: "pending", heldUnitIds: [unitId], bookingVersion: "b1",
      serverTime: snapshot.serverTime, holdExpiresAt: "2030-12-20T11:09:00Z", checkoutLocked: false,
    } : heldSnapshot);
    renderApp({ initialEntries: [seatPath], initialAuthState: authedState(DEMO_USERS.customer), authApi: { requestAuthorized } });
    expect(await screen.findByRole("button", { name: /A1.*Bạn đang giữ/i })).toHaveAttribute("aria-pressed", "true");
    expect(requestAuthorized).toHaveBeenCalledWith(`/bookings/${bookingId}`, expect.anything(), "in-memory-jwt");
    expect(screen.getByRole("button", { name: "Tiếp tục" })).toBeEnabled();
  });
});
