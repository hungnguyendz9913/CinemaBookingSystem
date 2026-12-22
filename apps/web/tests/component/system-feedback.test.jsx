import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { ApiErrorFeedback } from "../../src/components/ui/api-error-feedback.jsx";
import { ApiError } from "../../src/features/auth/api.js";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { SystemFeedbackPage } from "../../src/pages/system-feedback-page.jsx";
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
  const opsRoute = routes.find((route) => route.path === "/operations");
  if (extraOpsRoutes.length > 0 && opsRoute?.children) {
    opsRoute.children.unshift(...extraOpsRoutes);
  }
  const adminRoute = routes.find((route) => route.path === "/admin");
  if (extraAdminRoutes.length > 0 && adminRoute?.children) {
    adminRoute.children.unshift(...extraAdminRoutes);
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
  it("renders 401 ApiError route failures with safe sign-in recovery inside PublicShell and clears stale auth on Đăng nhập", async () => {
    const user = userEvent.setup();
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

    const { router, mockApi } = renderWithRouter({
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
    const signInLink = within(main).getByRole("link", { name: /^đăng nhập$/i });
    expect(signInLink).toHaveAttribute(
      "href",
      "/sign-in?returnTo=%2Fprotected-401-test",
    );
    expect(
      within(main).queryByText(/req-route-401|AUTH-\d+|COMMON-\d+|mã trạng thái|mã yêu cầu/i),
    ).toBeNull();

    await user.click(signInLink);

    expect(
      await screen.findByRole("heading", { name: /đăng nhập tài khoản/i }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/sign-in");
    expect(router.state.location.search).toBe("?returnTo=%2Fprotected-401-test");
    expect(mockApi.logout).toHaveBeenCalledTimes(1);
    expect(mockApi.refresh).not.toHaveBeenCalled();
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
    const user = userEvent.setup();
    const refreshMock = vi.fn().mockRejectedValue({
      status: 403,
      code: ERROR_CODES.AUTH_ORIGIN_FORBIDDEN,
      message: "Origin rejected",
    });

    const { router, mockApi } = renderWithRouter({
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
    const signInLink = within(main).getByRole("link", { name: /đăng nhập/i });
    expect(signInLink).toHaveAttribute("href", "/sign-in");
    expect(
      screen.queryByRole("navigation", { name: /điều hướng vận hành/i }),
    ).toBeNull();

    await user.click(signInLink);

    expect(
      await screen.findByRole("heading", { name: /đăng nhập tài khoản/i }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/sign-in");
    expect(mockApi.logout).not.toHaveBeenCalled();
    expect(refreshMock).toHaveBeenCalledTimes(1);
  });
});

describe("SCR-SYS-01 variants, Safe Back/Retry, A11y focus & ApiErrorFeedback", () => {
  it("focuses the primary heading on mount and meets >=44px touch-target and role announcement rules", async () => {
    renderWithRouter({
      initialEntries: ["/forbidden"],
      initialAuthState: authedState(DEMO_USERS.customer),
    });

    const heading = await screen.findByRole("heading", {
      name: /không có quyền truy cập/i,
    });
    expect(heading).toHaveFocus();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.queryByText(/AUTH-\d+|COMMON-\d+|mã trạng thái|mã yêu cầu/i),
    ).toBeNull();

    const homeLink = screen.getByRole("link", { name: /về trang được phép/i });
    expect(homeLink.className).toMatch(/min-h-11/);
    expect(homeLink.className).toMatch(/focus-visible:outline-\[var\(--ring\)\]/);
  });

  it("falls back to permitted role home on Quay lại when history idx is 0", async () => {
    const user = userEvent.setup();
    const originalState = window.history.state;
    window.history.replaceState({ idx: 0 }, "", "/operations/unknown");

    try {
      const { router } = renderWithRouter({
        initialEntries: ["/operations/unknown"],
        initialAuthState: authedState(DEMO_USERS.staff),
      });

      const backButton = await screen.findByRole("button", { name: /quay lại/i });
      await user.click(backButton);

      await waitFor(() => {
        expect(router.state.location.pathname).toBe("/operations/showtimes");
      });
    } finally {
      window.history.replaceState(originalState, "", "/");
    }
  });

  it("invokes contextual onRetry on 500 without forcing window.location.reload", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    renderWithRouter({
      initialEntries: ["/custom-retry"],
      initialAuthState: authedState(DEMO_USERS.customer),
      extraRoutes: [
        {
          path: "custom-retry",
          element: (
            <SystemFeedbackPage
              mode="server_error"
              requestId="req-retry-500"
              onRetry={onRetry}
            />
          ),
        },
      ],
    });

    const retryButton = await screen.findByRole("button", { name: /thử lại/i });
    await user.click(retryButton);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText(/req-retry-500|AUTH-\d+|COMMON-\d+|mã trạng thái|mã yêu cầu/i),
    ).toBeNull();
  });

  it("renders ApiErrorFeedback for 404, 429, 401, and 500 in compact and full modes without leaking internals", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    renderWithRouter({
      initialEntries: ["/inline-errors"],
      initialAuthState: authedState(DEMO_USERS.admin),
      extraRoutes: [
        {
          path: "inline-errors",
          element: (
            <div>
              <ApiErrorFeedback
                compact
                error={
                  new ApiError({
                    status: 500,
                    code: ERROR_CODES.INTERNAL_ERROR,
                    message: "SELECT password_hash FROM users",
                    requestId: "req-compact-500",
                  })
                }
                onRetry={onRetry}
                backTo={{ to: "/admin/movies", label: "Quay lại danh sách phim" }}
              />
              <ApiErrorFeedback
                error={
                  new ApiError({
                    status: 404,
                    code: ERROR_CODES.RESOURCE_NOT_FOUND,
                    message: "Belongs to cluster B",
                  })
                }
              />
            </div>
          ),
        },
      ],
    });

    expect(
      await screen.findByRole("heading", {
        name: /không tìm thấy trang hoặc tài nguyên/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.queryByText(
        /req-compact-500|AUTH-\d+|COMMON-\d+|mã trạng thái|mã yêu cầu|SELECT password_hash|Belongs to cluster B/i,
      ),
    ).toBeNull();

    const listLink = screen.getByRole("link", {
      name: /quay lại danh sách phim/i,
    });
    expect(listLink).toHaveAttribute("href", "/admin/movies");
    expect(listLink.className).toMatch(/min-h-11/);

    await user.click(screen.getByRole("button", { name: /thử lại/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("clears stale authenticated state when clicking Đăng nhập on compact ApiErrorFeedback for 401", async () => {
    const user = userEvent.setup();
    const { router, mockApi } = renderWithRouter({
      initialEntries: ["/operations/compact-401"],
      initialAuthState: authedState(DEMO_USERS.staff),
      extraOpsRoutes: [
        {
          path: "compact-401",
          element: (
            <ApiErrorFeedback
              compact
              error={
                new ApiError({
                  status: 401,
                  code: ERROR_CODES.AUTH_TOKEN_EXPIRED,
                  message: "Token expired",
                })
              }
            />
          ),
        },
      ],
    });

    const signInLink = await screen.findByRole("link", { name: /^đăng nhập$/i });
    expect(signInLink).toHaveAttribute(
      "href",
      "/sign-in?returnTo=%2Foperations%2Fcompact-401",
    );

    await user.click(signInLink);

    expect(
      await screen.findByRole("heading", { name: /đăng nhập tài khoản/i }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/sign-in");
    expect(router.state.location.search).toBe(
      "?returnTo=%2Foperations%2Fcompact-401",
    );
    expect(mockApi.logout).toHaveBeenCalledTimes(1);
    expect(mockApi.refresh).not.toHaveBeenCalled();
  });

  it("fails closed and preserves sanitized returnTo when logout fails during 401 reauthentication", async () => {
    const user = userEvent.setup();
    const { router, mockApi } = renderWithRouter({
      initialEntries: ["/operations/compact-401-fail"],
      initialAuthState: authedState(DEMO_USERS.staff),
      authApi: {
        logout: vi.fn().mockRejectedValue(new Error("Logout network error")),
      },
      extraOpsRoutes: [
        {
          path: "compact-401-fail",
          element: (
            <ApiErrorFeedback
              compact
              error={
                new ApiError({
                  status: 401,
                  code: ERROR_CODES.AUTH_TOKEN_EXPIRED,
                  message: "Token expired",
                })
              }
            />
          ),
        },
      ],
    });

    await user.click(
      await screen.findByRole("link", { name: /^đăng nhập$/i }),
    );

    expect(
      await screen.findByRole("heading", { name: /đăng nhập tài khoản/i }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/đăng xuất máy chủ chưa hoàn tất/i),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/sign-in");
    expect(router.state.location.search).toBe(
      "?returnTo=%2Foperations%2Fcompact-401-fail",
    );
    expect(mockApi.logout).toHaveBeenCalledTimes(1);
    expect(mockApi.refresh).not.toHaveBeenCalled();
  });
});

describe("Feature-level shared API error recovery (T-048-02)", () => {
  it("renders unified 403, 404 (cross-cluster), and 500 recovery in showtime operations LoadingOrError", async () => {
    const user = userEvent.setup();
    const showtimeId = "11111111-1111-4111-8111-111111111199";
    const requestAuthorized = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError({
          status: 403,
          code: ERROR_CODES.AUTH_FORBIDDEN,
          message: "Forbidden",
        }),
      );

    const first = renderWithRouter({
      initialEntries: [`/operations/showtimes/${showtimeId}`],
      initialAuthState: authedState(DEMO_USERS.staff),
      authApi: { requestAuthorized },
    });

    expect(
      await screen.findByText(/^không có quyền truy cập$/i),
    ).toBeInTheDocument();
    first.unmount();

    const retryReq = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError({
          status: 500,
          code: ERROR_CODES.INTERNAL_ERROR,
          message: "SELECT * FROM showtimes",
          requestId: "req-ops-500",
        }),
      )
      .mockRejectedValueOnce(
        new ApiError({
          status: 404,
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: "Out of cluster Q2",
        }),
      );

    renderWithRouter({
      initialEntries: [`/operations/showtimes/${showtimeId}`],
      initialAuthState: authedState(DEMO_USERS.staff),
      authApi: { requestAuthorized: retryReq },
    });

    expect(
      await screen.findByText(/^đã xảy ra lỗi hệ thống$/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/SELECT \*|req-ops-500/i)).toBeNull();

    await user.click(screen.getByRole("button", { name: /thử lại/i }));
    expect(
      await screen.findByText(/không tìm thấy suất chiếu/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Out of cluster Q2/i)).toBeNull();
  });

  it("renders sanitized COMMON-12 / COMMON-05 feedback on SeatSelectionRoute load errors", async () => {
    vi.stubGlobal(
      "WebSocket",
      class {
        constructor() {
          throw new Error("WS offline");
        }
      },
    );
    try {
      const showtimeId = "00000000-0000-4000-8000-000000000099";
      const requestAuthorized = vi.fn().mockRejectedValue(
        new ApiError({
          status: 404,
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: "Draft showtime hidden",
        }),
      );

      renderWithRouter({
        initialEntries: [`/showtimes/${showtimeId}/seats`],
        initialAuthState: authedState(DEMO_USERS.customer),
        authApi: { requestAuthorized },
      });

      expect(
        await screen.findByText(/không tìm thấy suất chiếu/i),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/không tồn tại hoặc nằm ngoài phạm vi/i),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Draft showtime hidden/i)).toBeNull();
      expect(screen.queryByRole("button", { name: /thử lại/i })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("renders shared 403 access denial instead of generic load error on MovieEditorPage", async () => {
    const movieId = "22222222-2222-4222-8222-222222222222";
    const requestAuthorized = vi.fn().mockImplementation(async (path) => {
      if (path.startsWith("/admin/genres")) {
        return { items: [], page: 1, pageSize: 50, totalItems: 0 };
      }
      throw new ApiError({
        status: 403,
        code: ERROR_CODES.AUTH_FORBIDDEN,
        message: "Admin permission required",
      });
    });

    renderWithRouter({
      initialEntries: [`/admin/movies/${movieId}/edit`],
      initialAuthState: authedState(DEMO_USERS.admin),
      authApi: { requestAuthorized },
    });

    expect(
      await screen.findByRole("heading", { name: /không có quyền truy cập/i }),
    ).toBeInTheDocument();
  });
});
