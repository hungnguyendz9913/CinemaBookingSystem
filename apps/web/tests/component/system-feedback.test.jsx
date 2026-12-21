import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { ApiError } from "../../src/features/auth/api.js";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { createAppRoutes } from "../../src/routes/router.jsx";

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

function renderWithRouter({
  initialEntries = ["/"],
  initialAuthState = undefined,
  authApi = undefined,
  extraRoutes = [],
  extraOpsRoutes = [],
  extraAdminRoutes = [],
} = {}) {
  const routes = createAppRoutes({ extraRoutes });
  if (extraOpsRoutes.length > 0 && routes[1]?.children) {
    routes[1].children.unshift(...extraOpsRoutes);
  }
  if (extraAdminRoutes.length > 0 && routes[2]?.children) {
    routes[2].children.unshift(...extraAdminRoutes);
  }

  const router = createMemoryRouter(routes, { initialEntries });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const mockApi = {
    login: vi.fn(),
    register: vi.fn(),
    resendVerification: vi.fn(),
    verifyEmail: vi.fn(),
    refresh: vi.fn().mockRejectedValue({
      status: 401,
      code: ERROR_CODES.AUTH_REFRESH_INVALID,
      message: "No session",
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

  return { ...view, router, mockApi };
}

describe("Shell-aware route error boundaries & operational fallback routes", () => {
  it("renders 401 ApiError route failures with safe sign-in recovery inside PublicShell", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    function Throw401() {
      throw new ApiError({
        status: 401,
        code: ERROR_CODES.AUTH_TOKEN_EXPIRED,
        message: "Token expired",
        requestId: "req-route-401",
      });
    }

    renderWithRouter({
      initialEntries: ["/protected-401-test"],
      initialAuthState: authedState(DEMO_USERS.customer),
      extraRoutes: [{ path: "protected-401-test", Component: Throw401 }],
    });

    const heading = await screen.findByRole("heading", {
      name: /phiên đăng nhập đã hết hạn/i,
    });
    expect(heading).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: /điều hướng chính/i })).toBeInTheDocument();

    const main = screen.getByRole("main");
    expect(within(main).getByRole("link", { name: /^đăng nhập$/i })).toHaveAttribute(
      "href",
      "/sign-in?returnTo=%2Fprotected-401-test",
    );
    expect(within(main).getByText(/req-route-401/)).toBeInTheDocument();
    consoleErrorSpy.mockRestore();
  });

  it("renders 429 ApiError route failures with Retry-After guidance inside PublicShell", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    function Throw429() {
      throw new ApiError({
        status: 429,
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
        message: "Too many requests",
        retryAfterSeconds: 30,
      });
    }

    renderWithRouter({
      initialEntries: ["/rate-limit-test"],
      initialAuthState: authedState(DEMO_USERS.customer),
      extraRoutes: [{ path: "rate-limit-test", Component: Throw429 }],
    });

    expect(
      await screen.findByRole("heading", { name: /tạm thời giới hạn thao tác/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/30 giây/i)).toBeInTheDocument();
    consoleErrorSpy.mockRestore();
  });

  it("preserves OpsAdminShell when an operational route throws 500 or hits an unmatched /operations/* path", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    function ExplodingOpsRoute() {
      throw new Error("SELECT * FROM showtimes WHERE secret_col = 'leak'");
    }

    const firstView = renderWithRouter({
      initialEntries: ["/operations/boom"],
      initialAuthState: authedState(DEMO_USERS.staff),
      extraOpsRoutes: [{ path: "boom", Component: ExplodingOpsRoute }],
    });

    expect(
      await screen.findByRole("heading", { name: /đã xảy ra lỗi hệ thống/i }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("navigation", { name: /điều hướng vận hành/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/SELECT \*|secret_col/i)).toBeNull();
    consoleErrorSpy.mockRestore();
    firstView.unmount();

    renderWithRouter({
      initialEntries: ["/operations/duong-dan-sai"],
      initialAuthState: authedState(DEMO_USERS.staff),
    });

    expect(
      await screen.findByRole("heading", { name: /không tìm thấy trang/i }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("navigation", { name: /điều hướng vận hành/i }),
    ).toBeInTheDocument();
  });

  it("preserves OpsAdminShell for unmatched /admin/* paths and /forbidden for operational roles", async () => {
    const firstView = renderWithRouter({
      initialEntries: ["/admin/duong-dan-khong-ton-tai"],
      initialAuthState: authedState(DEMO_USERS.admin),
    });

    expect(
      await screen.findByRole("heading", { name: /không tìm thấy trang/i }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("navigation", { name: /điều hướng vận hành/i }),
    ).toBeInTheDocument();
    firstView.unmount();

    const { router, mockApi } = renderWithRouter({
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
      await screen.findByRole("navigation", { name: /điều hướng vận hành/i }),
    ).toBeInTheDocument();
    expect(mockApi.refresh).not.toHaveBeenCalled();
  });

  it("renders AUTH-10 session_rejected on /operations/* inside a valid shell <main> landmark without refresh loops", async () => {
    const refreshMock = vi.fn().mockRejectedValue({
      status: 403,
      code: ERROR_CODES.AUTH_ORIGIN_FORBIDDEN,
      message: "Origin rejected",
    });

    renderWithRouter({
      initialEntries: ["/operations/showtimes"],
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
    expect(
      screen.queryByRole("navigation", { name: /điều hướng vận hành/i }),
    ).toBeNull();
  });
});
