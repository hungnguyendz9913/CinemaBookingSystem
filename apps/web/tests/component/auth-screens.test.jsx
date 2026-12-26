import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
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
  status: "unauthenticated",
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
};

const ADMIN_USER = {
  id: "aaaa4444-4444-4444-8444-444444444444",
  email: "admin@cinema.local",
  fullName: "Phạm Quản Trị",
  role: ROLES.ADMIN,
  cinemaClusterId: null,
};

/**
 * Mount full router for Auth screen testing with mocked API endpoints.
 * @param {{
 *   initialEntries: string[],
 *   initialAuthState?: any,
 *   authApi?: Record<string, any>,
 * }} options
 */
function renderAuthRoute({
  initialEntries,
  initialAuthState = GUEST_STATE,
  authApi = {},
}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(createAppRoutes(), { initialEntries });
  const mockApi = {
    login: vi.fn(),
    register: vi.fn(),
    resendVerification: vi.fn(),
    verifyEmail: vi.fn(),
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
        skipBootstrap={true}
      >
        <RouterProvider router={router} />
      </AuthSessionProvider>
    </QueryClientProvider>,
  );

  return { ...view, router, mockApi };
}

afterEach(() => {
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

describe("SCR-AUTH-01 (/sign-in)", () => {
  it("renders role-free Vietnamese login form and enforces open-redirect safety on submit", async () => {
    const user = userEvent.setup();
    const loginMock = vi.fn().mockResolvedValue({
      accessToken: "jwt-customer",
      expiresInSeconds: 900,
      user: CUSTOMER_USER,
    });

    const { router } = renderAuthRoute({
      initialEntries: ["/sign-in?returnTo=https%3A%2F%2Fevil.example%2Fphish"],
      authApi: { login: loginMock },
    });

    expect(
      await screen.findByRole("heading", { name: /đăng nhập tài khoản/i }),
    ).toBeInTheDocument();
    // No role selection control anywhere on SCR-AUTH-01
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByLabelText(/vai trò|role/i)).toBeNull();

    await user.type(screen.getByLabelText(/email/i), "Customer@Cinema.Local");
    await user.type(screen.getByLabelText(/^mật khẩu/i), "DemoPassword123!");
    await user.click(screen.getByRole("button", { name: /^đăng nhập$/i }));

    await waitFor(() => {
      expect(loginMock).toHaveBeenCalledWith({
        email: "customer@cinema.local",
        password: "DemoPassword123!",
      });
      // External returnTo is ignored -> lands on Customer default home "/"
      expect(router.state.location.pathname).toBe("/");
    });
  });

  it("redirects already-authenticated callers away from /sign-in to their role home", async () => {
    const { router } = renderAuthRoute({
      initialEntries: ["/sign-in"],
      initialAuthState: {
        status: "authenticated",
        accessToken: "jwt-admin",
        expiresAt: Date.now() + 900_000,
        user: ADMIN_USER,
        lastReason: null,
        refreshBlocked: false,
      },
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/admin/cinemas");
    });
  });

  it("displays AUTH-06 safe error on 401 and COMMON-11 with Retry-After on 429 while retaining email", async () => {
    const user = userEvent.setup();
    const loginMock = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError({
          status: 401,
          code: ERROR_CODES.AUTH_INVALID_CREDENTIALS,
          message: "Invalid credentials",
        }),
      )
      .mockRejectedValueOnce(
        new ApiError({
          status: 429,
          code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
          message: "Too many requests",
          retryAfterSeconds: 45,
        }),
      );

    renderAuthRoute({
      initialEntries: ["/sign-in"],
      authApi: { login: loginMock },
    });

    const emailInput = await screen.findByLabelText(/email/i);
    const passwordInput = screen.getByLabelText(/^mật khẩu/i);
    const submitBtn = screen.getByRole("button", { name: /^đăng nhập$/i });

    await user.type(emailInput, "customer@cinema.local");
    await user.type(passwordInput, "WrongPass123!");
    await user.click(submitBtn);

    const authAlert = await screen.findByRole("alert");
    expect(authAlert).toHaveTextContent(/chưa được xác thực|không đúng/i);
    expect(emailInput).toHaveValue("customer@cinema.local");

    await user.click(submitBtn);
    const rateAlert = await screen.findByRole("alert");
    expect(rateAlert).toHaveTextContent(/45/);
    expect(rateAlert).toHaveTextContent(/quá nhiều lần/i);
  });

  it("toggles password visibility via a single custom button and suppresses browser-native reveal icons in CSS", async () => {
    const user = userEvent.setup();
    renderAuthRoute({
      initialEntries: ["/sign-in"],
    });

    const passwordInput = await screen.findByLabelText(/^mật khẩu/i);
    expect(passwordInput).toHaveAttribute("type", "password");

    const toggleButtons = screen.getAllByRole("button", {
      name: /hiện mật khẩu|ẩn mật khẩu/i,
    });
    expect(toggleButtons).toHaveLength(1);

    await user.click(toggleButtons[0]);
    expect(passwordInput).toHaveAttribute("type", "text");
    expect(
      screen.getByRole("button", { name: /ẩn mật khẩu/i }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /ẩn mật khẩu/i }));
    expect(passwordInput).toHaveAttribute("type", "password");

    const globalsCss = readFileSync(
      path.resolve(process.cwd(), "src/styles/globals.css"),
      "utf8",
    );
    expect(globalsCss).toMatch(/input\[type="password"\]::-ms-reveal/);
    expect(globalsCss).toMatch(/input\[type="password"\]::-ms-clear/);
    expect(globalsCss).toMatch(
      /::-ms-reveal[\s\S]*?display:\s*none;/,
    );
  });
});

