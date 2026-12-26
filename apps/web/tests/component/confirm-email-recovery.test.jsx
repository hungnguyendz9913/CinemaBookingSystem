import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import {
  AuthSessionProvider,
  useAuthSession,
} from "../../src/features/auth/auth-context.jsx";
import {
  clearPendingEmailChangeProof,
  getPendingEmailChangeProof,
} from "../../src/features/account/proof-store.js";
import { createAppRoutes } from "../../src/routes/router.jsx";

const CUSTOMER_USER = {
  id: "aaaa1111-1111-4111-8111-111111111111",
  email: "customer@cinema.local",
  fullName: "Nguyễn Khách Hàng",
  role: ROLES.CUSTOMER,
  cinemaClusterId: null,
};

const OTHER_CUSTOMER = {
  id: "bbbb2222-2222-4222-8222-222222222222",
  email: "other@cinema.local",
  fullName: "Trần Khách Khác",
  role: ROLES.CUSTOMER,
  cinemaClusterId: null,
};

const BASE_PROFILE = {
  fullName: CUSTOMER_USER.fullName,
  email: CUSTOMER_USER.email,
  emailVerified: true,
  phone: null,
  canChangeEmail: true,
  pendingEmailChange: null,
};

/** @param {any} [user] */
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
 *   observer?: import("react").ReactNode,
 *   initialEntries?: string[],
 *   initialAuthState?: any,
 *   authApi?: Record<string, any>,
 *   skipBootstrap?: boolean,
 * }} [options]
 */
function renderConfirmApp({
  observer = null,
  initialEntries = ["/account/confirm-email#proof=second_mailbox_proof"],
  initialAuthState = authedState(CUSTOMER_USER),
  authApi = {},
  skipBootstrap = true,
} = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(createAppRoutes(), { initialEntries });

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
        skipBootstrap={skipBootstrap}
      >
        {observer}
        <RouterProvider router={router} />
      </AuthSessionProvider>
    </QueryClientProvider>,
  );

  return { ...view, router, mockApi, queryClient };
}

