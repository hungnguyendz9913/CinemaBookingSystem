import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { createAppRoutes } from "../../src/routes/router.jsx";

function authedState(user) {
  return {
    status: "authenticated",
    accessToken: "access-token-in-ram",
    expiresAt: Date.now() + 900_000,
    user,
    refreshBlocked: false,
    lastReason: null,
  };
}

function renderApp({
  initialEntries = ["/account/profile"],
  initialAuthState,
  authApi = {},
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  }),
}) {
  const routes = createAppRoutes();
  const router = createMemoryRouter(routes, { initialEntries });
  const mockApi = {
    login: vi.fn(),
    register: vi.fn(),
    resendVerification: vi.fn(),
    verifyEmail: vi.fn(),
    refresh: vi.fn().mockRejectedValue({
      status: 401,
      code: ERROR_CODES.AUTH_REFRESH_INVALID,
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
        skipBootstrap
      >
        <RouterProvider router={router} />
      </AuthSessionProvider>
    </QueryClientProvider>,
  );

  return { ...view, router, mockApi, queryClient };
}

describe("Authenticated password change UI (SCR-ACC-01 & signed-in shells, BR-109, AUTH-12)", () => {
  const localCustomer = {
    id: "aaaa1111-1111-4111-8111-111111111111",
    email: "customer@cinema.local",
    fullName: "Nguyễn Khách Hàng",
    role: ROLES.CUSTOMER,
    cinemaClusterId: null,
    hasLocalPassword: true,
  };

  const googleOnlyCustomer = {
    ...localCustomer,
    email: "google@cinema.local",
    hasLocalPassword: false,
  };

  const staffUser = {
    id: "aaaa2222-2222-4222-8222-222222222222",
    email: "staff.q1@cinema.local",
    fullName: "Trần Nhân Viên Q1",
    role: ROLES.STAFF,
    cinemaClusterId: "11111111-1111-4111-8111-111111111111",
    hasLocalPassword: true,
  };

  const localProfileDto = {
    fullName: localCustomer.fullName,
    email: localCustomer.email,
    emailVerified: true,
    phone: null,
    canChangeEmail: true,
    pendingEmailChange: null,
  };

  it("renders SCR-ACC-01 with Hồ sơ cá nhân heading and password-change form, clears private cache on success, and redirects to /sign-in with AUTH-12 banner", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    queryClient.setQueryData(["private", "bookings"], [{ id: "bk-1" }]);

    const requestAuthorized = vi.fn().mockImplementation(async (path) => {
      if (path === "/account/profile") {
        return localProfileDto;
      }
      return {
        message: "Đổi mật khẩu thành công. Vui lòng đăng nhập lại.",
      };
    });

    const { router } = renderApp({
      initialEntries: ["/account/profile"],
      initialAuthState: authedState(localCustomer),
      authApi: { requestAuthorized },
      queryClient,
    });

    expect(
      await screen.findByRole("heading", { name: /hồ sơ cá nhân/i }),
    ).toBeInTheDocument();
    expect(
      await screen.findByDisplayValue("customer@cinema.local"),
    ).toBeInTheDocument();

    await user.type(
      screen.getByLabelText(/mật khẩu hiện tại/i),
      "DemoPassword123!",
    );
    await user.type(
      screen.getByLabelText(/^mật khẩu mới/i),
      "UpdatedPass#2026!",
    );
    await user.type(
      screen.getByLabelText(/xác nhận mật khẩu mới/i),
      "UpdatedPass#2026!",
    );

    await user.click(
      screen.getByRole("button", { name: /cập nhật mật khẩu|đổi mật khẩu/i }),
    );

    await waitFor(() => {
      expect(requestAuthorized).toHaveBeenCalledWith(
        "/auth/change-password",
        expect.objectContaining({
          method: "POST",
          body: {
            currentPassword: "DemoPassword123!",
            newPassword: "UpdatedPass#2026!",
          },
        }),
        "access-token-in-ram",
      );
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/sign-in");
      expect(router.state.location.search).toBe("");
    });
    expect(queryClient.getQueryData(["private", "bookings"])).toBeUndefined();
    expect(
      await screen.findByText(/đổi mật khẩu thành công/i),
    ).toBeInTheDocument();
  });

  it("hides password change form for Google-only Customers (hasLocalPassword === false) on SCR-ACC-01 and PublicShell", async () => {
    const requestAuthorized = vi.fn().mockResolvedValue({
      fullName: googleOnlyCustomer.fullName,
      email: googleOnlyCustomer.email,
      emailVerified: true,
      phone: null,
      canChangeEmail: false,
      pendingEmailChange: null,
    });

    renderApp({
      initialEntries: ["/account/profile"],
      initialAuthState: authedState(googleOnlyCustomer),
      authApi: { requestAuthorized },
    });

    expect(
      await screen.findByRole("heading", { name: /hồ sơ cá nhân/i }),
    ).toBeInTheDocument();
    expect(
      await screen.findByDisplayValue("google@cinema.local"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/mật khẩu hiện tại/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /đổi mật khẩu/i })).toBeNull();
    expect(
      screen.getByText(/không có mật khẩu cục bộ/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/đăng nhập bằng Google và không hỗ trợ đổi mật khẩu/i),
    ).toBeInTheDocument();
  });

  it("offers lazy ChangePasswordDialog from PublicShell for authenticated local holders", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn().mockResolvedValue({
      items: [],
      page: 1,
      pageSize: 10,
      totalItems: 0,
    });
    renderApp({
      initialEntries: ["/account/bookings"],
      initialAuthState: authedState(localCustomer),
      authApi: { requestAuthorized },
    });

    const changeBtn = await screen.findByRole("button", {
      name: /đổi mật khẩu/i,
    });
    await user.click(changeBtn);

    const dialog = await screen.findByRole("dialog", { name: /đổi mật khẩu/i });
    expect(
      within(dialog).getByLabelText(/mật khẩu hiện tại/i),
    ).toBeInTheDocument();
  });

  it("offers lazy ChangePasswordDialog from OpsAdminShell SidebarAccountFooter without modifying <nav> links", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn().mockImplementation(async (path) => {
      if (path === "/auth/change-password") {
        return { message: "Đổi mật khẩu thành công. Vui lòng đăng nhập lại." };
      }
      return {
        items: [],
        pagination: { page: 1, pageSize: 10, total: 0, totalPages: 1 },
      };
    });

    const { router } = renderApp({
      initialEntries: ["/operations/showtimes"],
      initialAuthState: authedState(staffUser),
      authApi: { requestAuthorized },
    });

    const nav = await screen.findByRole("navigation", {
      name: /điều hướng vận hành/i,
    });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((el) => el.textContent?.trim()),
    ).toEqual(["Suất chiếu"]);

    const changeBtn = screen.getByRole("button", { name: /đổi mật khẩu/i });
    await user.click(changeBtn);

    const dialog = await screen.findByRole("dialog", { name: /đổi mật khẩu/i });
    await user.type(
      within(dialog).getByLabelText(/mật khẩu hiện tại/i),
      "DemoPassword123!",
    );
    await user.type(
      within(dialog).getByLabelText(/^mật khẩu mới/i),
      "StaffNewPass2026!",
    );
    await user.type(
      within(dialog).getByLabelText(/xác nhận mật khẩu mới/i),
      "StaffNewPass2026!",
    );
    await user.click(
      within(dialog).getByRole("button", {
        name: /cập nhật mật khẩu|xác nhận đổi mật khẩu/i,
      }),
    );

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/sign-in");
      expect(router.state.location.search).toBe("");
    });
    expect(
      await screen.findByText(/đổi mật khẩu thành công/i),
    ).toBeInTheDocument();
  });

  it("shows COMMON-06 validation, 401 wrong current password, and 429 COMMON-11 retry guidance without signing the user out", async () => {
    const user = userEvent.setup();
    let changeAttempts = 0;
    const requestAuthorized = vi.fn().mockImplementation(async (path) => {
      if (path === "/account/profile") {
        return localProfileDto;
      }
      changeAttempts += 1;
      if (changeAttempts === 1) {
        throw {
          status: 401,
          code: ERROR_CODES.AUTH_INVALID_CREDENTIALS,
          message: "Current password is incorrect.",
        };
      }
      throw {
        status: 429,
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
        message: "Too many requests",
        retryAfterSeconds: 60,
      };
    });

    const { router } = renderApp({
      initialEntries: ["/account/profile"],
      initialAuthState: authedState(localCustomer),
      authApi: { requestAuthorized },
    });

    await screen.findByRole("heading", { name: /hồ sơ cá nhân/i });
    await screen.findByDisplayValue("customer@cinema.local");

    // Client-side validation: mismatched confirmation
    await user.type(
      screen.getByLabelText(/mật khẩu hiện tại/i),
      "DemoPassword123!",
    );
    await user.type(
      screen.getByLabelText(/^mật khẩu mới/i),
      "NewValidPass1!",
    );
    await user.type(
      screen.getByLabelText(/xác nhận mật khẩu mới/i),
      "DifferentPass1!",
    );
    await user.click(
      screen.getByRole("button", { name: /cập nhật mật khẩu|đổi mật khẩu/i }),
    );
    expect(await screen.findByText(/không khớp/i)).toBeInTheDocument();
    expect(changeAttempts).toBe(0);

    // Fix confirmation -> server 401 wrong current password (does NOT sign out)
    const confirmInput = screen.getByLabelText(/xác nhận mật khẩu mới/i);
    await user.clear(confirmInput);
    await user.type(confirmInput, "NewValidPass1!");
    await user.click(
      screen.getByRole("button", { name: /cập nhật mật khẩu|đổi mật khẩu/i }),
    );

    expect(
      await screen.findByText(/mật khẩu hiện tại không đúng/i),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/account/profile");

    // Next attempt -> server 429 COMMON-11
    await user.click(
      screen.getByRole("button", { name: /cập nhật mật khẩu|đổi mật khẩu/i }),
    );
    expect(await screen.findByText(/60 giây/i)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/account/profile");
  });
});
