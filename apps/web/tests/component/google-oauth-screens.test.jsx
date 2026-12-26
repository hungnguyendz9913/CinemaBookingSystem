import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { ApiError } from "../../src/features/auth/api.js";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import * as redirectHelpers from "../../src/features/auth/redirect.js";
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
  hasLocalPassword: true,
};

const GOOGLE_ONLY_USER = {
  id: "aaaa9999-9999-4999-8999-999999999999",
  email: "google.new@gmail.com",
  fullName: "Nguyễn Google",
  role: ROLES.CUSTOMER,
  cinemaClusterId: null,
  hasLocalPassword: false,
};

function authedState(user = CUSTOMER_USER) {
  return {
    status: /** @type {const} */ ("authenticated"),
    accessToken: "ram-access-token",
    expiresAt: Date.now() + 900_000,
    user,
    lastReason: null,
    refreshBlocked: false,
  };
}

/**
 * @param {{
 *   initialEntries: string[],
 *   initialAuthState?: any,
 *   authApi?: Record<string, any>,
 *   skipBootstrap?: boolean,
 *   strictMode?: boolean,
 * }} options
 */
function renderGoogleOAuthRoute({
  initialEntries,
  initialAuthState = GUEST_STATE,
  authApi = {},
  skipBootstrap = true,
  strictMode = false,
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
    requestAuthorized: vi.fn().mockResolvedValue({
      fullName: CUSTOMER_USER.fullName,
      email: CUSTOMER_USER.email,
      emailVerified: true,
      phone: null,
      canChangeEmail: true,
      pendingEmailChange: null,
      googleAccount: {
        linked: true,
        linkedAt: "2026-12-26T10:30:00.000Z",
        canLink: false,
      },
    }),
    getGoogleOAuthConfig: vi.fn().mockResolvedValue({ enabled: true }),
    startGoogleSignIn: vi.fn(),
    completeGoogleOAuth: vi.fn(),
    ...authApi,
  };

  const tree = (
    <QueryClientProvider client={queryClient}>
      <AuthSessionProvider
        initialState={initialAuthState}
        authApi={mockApi}
        skipBootstrap={skipBootstrap}
      >
        <RouterProvider router={router} />
      </AuthSessionProvider>
    </QueryClientProvider>
  );

  const view = render(strictMode ? <StrictMode>{tree}</StrictMode> : tree);
  return { ...view, router, mockApi, queryClient };
}

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("SCR-AUTH-01 & SCR-AUTH-02 — Google sign-in entry point (EXT-04)", () => {
  it("renders Tiếp tục với Google on /sign-in and /register ONLY when OAU-00 returns enabled: true, and hides it when disabled", async () => {
    const enabledView = renderGoogleOAuthRoute({
      initialEntries: ["/sign-in"],
      authApi: {
        getGoogleOAuthConfig: vi.fn().mockResolvedValue({ enabled: true }),
      },
    });
    expect(
      await screen.findByRole("button", { name: /tiếp tục với google/i }),
    ).toBeInTheDocument();
    enabledView.unmount();

    const registerEnabled = renderGoogleOAuthRoute({
      initialEntries: ["/register"],
      authApi: {
        getGoogleOAuthConfig: vi.fn().mockResolvedValue({ enabled: true }),
      },
    });
    expect(
      await screen.findByRole("button", { name: /tiếp tục với google/i }),
    ).toBeInTheDocument();
    registerEnabled.unmount();

    const disabledView = renderGoogleOAuthRoute({
      initialEntries: ["/sign-in"],
      authApi: {
        getGoogleOAuthConfig: vi.fn().mockResolvedValue({ enabled: false }),
      },
    });
    await screen.findByRole("heading", { name: /đăng nhập tài khoản/i });
    await waitFor(() => {
      expect(disabledView.mockApi.getGoogleOAuthConfig).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.queryByRole("button", { name: /tiếp tục với google/i }),
    ).toBeNull();
    disabledView.unmount();
  });

  it("validates authorizationUrl before redirecting, shows loading state, and maps 503/429 errors safely", async () => {
    const user = userEvent.setup();
    const redirectSpy = vi
      .spyOn(/** @type {any} */ (redirectHelpers), "navigateBrowserExternal")
      .mockImplementation(() => {});

    /** @type {(value: any) => void} */
    let resolveStart = () => {};
    const startGoogleSignIn = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError({
          status: 503,
          code: ERROR_CODES.AUTH_OAUTH_UNAVAILABLE,
          message: "Provider unavailable",
        }),
      )
      .mockRejectedValueOnce(
        new ApiError({
          status: 429,
          code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
          message: "Rate limited",
          retryAfterSeconds: 25,
        }),
      )
      .mockResolvedValueOnce({
        authorizationUrl: "javascript:alert(1)",
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStart = resolve;
          }),
      );

    renderGoogleOAuthRoute({
      initialEntries: ["/sign-in"],
      authApi: { startGoogleSignIn },
    });

    const googleBtn = await screen.findByRole("button", {
      name: /tiếp tục với google/i,
    });

    // 503 unavailable
    await user.click(googleBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /tạm thời không khả dụng/i,
    );
    expect(redirectSpy).not.toHaveBeenCalled();

    // 429 rate limit
    await user.click(googleBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(/25 giây/);
    expect(redirectSpy).not.toHaveBeenCalled();

    // Unsafe authorizationUrl rejected without redirecting
    await user.click(googleBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /không hợp lệ|không khả dụng/i,
    );
    expect(redirectSpy).not.toHaveBeenCalled();

    // Valid HTTPS authorizationUrl shows loading and navigates
    await user.click(googleBtn);
    expect(googleBtn).toBeDisabled();
    expect(googleBtn).toHaveAttribute("aria-busy", "true");
    resolveStart({
      authorizationUrl:
        "https://accounts.google.com/o/oauth2/v2/auth?client_id=test&state=opaque",
    });

    await waitFor(() => {
      expect(redirectSpy).toHaveBeenCalledWith(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id=test&state=opaque",
      );
    });
  });
});