describe("SCR-AUTH-02 (/register — DEC-03 & BR-98)", () => {
  it("omits password input completely (DEC-03), submits name + email only, shows AUTH-02 and 60s resend cooldown", async () => {
    const registerMock = vi.fn().mockResolvedValue({
      message: "If the email is eligible, a verification link has been sent.",
    });
    const resendMock = vi.fn().mockResolvedValue({
      message: "If the email is eligible, a verification link has been sent.",
    });

    const { container } = renderAuthRoute({
      initialEntries: ["/register"],
      authApi: { register: registerMock, resendVerification: resendMock },
    });

    expect(
      await screen.findByRole("heading", { name: /đăng ký tài khoản customer/i }),
    ).toBeInTheDocument();

    // STRICT DEC-03: zero password fields on /register
    expect(container.querySelector('input[type="password"]')).toBeNull();
    expect(screen.queryByLabelText(/mật khẩu/i)).toBeNull();

    vi.useFakeTimers();

    fireEvent.input(screen.getByLabelText(/họ tên/i), {
      target: { value: "Nguyễn Văn A" },
    });
    fireEvent.input(screen.getByLabelText(/email/i), {
      target: { value: "NewUser@Example.COM" },
    });

    await act(async () => {
      fireEvent.submit(
        screen.getByRole("button", { name: /^đăng ký$/i }).closest("form"),
      );
    });

    expect(registerMock).toHaveBeenCalledWith({
      fullName: "Nguyễn Văn A",
      email: "newuser@example.com",
    });

    // AUTH-02 generic check-email guidance & 60s disabled resend cooldown
    expect(screen.getByRole("status")).toHaveTextContent(/kiểm tra email/i);
    expect(screen.getByRole("status")).toHaveTextContent(/24 giờ/i);

    const resendBtn = screen.getByRole("button", {
      name: /gửi lại email xác thực/i,
    });
    expect(resendBtn).toBeDisabled();
    expect(resendBtn).toHaveTextContent(/60/);

    // Advance 60 seconds -> cooldown ends -> resend enabled
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(resendBtn).not.toBeDisabled();

    await act(async () => {
      fireEvent.click(resendBtn);
    });
    expect(resendMock).toHaveBeenCalledWith({ email: "newuser@example.com" });
    expect(resendBtn).toBeDisabled();
  });

  it("shows COMMON-06 / AUTH-01 field validation and COMMON-11 on 429 while retaining safe input", async () => {
    const user = userEvent.setup();
    const registerMock = vi.fn().mockRejectedValue(
      new ApiError({
        status: 429,
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
        message: "Too many requests",
        retryAfterSeconds: 58,
      }),
    );

    renderAuthRoute({
      initialEntries: ["/register"],
      authApi: { register: registerMock },
    });

    const nameInput = await screen.findByLabelText(/họ tên/i);
    const emailInput = screen.getByLabelText(/email/i);
    const submitBtn = screen.getByRole("button", { name: /^đăng ký$/i });

    // Client-side validation (AUTH-01 / COMMON-06)
    await user.type(nameInput, "A");
    await user.type(emailInput, "not-an-email");
    await user.click(submitBtn);

    expect(registerMock).not.toHaveBeenCalled();
    expect(await screen.findByText(/tối thiểu 2 ký tự/i)).toBeInTheDocument();
    expect(screen.getByText(/email không hợp lệ/i)).toBeInTheDocument();

    // Valid input -> server 429 COMMON-11
    await user.clear(nameInput);
    await user.type(nameInput, "Nguyễn Văn B");
    await user.clear(emailInput);
    await user.type(emailInput, "valid@example.com");
    await user.click(submitBtn);

    const rateAlert = await screen.findByRole("alert");
    expect(rateAlert).toHaveTextContent(/58/);
    expect(nameInput).toHaveValue("Nguyễn Văn B");
    expect(emailInput).toHaveValue("valid@example.com");
  });
});

