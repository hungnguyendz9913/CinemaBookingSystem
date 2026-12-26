import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { ApiError } from "../../src/features/auth/api.js";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { createAppRoutes } from "../../src/routes/router.jsx";

const GUEST_STATE = {
  status: /** @type {const} */ ("unauthenticated"),
  accessToken: null,
  expiresAt: null,
  user: null,
  lastReason: null,
  refreshBlocked: false,
};

const CUSTOMER_USER = {
  id: "aaaa1111-1111-4111-8111-111111111111",
  email: "customer@cinema.local",
  fullName: "Nguyễn Khách Hàng",
  role: ROLES.CUSTOMER,
  cinemaClusterId: null,
  hasLocalPassword: true,
};

/**
 * @param {{
 *   initialEntries: string[],
 *   initialAuthState?: any,
 *   authApi?: Record<string, any>,
 *   queryClient?: QueryClient,
 * }} options
 */
function renderRecoveryRoute({
  initialEntries,
  initialAuthState = GUEST_STATE,
  authApi = {},
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  }),
}) {
  const router = createMemoryRouter(createAppRoutes(), { initialEntries });
  const mockApi = {
    login: vi.fn(),
    register: vi.fn(),
    resendVerification: vi.fn(),
    verifyEmail: vi.fn(),
    forgotPassword: vi.fn(),
    resetPassword: vi.fn(),
    refresh: vi.fn().mockRejectedValue(
      new ApiError({
        status: 401,
        code: ERROR_CODES.AUTH_REFRESH_INVALID,
        message: "No session",
      }),
    ),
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

afterEach(() => {
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

describe("Password recovery UI (/sign-in link, /forgot-password, /reset-password — BR-110, AUTH-11)", () => {
  it("renders Quên mật khẩu? link on SCR-AUTH-01 (/sign-in) pointing to /forgot-password", async () => {
    renderRecoveryRoute({ initialEntries: ["/sign-in"] });

    expect(
      await screen.findByRole("heading", { name: /đăng nhập tài khoản/i }),
    ).toBeInTheDocument();
    const forgotLink = screen.getByRole("link", { name: /quên mật khẩu/i });
    expect(forgotLink).toHaveAttribute("href", "/forgot-password");
  });

  it("renders /forgot-password with generic AUTH-11 guidance, 60s countdown, 422 validation, and 429 Retry-After without disclosing account existence", async () => {
    const forgotPassword = vi
      .fn()
      .mockResolvedValueOnce({
        message:
          "Nếu địa chỉ email hợp lệ và đủ điều kiện, chúng tôi đã gửi hướng dẫn đặt lại mật khẩu.",
      })
      .mockRejectedValueOnce(
        new ApiError({
          status: 429,
          code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
          message: "Too many requests",
          retryAfterSeconds: 48,
        }),
      );

    renderRecoveryRoute({
      initialEntries: ["/forgot-password"],
      authApi: { forgotPassword },
    });

    expect(
      await screen.findByRole("heading", { name: /quên mật khẩu/i }),
    ).toBeInTheDocument();

    // Client-side validation (COMMON-06)
    fireEvent.input(screen.getByLabelText(/email/i), {
      target: { value: "invalid-email" },
    });
    await act(async () => {
      fireEvent.submit(
        screen.getByRole("button", { name: /gửi hướng dẫn|gửi liên kết/i }).closest("form"),
      );
    });
    expect(forgotPassword).not.toHaveBeenCalled();
    expect(await screen.findByText(/email không hợp lệ/i)).toBeInTheDocument();

    // Valid email -> AUTH-11 generic guidance + 60s disabled resend button
    vi.useFakeTimers();
    fireEvent.input(screen.getByLabelText(/email/i), {
      target: { value: "  Customer@Cinema.Local " },
    });
    await act(async () => {
      fireEvent.submit(
        screen.getByRole("button", { name: /gửi hướng dẫn|gửi liên kết/i }).closest("form"),
      );
    });

    expect(forgotPassword).toHaveBeenCalledWith({
      email: "customer@cinema.local",
    });
    expect(screen.getByRole("status")).toHaveTextContent(/kiểm tra hộp thư|kiểm tra email/i);
    expect(screen.getByRole("status")).toHaveTextContent(/30 phút/i);

    const resendBtn = screen.getByRole("button", { name: /gửi lại/i });
    expect(resendBtn).toBeDisabled();
    expect(resendBtn).toHaveTextContent(/60/);

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(resendBtn).not.toBeDisabled();

    // Resend hits 429 COMMON-11 -> warning with 48s retry guidance
    await act(async () => {
      fireEvent.click(resendBtn);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/48 giây/i);
  });

  it("redirects already-authenticated callers away from /forgot-password (GuestOnlyRoute)", async () => {
    const { router } = renderRecoveryRoute({
      initialEntries: ["/forgot-password"],
      initialAuthState: {
        status: "authenticated",
        accessToken: "jwt-in-ram",
        expiresAt: Date.now() + 900_000,
        user: CUSTOMER_USER,
        lastReason: null,
        refreshBlocked: false,
      },
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/");
    });
  });

  it("strips #token= from /reset-password into RAM with zero GET mutation, retains token on 422, wipes local session on 200 without auto-login", async () => {
    const user = userEvent.setup();
    const storageSpy = vi.spyOn(Storage.prototype, "setItem");
    window.history.replaceState(
      null,
      "",
      "/reset-password#token=reset_proof_abc123",
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    queryClient.setQueryData(["private", "profile"], { id: "cached" });

    const resetPassword = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError({
          status: 422,
          code: ERROR_CODES.VALIDATION_ERROR,
          message: "Validation failed",
          details: [
            {
              field: "newPassword",
              message: "Password must not match your email or full name",
            },
          ],
        }),
      )
      .mockResolvedValueOnce({
        message: "Đặt lại mật khẩu thành công. Vui lòng đăng nhập lại.",
      });

    // Mount while authenticated to verify /reset-password is outside GuestOnlyRoute AND wipes local session on 200
    renderRecoveryRoute({
      initialEntries: ["/reset-password#token=reset_proof_abc123"],
      initialAuthState: {
        status: "authenticated",
        accessToken: "stale-jwt-in-ram",
        expiresAt: Date.now() + 900_000,
        user: CUSTOMER_USER,
        lastReason: null,
        refreshBlocked: false,
      },
      authApi: { resetPassword },
      queryClient,
    });

    expect(
      await screen.findByRole("heading", { name: /đặt lại mật khẩu/i }),
    ).toBeInTheDocument();

    // Fragment stripped immediately, zero GET mutation, zero Web Storage writes
    expect(window.location.hash).toBe("");
    expect(resetPassword).not.toHaveBeenCalled();
    expect(storageSpy).not.toHaveBeenCalled();

    // 422 retains token in RAM for retry
    const newPwd = screen.getByLabelText(/^mật khẩu mới/i);
    const confirmPwd = screen.getByLabelText(/xác nhận mật khẩu/i);
    const submitBtn = screen.getByRole("button", { name: /đặt lại mật khẩu/i });

    await user.type(newPwd, "customer@cinema.local");
    await user.type(confirmPwd, "customer@cinema.local");
    await user.click(submitBtn);

    expect(
      await screen.findByText(/không được trùng với email hoặc họ tên/i),
    ).toBeInTheDocument();

    // Retry with compliant password -> 200 OK clears private cache & local session, shows /sign-in CTA (no auto-login)
    await user.clear(newPwd);
    await user.type(newPwd, "FreshResetPass!2026");
    await user.clear(confirmPwd);
    await user.type(confirmPwd, "FreshResetPass!2026");
    await user.click(submitBtn);

    expect(resetPassword).toHaveBeenCalledTimes(2);
    expect(resetPassword).toHaveBeenNthCalledWith(2, {
      token: "reset_proof_abc123",
      newPassword: "FreshResetPass!2026",
    });

    expect(await screen.findByRole("status")).toHaveTextContent(
      /đặt lại mật khẩu thành công/i,
    );
    expect(
      screen.getByRole("link", { name: /đến trang đăng nhập/i }),
    ).toHaveAttribute("href", "/sign-in");
    expect(queryClient.getQueryData(["private", "profile"])).toBeUndefined();
    expect(screen.queryByRole("button", { name: "Đăng xuất" })).toBeNull();
    storageSpy.mockRestore();
  });

  it("wipes RAM token and shows /forgot-password CTA on 400 AUTH_VERIFICATION_INVALID or missing fragment", async () => {
    const user = userEvent.setup();
    window.history.replaceState(
      null,
      "",
      "/reset-password#token=expired_token_123",
    );

    const resetPassword = vi.fn().mockRejectedValueOnce(
      new ApiError({
        status: 400,
        code: ERROR_CODES.AUTH_VERIFICATION_INVALID,
        message: "Password reset link is invalid or has expired.",
      }),
    );

    const firstRender = renderRecoveryRoute({
      initialEntries: ["/reset-password#token=expired_token_123"],
      authApi: { resetPassword },
    });

    const newPwd = await screen.findByLabelText(/^mật khẩu mới/i);
    const confirmPwd = screen.getByLabelText(/xác nhận mật khẩu/i);
    await user.type(newPwd, "ValidPassword!2026");
    await user.type(confirmPwd, "ValidPassword!2026");
    await user.click(
      screen.getByRole("button", { name: /đặt lại mật khẩu/i }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /không hợp lệ|hết hạn|sử dụng/i,
    );
    expect(
      screen.getByRole("link", { name: /yêu cầu liên kết mới/i }),
    ).toHaveAttribute("href", "/forgot-password");
    expect(screen.queryByLabelText(/^mật khẩu mới/i)).toBeNull();
    firstRender.unmount();

    // Missing fragment immediately shows invalid state with /forgot-password CTA
    window.history.replaceState(null, "", "/reset-password");
    renderRecoveryRoute({ initialEntries: ["/reset-password"] });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /không hợp lệ|thiếu mã/i,
    );
    expect(
      screen.getByRole("link", { name: /yêu cầu liên kết mới/i }),
    ).toHaveAttribute("href", "/forgot-password");
  });

  it("masks Mật khẩu mới and Xác nhận mật khẩu independently with separate visibility toggles", async () => {
    const user = userEvent.setup();
    window.history.replaceState(
      null,
      "",
      "/reset-password#token=mask_test_token_123",
    );

    renderRecoveryRoute({
      initialEntries: ["/reset-password#token=mask_test_token_123"],
    });

    const newPwd = await screen.findByLabelText(/^mật khẩu mới/i);
    const confirmPwd = screen.getByLabelText(/xác nhận mật khẩu/i);

    expect(newPwd).toHaveAttribute("type", "password");
    expect(confirmPwd).toHaveAttribute("type", "password");

    await user.click(
      screen.getByRole("button", { name: /hiện mật khẩu vừa nhập/i }),
    );
    expect(newPwd).toHaveAttribute("type", "text");
    expect(confirmPwd).toHaveAttribute("type", "password");

    await user.click(
      screen.getByRole("button", { name: /hiện mật khẩu xác nhận/i }),
    );
    expect(confirmPwd).toHaveAttribute("type", "text");

    await user.click(
      screen.getByRole("button", { name: /ẩn mật khẩu xác nhận/i }),
    );
    expect(confirmPwd).toHaveAttribute("type", "password");
    expect(newPwd).toHaveAttribute("type", "text");
  });
});