describe("FIX-ACCOUNT-01 — Email confirmation proof recovery (#86)", () => {
  afterEach(() => {
    clearPendingEmailChangeProof();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it.each([
    {
      alreadyConfirmed: "current",
      pendingConfirmed: { current: true, proposed: false },
      confirmedBadge: /Hộp thư hiện tại: Đã xác nhận/i,
      waitingBadge: /Hộp thư mới: Chờ xác nhận/i,
      proofValue: "proposed_unused_proof_123",
    },
    {
      alreadyConfirmed: "proposed",
      pendingConfirmed: { current: false, proposed: true },
      confirmedBadge: /Hộp thư mới: Đã xác nhận/i,
      waitingBadge: /Hộp thư hiện tại: Chờ xác nhận/i,
      proofValue: "current_unused_proof_456",
    },
  ])(
    "F1: preserves unused second-mailbox proof when $alreadyConfirmed is already confirmed, allows retry without reopening email, and revokes session on completion",
    async ({ pendingConfirmed, confirmedBadge, waitingBadge, proofValue }) => {
      const user = userEvent.setup();
      const session = vi.fn();
      function Observer() {
        session(useAuthSession());
        return null;
      }

      const expiresAt = new Date(Date.now() + 20 * 60_000).toISOString();
      let confirmAttempts = 0;
      const requestAuthorized = vi.fn(async (path, options) => {
        if (path === "/account/email-changes/confirm") {
          confirmAttempts += 1;
          if (confirmAttempts === 1) {
            throw { status: 0, code: "NETWORK_ERROR" };
          }
          expect(options?.body).toEqual({ proof: proofValue });
          return {
            status: "completed",
            expiresAt,
            confirmed: { current: true, proposed: true },
          };
        }
        if (path === "/account/profile") {
          return {
            ...BASE_PROFILE,
            pendingEmailChange: {
              status: "pending",
              expiresAt,
              confirmed: pendingConfirmed,
            },
          };
        }
        throw new Error(`Unexpected path: ${path}`);
      });

      const { queryClient } = renderConfirmApp({
        observer: <Observer />,
        initialEntries: [`/account/confirm-email#proof=${proofValue}`],
        authApi: { requestAuthorized },
      });

      const confirmBtn = await screen.findByRole("button", {
        name: /xác nhận đổi email/i,
      });
      expect(window.location.hash).toBe("");
      expect(getPendingEmailChangeProof()).toBe(proofValue);
      expect(window.localStorage.length).toBe(0);
      expect(window.sessionStorage.length).toBe(0);

      // 1. Submit second-mailbox proof -> simulated network failure before reaching Core
      await user.click(confirmBtn);
      const checkBtn = await screen.findByRole("button", {
        name: /kiểm tra trạng thái mới nhất/i,
      });
      expect(
        screen.queryByRole("button", { name: /xác nhận đổi email/i }),
      ).toBeNull();
      expect(getPendingEmailChangeProof()).toBe(proofValue);

      // 2. Reconcile via ACC-01 -> returns 1-of-2 confirmed (cannot establish proof consumption)
      await user.click(checkBtn);

      expect(await screen.findByText(confirmedBadge)).toBeInTheDocument();
      expect(screen.getByText(waitingBadge)).toBeInTheDocument();
      expect(screen.queryByText(/đổi email thành công/i)).toBeNull();

      // Proof MUST be preserved in RAM and confirmation button MUST remain available!
      expect(getPendingEmailChangeProof()).toBe(proofValue);
      expect(window.localStorage.length).toBe(0);
      expect(window.sessionStorage.length).toBe(0);
      expect(confirmAttempts).toBe(1);

      const retryConfirmBtn = screen.getByRole("button", {
        name: /xác nhận đổi email/i,
      });
      expect(retryConfirmBtn).toBeEnabled();

      // 3. Explicit retry completes the email change and clears private session/cache
      await user.click(retryConfirmBtn);
      expect(
        await screen.findByRole("heading", { name: /đổi email thành công/i }),
      ).toBeInTheDocument();
      expect(confirmAttempts).toBe(2);
      expect(getPendingEmailChangeProof()).toBeNull();
      expect(session.mock.lastCall?.[0].isAuthenticated).toBe(false);
      expect(
        queryClient.getQueryData(["account", "profile", CUSTOMER_USER.id]),
      ).toBeUndefined();
      expect(
        screen.getByRole("link", { name: /đăng nhập bằng email mới/i }),
      ).toHaveAttribute("href", "/sign-in");
    },
  );

  it.each([
    {
      consumedMailbox: "current",
      pendingConfirmed: { current: true, proposed: false },
      confirmedBadge: /Hộp thư hiện tại: Đã xác nhận/i,
      waitingBadge: /Hộp thư mới: Chờ xác nhận/i,
    },
    {
      consumedMailbox: "proposed",
      pendingConfirmed: { current: false, proposed: true },
      confirmedBadge: /Hộp thư mới: Đã xác nhận/i,
      waitingBadge: /Hộp thư hiện tại: Chờ xác nhận/i,
    },
  ])(
    "handles lost response safely when Core already consumed the $consumedMailbox first-mailbox proof without falsely reporting completion",
    async ({ pendingConfirmed, confirmedBadge, waitingBadge }) => {
      const user = userEvent.setup();
      const session = vi.fn();
      function Observer() {
        session(useAuthSession());
        return null;
      }

      const expiresAt = new Date(Date.now() + 20 * 60_000).toISOString();
      let confirmAttempts = 0;
      const requestAuthorized = vi.fn(async (path) => {
        if (path === "/account/email-changes/confirm") {
          confirmAttempts += 1;
          if (confirmAttempts === 1) {
            // Core consumed the 1st proof, but HTTP response was lost
            throw { status: 503, code: ERROR_CODES.INTERNAL_ERROR };
          }
          // Single-use proof replay rejected safely by Core
          throw { status: 422, code: ERROR_CODES.AUTH_VERIFICATION_INVALID };
        }
        if (path === "/account/profile") {
          return {
            ...BASE_PROFILE,
            pendingEmailChange: {
              status: "pending",
              expiresAt,
              confirmed: pendingConfirmed,
            },
          };
        }
        throw new Error(`Unexpected path: ${path}`);
      });

      renderConfirmApp({
        observer: <Observer />,
        initialEntries: ["/account/confirm-email#proof=consumed_first_proof"],
        authApi: { requestAuthorized },
      });

      await user.click(
        await screen.findByRole("button", { name: /xác nhận đổi email/i }),
      );
      await user.click(
        await screen.findByRole("button", {
          name: /kiểm tra trạng thái mới nhất/i,
        }),
      );

      expect(await screen.findByText(confirmedBadge)).toBeInTheDocument();
      expect(screen.getByText(waitingBadge)).toBeInTheDocument();
      expect(screen.queryByText(/đổi email thành công/i)).toBeNull();
      expect(confirmAttempts).toBe(1);

      // If user retries the already-consumed proof, Core rejects with 422 and UI clears proof safely
      await user.click(
        screen.getByRole("button", { name: /xác nhận đổi email/i }),
      );
      expect(
        await screen.findByRole("heading", {
          name: /liên kết xác nhận không hợp lệ/i,
        }),
      ).toBeInTheDocument();
      expect(screen.queryByText(/đổi email thành công/i)).toBeNull();
      expect(getPendingEmailChangeProof()).toBeNull();
      expect(session.mock.lastCall?.[0].isAuthenticated).toBe(true);
    },
  );

  it("clears proof and private session on 401 AUTH_SESSION_REVOKED during reconciliation after a lost second-mailbox completion without claiming completion", async () => {
    const user = userEvent.setup();
    const session = vi.fn();
    function Observer() {
      session(useAuthSession());
      return null;
    }

    const requestAuthorized = vi.fn(async (path) => {
      if (path === "/account/email-changes/confirm") {
        // Core committed completion and revoked session, but HTTP response was lost
        throw { status: 503, code: ERROR_CODES.INTERNAL_ERROR };
      }
      if (path === "/account/profile") {
        throw { status: 401, code: ERROR_CODES.AUTH_SESSION_REVOKED };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    const { router, queryClient } = renderConfirmApp({
      observer: <Observer />,
      initialEntries: ["/account/confirm-email#proof=consumed_second_proof"],
      authApi: { requestAuthorized },
    });

    await user.click(
      await screen.findByRole("button", { name: /xác nhận đổi email/i }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái mới nhất/i,
      }),
    );

    await screen.findByRole("heading", { name: /đăng nhập tài khoản/i });
    expect(router.state.location.pathname).toBe("/sign-in");
    expect(router.state.location.search).toBe("?returnTo=%2Faccount%2Fprofile");
    expect(getPendingEmailChangeProof()).toBeNull();
    expect(session.mock.lastCall?.[0].isAuthenticated).toBe(false);
    expect(
      queryClient.getQueryData(["account", "profile", CUSTOMER_USER.id]),
    ).toBeUndefined();
    expect(
      screen.getByText(/phiên đăng nhập trước đã kết thúc để bảo vệ tài khoản/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/đổi email thành công/i)).toBeNull();
    expect(screen.queryByText(/email tài khoản đã được cập nhật/i)).toBeNull();
  });

  it("preserves proof when ACC-01 shows neither mailbox confirmed and completes first confirmation on retry", async () => {
    const user = userEvent.setup();
    const expiresAt = new Date(Date.now() + 20 * 60_000).toISOString();
    let confirmAttempts = 0;
    const requestAuthorized = vi.fn(async (path, options) => {
      if (path === "/account/email-changes/confirm") {
        confirmAttempts += 1;
        if (confirmAttempts === 1) {
          throw { status: 0, code: "NETWORK_ERROR" };
        }
        expect(options?.body).toEqual({ proof: "first_unused_proof" });
        return {
          status: "pending",
          expiresAt,
          confirmed: { current: true, proposed: false },
        };
      }
      if (path === "/account/profile") {
        return {
          ...BASE_PROFILE,
          pendingEmailChange: {
            status: "pending",
            expiresAt,
            confirmed: { current: false, proposed: false },
          },
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    renderConfirmApp({
      initialEntries: ["/account/confirm-email#proof=first_unused_proof"],
      authApi: { requestAuthorized },
    });

    await user.click(
      await screen.findByRole("button", { name: /xác nhận đổi email/i }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái mới nhất/i,
      }),
    );

    expect(
      await screen.findByText(/Hộp thư hiện tại: Chờ xác nhận/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Hộp thư mới: Chờ xác nhận/i)).toBeInTheDocument();
    expect(getPendingEmailChangeProof()).toBe("first_unused_proof");

    await user.click(
      screen.getByRole("button", { name: /xác nhận đổi email/i }),
    );
    expect(
      await screen.findByRole("heading", {
        name: /đã xác nhận 1 trong 2 hộp thư/i,
      }),
    ).toBeInTheDocument();
    expect(getPendingEmailChangeProof()).toBeNull();
  });

  it("clears proof and rejects safely when ACC-01 reports no pending email change", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn(async (path) => {
      if (path === "/account/email-changes/confirm") {
        throw { status: 503, code: ERROR_CODES.INTERNAL_ERROR };
      }
      if (path === "/account/profile") {
        return { ...BASE_PROFILE, pendingEmailChange: null };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    renderConfirmApp({
      initialEntries: ["/account/confirm-email#proof=expired_or_replaced"],
      authApi: { requestAuthorized },
    });

    await user.click(
      await screen.findByRole("button", { name: /xác nhận đổi email/i }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái mới nhất/i,
      }),
    );

    expect(
      await screen.findByRole("heading", {
        name: /liên kết xác nhận không hợp lệ/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /xác nhận đổi email/i }),
    ).toBeNull();
    expect(getPendingEmailChangeProof()).toBeNull();
    expect(screen.queryByText(/đổi email thành công/i)).toBeNull();
    expect(screen.queryByText(/địa chỉ email tài khoản chưa thay đổi/i)).toBeNull();
  });

  it("clears preserved proof and disables confirmation once reconciled pendingEmailChange expires", async () => {
    const user = userEvent.setup();
    const soonExpiry = new Date(Date.now() + 250).toISOString();
    const requestAuthorized = vi.fn(async (path) => {
      if (path === "/account/email-changes/confirm") {
        throw { status: 0, code: "NETWORK_ERROR" };
      }
      if (path === "/account/profile") {
        return {
          ...BASE_PROFILE,
          pendingEmailChange: {
            status: "pending",
            expiresAt: soonExpiry,
            confirmed: { current: true, proposed: false },
          },
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    renderConfirmApp({
      initialEntries: ["/account/confirm-email#proof=expiring_second_proof"],
      authApi: { requestAuthorized },
    });

    await user.click(
      await screen.findByRole("button", { name: /xác nhận đổi email/i }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái mới nhất/i,
      }),
    );

    expect(
      await screen.findByRole("button", { name: /xác nhận đổi email/i }),
    ).toBeEnabled();

    await waitFor(
      () => {
        expect(
          screen.getByRole("heading", {
            name: /liên kết xác nhận không hợp lệ/i,
          }),
        ).toBeInTheDocument();
      },
      { timeout: 2000 },
    );
    expect(
      screen.queryByRole("button", { name: /xác nhận đổi email/i }),
    ).toBeNull();
    expect(getPendingEmailChangeProof()).toBeNull();
  });

  it("preserves RAM proof across signed-out bootstrap revocation, but clears proof on authenticated logout and cross-account switch", async () => {
    const refresh = vi.fn().mockRejectedValue({
      status: 401,
      code: ERROR_CODES.AUTH_SESSION_REVOKED,
    });
    const signedOutView = renderConfirmApp({
      initialEntries: ["/account/confirm-email#proof=signed_out_fresh_proof"],
      initialAuthState: {
        status: "idle",
        accessToken: null,
        expiresAt: null,
        user: null,
        lastReason: null,
        refreshBlocked: false,
      },
      authApi: { refresh },
      skipBootstrap: false,
    });

    await screen.findByRole("heading", { name: /đăng nhập tài khoản/i });
    expect(signedOutView.router.state.location.search).toBe(
      "?returnTo=%2Faccount%2Fconfirm-email",
    );
    expect(getPendingEmailChangeProof()).toBe("signed_out_fresh_proof");
    signedOutView.unmount();
    clearPendingEmailChangeProof();

    // Authenticated logout clears held proof
    const session = vi.fn();
    function Observer() {
      session(useAuthSession());
      return null;
    }
    const authedView = renderConfirmApp({
      observer: <Observer />,
      initialEntries: ["/account/confirm-email#proof=logout_clear_proof"],
    });
    await screen.findByRole("button", { name: /xác nhận đổi email/i });
    expect(getPendingEmailChangeProof()).toBe("logout_clear_proof");
    await act(async () => {
      await session.mock.lastCall?.[0].logout();
    });
    expect(getPendingEmailChangeProof()).toBeNull();
    await screen.findByRole("heading", { name: /đăng nhập tài khoản/i });
    expect(authedView.router.state.location.pathname).toBe("/sign-in");
    expect(authedView.router.state.location.search).toBe(
      "?returnTo=%2Faccount%2Fprofile",
    );
    authedView.unmount();

    // Cross-account switch clears previous customer's proof
    const switchSession = vi.fn();
    function SwitchObserver() {
      switchSession(useAuthSession());
      return null;
    }
    renderConfirmApp({
      observer: <SwitchObserver />,
      initialEntries: ["/account/confirm-email#proof=customer_a_proof"],
    });
    await screen.findByRole("button", { name: /xác nhận đổi email/i });
    expect(getPendingEmailChangeProof()).toBe("customer_a_proof");
    await act(async () => {
      switchSession.mock.lastCall?.[0].setAuthenticatedSession(
        {
          user: OTHER_CUSTOMER,
          accessToken: "other-token",
          expiresInSeconds: 900,
        },
        { forceBumpGeneration: true },
      );
    });
    expect(getPendingEmailChangeProof()).toBeNull();
    expect(
      await screen.findByRole("heading", {
        name: /liên kết xác nhận không hợp lệ/i,
      }),
    ).toBeInTheDocument();
  });

  it("resets reconciled progress when opening a fresh confirmation link in the same tab and clears proof on 409 CONFLICT", async () => {
    const user = userEvent.setup();
    const expiresAt = new Date(Date.now() + 20 * 60_000).toISOString();
    let confirmCalls = 0;
    const requestAuthorized = vi.fn(async (path) => {
      if (path === "/account/email-changes/confirm") {
        confirmCalls += 1;
        if (confirmCalls === 1) {
          throw { status: 0, code: "NETWORK_ERROR" };
        }
        throw { status: 409, code: ERROR_CODES.CONFLICT };
      }
      if (path === "/account/profile") {
        return {
          ...BASE_PROFILE,
          pendingEmailChange: {
            status: "pending",
            expiresAt,
            confirmed: { current: true, proposed: false },
          },
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    const { router } = renderConfirmApp({
      initialEntries: ["/account/confirm-email#proof=first_link"],
      authApi: { requestAuthorized },
    });

    await user.click(
      await screen.findByRole("button", { name: /xác nhận đổi email/i }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái mới nhất/i,
      }),
    );
    expect(
      await screen.findByText(/Hộp thư hiện tại: Đã xác nhận/i),
    ).toBeInTheDocument();

    // Opening a new confirmation link in the same tab resets stale progress badges
    await act(async () => {
      await router.navigate("/account/confirm-email#proof=second_link");
    });
    expect(getPendingEmailChangeProof()).toBe("second_link");
    expect(screen.queryByText(/Hộp thư hiện tại: Đã xác nhận/i)).toBeNull();

    // 409 CONFLICT clears proof and shows safe conflict rejection
    await user.click(
      screen.getByRole("button", { name: /xác nhận đổi email/i }),
    );
    expect(
      await screen.findByRole("heading", {
        name: /email mới không còn khả dụng/i,
      }),
    ).toBeInTheDocument();
    expect(getPendingEmailChangeProof()).toBeNull();
  });

  it("clears proof and rejects safely on 422 VALIDATION_ERROR for malformed confirmation proofs", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn().mockRejectedValueOnce({
      status: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
      details: [{ field: "proof", message: "Confirmation proof is invalid" }],
    });

    renderConfirmApp({
      initialEntries: [`/account/confirm-email#proof=${"a".repeat(300)}`],
      authApi: { requestAuthorized },
    });

    await user.click(
      await screen.findByRole("button", { name: /xác nhận đổi email/i }),
    );

    expect(
      await screen.findByRole("heading", {
        name: /liên kết xác nhận không hợp lệ/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /xác nhận đổi email/i }),
    ).toBeNull();
    expect(getPendingEmailChangeProof()).toBeNull();
  });

  it("hides stale reconciled progress badges if a subsequent retry hits an unknown outcome and restores them after re-check", async () => {
    const user = userEvent.setup();
    const expiresAt = new Date(Date.now() + 20 * 60_000).toISOString();
    let confirmCalls = 0;
    const requestAuthorized = vi.fn(async (path) => {
      if (path === "/account/email-changes/confirm") {
        confirmCalls += 1;
        if (confirmCalls <= 2) {
          throw { status: 503, code: ERROR_CODES.INTERNAL_ERROR };
        }
        return {
          status: "completed",
          expiresAt,
          confirmed: { current: true, proposed: true },
        };
      }
      if (path === "/account/profile") {
        return {
          ...BASE_PROFILE,
          pendingEmailChange: {
            status: "pending",
            expiresAt,
            confirmed: { current: true, proposed: false },
          },
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    renderConfirmApp({
      initialEntries: ["/account/confirm-email#proof=second_retry_proof"],
      authApi: { requestAuthorized },
    });

    await user.click(
      await screen.findByRole("button", { name: /xác nhận đổi email/i }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái mới nhất/i,
      }),
    );
    expect(
      await screen.findByText(/Hộp thư hiện tại: Đã xác nhận/i),
    ).toBeInTheDocument();

    // Second POST hits 503 -> stale progress badges MUST be hidden while outcome is unknown
    await user.click(
      screen.getByRole("button", { name: /xác nhận đổi email/i }),
    );
    expect(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái mới nhất/i,
      }),
    ).toBeEnabled();
    expect(screen.queryByText(/Hộp thư hiện tại: Đã xác nhận/i)).toBeNull();
    expect(getPendingEmailChangeProof()).toBe("second_retry_proof");

    // Re-check restores authoritative badges and allows completion
    await user.click(
      screen.getByRole("button", { name: /kiểm tra trạng thái mới nhất/i }),
    );
    expect(
      await screen.findByText(/Hộp thư hiện tại: Đã xác nhận/i),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /xác nhận đổi email/i }),
    );
    expect(
      await screen.findByRole("heading", { name: /đổi email thành công/i }),
    ).toBeInTheDocument();
  });

  it("preserves unused second-mailbox proof across same-customer replacement login during an in-flight POST and completes after reconciliation", async () => {
    const user = userEvent.setup();
    const session = vi.fn();
    function Observer() {
      session(useAuthSession());
      return null;
    }

    const expiresAt = new Date(Date.now() + 20 * 60_000).toISOString();
    /** @type {(value: any) => void} */
    let finishStaleConfirm = () => {};
    let confirmCalls = 0;
    const requestAuthorized = vi.fn(async (path, options) => {
      if (path === "/account/email-changes/confirm") {
        confirmCalls += 1;
        if (confirmCalls === 1) {
          return new Promise((resolve) => {
            finishStaleConfirm = resolve;
          });
        }
        expect(options?.body).toEqual({ proof: "replacement_login_proof" });
        return {
          status: "completed",
          expiresAt,
          confirmed: { current: true, proposed: true },
        };
      }
      if (path === "/account/profile") {
        return {
          ...BASE_PROFILE,
          pendingEmailChange: {
            status: "pending",
            expiresAt,
            confirmed: { current: false, proposed: true },
          },
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    renderConfirmApp({
      observer: <Observer />,
      initialEntries: ["/account/confirm-email#proof=replacement_login_proof"],
      authApi: { requestAuthorized },
    });

    await user.click(
      await screen.findByRole("button", { name: /xác nhận đổi email/i }),
    );
    expect(confirmCalls).toBe(1);

    // Same customer signs in again (e.g. another tab) while first POST is still in flight
    await act(async () => {
      session.mock.lastCall?.[0].setAuthenticatedSession(
        {
          user: { ...CUSTOMER_USER },
          accessToken: "replacement-ram-token",
          expiresInSeconds: 900,
        },
        { forceBumpGeneration: true },
      );
    });

    // Stale POST response arriving late must be ignored without claiming completion
    await act(async () => {
      finishStaleConfirm({
        status: "completed",
        expiresAt,
        confirmed: { current: true, proposed: true },
      });
    });
    expect(screen.queryByText(/đổi email thành công/i)).toBeNull();
    expect(getPendingEmailChangeProof()).toBe("replacement_login_proof");

    const checkBtn = await screen.findByRole("button", {
      name: /kiểm tra trạng thái mới nhất/i,
    });
    await user.click(checkBtn);
    expect(
      await screen.findByText(/Hộp thư mới: Đã xác nhận/i),
    ).toBeInTheDocument();
    expect(getPendingEmailChangeProof()).toBe("replacement_login_proof");

    await user.click(
      screen.getByRole("button", { name: /xác nhận đổi email/i }),
    );
    expect(
      await screen.findByRole("heading", { name: /đổi email thành công/i }),
    ).toBeInTheDocument();
    expect(confirmCalls).toBe(2);
    expect(getPendingEmailChangeProof()).toBeNull();
  });
});