describe("SCR-AUTH-03 (/verify-email — BR-98 & DEC-03)", () => {
  it("strips #token= from URL/history into RAM on mount with zero GET mutations, activates account without auto-login (AUTH-03 -> AUTH-04)", async () => {
    const user = userEvent.setup();
    const storageSpy = vi.spyOn(Storage.prototype, "setItem");
    window.history.replaceState(
      null,
      "",
      "/verify-email#token=proof_secret_token_123",
    );

    /** @type {(value: any) => void} */
    let resolveVerify = () => {};
    const verifyMock = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveVerify = resolve;
        }),
    );

    renderAuthRoute({
      initialEntries: ["/verify-email#token=proof_secret_token_123"],
      authApi: { verifyEmail: verifyMock },
    });

    expect(
      await screen.findByRole("heading", { name: /xác thực email/i }),
    ).toBeInTheDocument();

    // Opening page alone MUST clear hash and make ZERO mutation calls & ZERO storage writes
    expect(window.location.hash).toBe("");
    expect(verifyMock).not.toHaveBeenCalled();
    expect(storageSpy).not.toHaveBeenCalled();

    const newPwd = screen.getByLabelText(/^mật khẩu mới/i);
    const confirmPwd = screen.getByLabelText(/xác nhận mật khẩu/i);
    const submitBtn = screen.getByRole("button", {
      name: /kích hoạt tài khoản/i,
    });

    // Preserves untrimmed spaces within 8-72 UTF-8 bytes
    await user.type(newPwd, "  ValidPass!2026  ");
    await user.type(confirmPwd, "  ValidPass!2026  ");
    await user.click(submitBtn);

    // AUTH-03 busy state while request in flight
    expect(submitBtn).toBeDisabled();
    expect(submitBtn).toHaveAttribute("aria-busy", "true");
    expect(verifyMock).toHaveBeenCalledWith({
      token: "proof_secret_token_123",
      password: "  ValidPass!2026  ",
    });

    resolveVerify({ message: "Email verified successfully." });

    // AUTH-04 verified guidance with navigation to /sign-in and NO auto-login (Guest header still shows Đăng nhập)
    expect(await screen.findByRole("status")).toHaveTextContent(
      /xác thực thành công/i,
    );
    expect(
      screen.getByRole("link", { name: /đến trang đăng nhập/i }),
    ).toHaveAttribute("href", "/sign-in");
    expect(screen.queryByRole("button", { name: "Đăng xuất" })).toBeNull();
    storageSpy.mockRestore();
  });

  it("preserves RAM token when server rejects password with 422 so retry succeeds, and renders AUTH-05 on 400 or missing fragment", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/verify-email#token=retryable_token");

    const verifyMock = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError({
          status: 422,
          code: ERROR_CODES.VALIDATION_ERROR,
          message: "Validation error",
          details: [
            {
              field: "password",
              message: "Password must not match email or full name",
            },
          ],
        }),
      )
      .mockRejectedValueOnce(
        new ApiError({
          status: 400,
          code: ERROR_CODES.AUTH_VERIFICATION_INVALID,
          message: "Invalid or expired verification link",
        }),
      );

    renderAuthRoute({
      initialEntries: ["/verify-email#token=retryable_token"],
      authApi: { verifyEmail: verifyMock },
    });

    const newPwd = await screen.findByLabelText(/^mật khẩu mới/i);
    const confirmPwd = screen.getByLabelText(/xác nhận mật khẩu/i);
    const submitBtn = screen.getByRole("button", {
      name: /kích hoạt tài khoản/i,
    });

    await user.type(newPwd, "user@example.com");
    await user.type(confirmPwd, "user@example.com");
    await user.click(submitBtn);

    // 422 keeps form open & token intact in RAM for retry
    expect(
      await screen.findByText(/không được trùng với email hoặc họ tên/i),
    ).toBeInTheDocument();

    await user.clear(newPwd);
    await user.type(newPwd, "StrongerPass!99");
    await user.clear(confirmPwd);
    await user.type(confirmPwd, "StrongerPass!99");
    await user.click(submitBtn);

    // 400 AUTH_VERIFICATION_INVALID -> AUTH-05 recovery view
    expect(verifyMock).toHaveBeenCalledTimes(2);
    expect(verifyMock).toHaveBeenNthCalledWith(2, {
      token: "retryable_token",
      password: "StrongerPass!99",
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /không hợp lệ|đã hết hạn/i,
    );
    expect(
      screen.getByRole("link", { name: /gửi lại liên kết/i }),
    ).toHaveAttribute("href", "/register");
  });

  it("masks Mật khẩu mới and Xác nhận mật khẩu independently with separate visibility toggles", async () => {
    const user = userEvent.setup();
    window.history.replaceState(
      null,
      "",
      "/verify-email#token=mask_verify_token_123",
    );

    renderAuthRoute({
      initialEntries: ["/verify-email#token=mask_verify_token_123"],
    });

    const newPwd = await screen.findByLabelText(/^mật khẩu mới/i);
    const confirmPwd = screen.getByLabelText(/xác nhận mật khẩu/i);

    expect(newPwd).toHaveAttribute("type", "password");
    expect(confirmPwd).toHaveAttribute("type", "password");

    await user.click(
      screen.getByRole("button", { name: /^hiện mật khẩu$/i }),
    );
    expect(newPwd).toHaveAttribute("type", "text");
    expect(confirmPwd).toHaveAttribute("type", "password");

    await user.click(
      screen.getByRole("button", { name: /hiện mật khẩu xác nhận/i }),
    );
    expect(confirmPwd).toHaveAttribute("type", "text");
    expect(
      screen.getByRole("button", { name: /ẩn mật khẩu xác nhận/i }),
    ).toBeInTheDocument();
  });

  it("immediately renders AUTH-05 when /verify-email is opened without a fragment token", async () => {
    renderAuthRoute({
      initialEntries: ["/verify-email"],
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /không hợp lệ|thiếu mã xác thực/i,
    );
    expect(screen.queryByLabelText(/^mật khẩu mới/i)).toBeNull();
  });
});