describe("/auth/google/callback — OAuth callback lifecycle & recovery (EXT-AUTH-01/02)", () => {
  it("scrubs ?code and ?state from address bar BEFORE posting, submits ONCE under StrictMode, waits for !isChecking, and navigates to / with empty Web Storage", async () => {
    const storageSpy = vi.spyOn(Storage.prototype, "setItem");
    window.history.replaceState(
      null,
      "",
      "/auth/google/callback?code=secret_auth_code&state=opaque_state_123&iss=https%3A%2F%2Faccounts.google.com",
    );

    /** @type {(err: any) => void} */
    let rejectBootstrapRefresh = () => {};
    const refresh = vi.fn(
      () =>
        new Promise((_resolve, reject) => {
          rejectBootstrapRefresh = reject;
        }),
    );

    let searchAtPostTime = "UNSET";
    /** @type {(value: any) => void} */
    let resolveCallback = () => {};
    const completeGoogleOAuth = vi.fn(() => {
      searchAtPostTime = window.location.search;
      return new Promise((resolve) => {
        resolveCallback = resolve;
      });
    });

    const { router } = renderGoogleOAuthRoute({
      initialEntries: [
        "/auth/google/callback?code=secret_auth_code&state=opaque_state_123&iss=https%3A%2F%2Faccounts.google.com",
      ],
      initialAuthState: {
        status: "idle",
        accessToken: null,
        expiresAt: null,
        user: null,
        lastReason: null,
        refreshBlocked: false,
      },
      skipBootstrap: false,
      strictMode: true,
      authApi: { refresh, completeGoogleOAuth },
    });

    // Loading state visible and URL ALREADY scrubbed while bootstrap /refresh is still checking!
    expect(
      await screen.findByText(/đang xác thực với google/i),
    ).toBeInTheDocument();
    expect(window.location.search).toBe("");
    expect(window.location.pathname).toBe("/auth/google/callback");
    // Must wait until !isChecking before posting!
    expect(completeGoogleOAuth).not.toHaveBeenCalled();

    // Bootstrap refresh finishes (Guest has no cookie) -> single POST fires even under StrictMode!
    rejectBootstrapRefresh(
      new ApiError({
        status: 401,
        code: ERROR_CODES.AUTH_REFRESH_INVALID,
        message: "No refresh cookie",
      }),
    );

    await waitFor(() => {
      expect(completeGoogleOAuth).toHaveBeenCalledTimes(1);
    });
    expect(completeGoogleOAuth).toHaveBeenCalledWith({
      code: "secret_auth_code",
      state: "opaque_state_123",
      iss: "https://accounts.google.com",
    });
    expect(searchAtPostTime).toBe("");

    resolveCallback({
      purpose: "sign_in",
      session: {
        accessToken: "jwt-google-signin",
        expiresInSeconds: 900,
        user: GOOGLE_ONLY_USER,
      },
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/");
    });
    expect(storageSpy).not.toHaveBeenCalled();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("redirects signed-in Customer to /account/profile with success toast after link completion", async () => {
    window.history.replaceState(
      null,
      "",
      "/auth/google/callback?code=link_code&state=link_state",
    );
    const completeGoogleOAuth = vi.fn().mockResolvedValue({
      purpose: "link",
      linked: true,
      linkedAt: "2026-12-26T10:30:00.000Z",
    });

    const { router } = renderGoogleOAuthRoute({
      initialEntries: ["/auth/google/callback?code=link_code&state=link_state"],
      initialAuthState: authedState(CUSTOMER_USER),
      authApi: { completeGoogleOAuth },
    });

    await waitFor(() => {
      expect(completeGoogleOAuth).toHaveBeenCalledWith({
        code: "link_code",
        state: "link_state",
      });
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/account/profile");
    });
    expect(
      await screen.findByText(/đã liên kết tài khoản google/i),
    ).toBeInTheDocument();
  });

  it("renders cancellation, ineligible/collision, and link-conflict recovery views cleanly while preserving signed-in session", async () => {
    // 1. Guest cancellation
    window.history.replaceState(
      null,
      "",
      "/auth/google/callback?error=access_denied&state=cancel_state",
    );
    const cancelView = renderGoogleOAuthRoute({
      initialEntries: [
        "/auth/google/callback?error=access_denied&state=cancel_state",
      ],
      authApi: {
        completeGoogleOAuth: vi.fn().mockRejectedValue(
          new ApiError({
            status: 400,
            code: ERROR_CODES.AUTH_OAUTH_CANCELLED,
            message: "Cancelled",
          }),
        ),
      },
    });
    expect(
      await screen.findByText(/đã hủy xác thực google/i),
    ).toBeInTheDocument();
    expect(window.location.search).toBe("");
    expect(
      screen.getByRole("link", { name: /quay lại đăng nhập/i }),
    ).toHaveAttribute("href", "/sign-in");
    cancelView.unmount();

    // 2. Guest ineligible / email collision -> generic guidance with sign-in + register recovery
    window.history.replaceState(
      null,
      "",
      "/auth/google/callback?code=collision_code&state=collision_state",
    );
    const ineligibleView = renderGoogleOAuthRoute({
      initialEntries: [
        "/auth/google/callback?code=collision_code&state=collision_state",
      ],
      authApi: {
        completeGoogleOAuth: vi.fn().mockRejectedValue(
          new ApiError({
            status: 403,
            code: ERROR_CODES.AUTH_OAUTH_INELIGIBLE,
            message: "Ineligible",
          }),
        ),
      },
    });
    const ineligibleAlert = await screen.findByRole("alert");
    expect(ineligibleAlert).toHaveTextContent(/không thể đăng nhập bằng google/i);
    expect(ineligibleAlert).toHaveTextContent(/đăng nhập|đăng ký/i);
    expect(
      screen.getByRole("link", { name: /quay lại đăng nhập/i }),
    ).toHaveAttribute("href", "/sign-in");
    expect(
      screen.getByRole("link", { name: /đăng ký/i }),
    ).toHaveAttribute("href", "/register");
    ineligibleView.unmount();

    // 3. Signed-in Customer link conflict -> preserves authenticated session & offers Quay lại hồ sơ
    window.history.replaceState(
      null,
      "",
      "/auth/google/callback?code=mismatch_code&state=mismatch_state",
    );
    renderGoogleOAuthRoute({
      initialEntries: [
        "/auth/google/callback?code=mismatch_code&state=mismatch_state",
      ],
      initialAuthState: authedState(CUSTOMER_USER),
      authApi: {
        completeGoogleOAuth: vi.fn().mockRejectedValue(
          new ApiError({
            status: 409,
            code: ERROR_CODES.AUTH_OAUTH_LINK_CONFLICT,
            message: "Link conflict",
          }),
        ),
      },
    });
    const conflictAlert = await screen.findByRole("alert");
    expect(conflictAlert).toHaveTextContent(/không thể liên kết tài khoản google/i);
    expect(conflictAlert).toHaveTextContent(/giữ nguyên/i);
    expect(
      screen.getByRole("link", { name: /quay lại hồ sơ/i }),
    ).toHaveAttribute("href", "/account/profile");
    // Signed-in Customer header still shows Đăng xuất (session intact!)
    expect(
      screen.getByRole("button", { name: /đăng xuất/i }),
    ).toBeInTheDocument();
  });
});
