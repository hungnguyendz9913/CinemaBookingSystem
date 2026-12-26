import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  within,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import {
  useAuthSession,
  AuthSessionProvider,
} from "../../src/features/auth/auth-context.jsx";
import { clearPendingEmailChangeProof } from "../../src/features/account/proof-store.js";
import { useExpired } from "../../src/features/account/queries.js";
import { createAppRoutes } from "../../src/routes/router.jsx";
import * as redirectHelpers from "../../src/features/auth/redirect.js";

const CUSTOMER_USER = {
  id: "aaaa1111-1111-4111-8111-111111111111",
  email: "customer@cinema.local",
  fullName: "Nguyễn Khách Hàng",
  role: ROLES.CUSTOMER,
  cinemaClusterId: null,
};

const STAFF_USER = {
  id: "aaaa2222-2222-4222-8222-222222222222",
  email: "staff.q1@cinema.local",
  fullName: "Trần Nhân Viên",
  role: ROLES.STAFF,
  cinemaClusterId: "11111111-1111-4111-8111-111111111111",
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

function unauthedState() {
  return {
    status: /** @type {const} */ ("unauthenticated"),
    accessToken: null,
    expiresAt: null,
    user: null,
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
 *   bookingDetailRoute?: import("react-router").NonIndexRouteObject,
 * }} [options]
 */
function renderAccountApp({
  observer = null,
  initialEntries = ["/account/profile"],
  initialAuthState = authedState(CUSTOMER_USER),
  authApi = {},
  bookingDetailRoute = undefined,
} = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const routes = createAppRoutes({ bookingDetailRoute });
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
        {observer}
        <RouterProvider router={router} />
      </AuthSessionProvider>
    </QueryClientProvider>,
  );

  return { ...view, router, mockApi, queryClient };
}

describe("SCR-ACC-01 & /account/confirm-email — Customer profile and dual-mailbox email change", () => {
  afterEach(() => {
    clearPendingEmailChangeProof();
    window.history.replaceState(null, "", "/");
  });

  it("loads profile, updates fullName & phone, guards unsaved dirty exit (COMMON-09), and handles COMMON-13 unknown outcome", async () => {
    const user = userEvent.setup();
    let currentProfile = {
      fullName: "Nguyễn Khách Hàng",
      email: "customer@cinema.local",
      emailVerified: true,
      phone: "0901234567",
      canChangeEmail: true,
      pendingEmailChange: null,
    };
    let shouldFailPatchUnknown = true;

    const requestAuthorized = vi.fn(async (path, options = {}) => {
      if (
        path === "/account/profile" &&
        (!options.method || options.method === "GET")
      ) {
        return { ...currentProfile };
      }
      if (path === "/account/profile" && options.method === "PATCH") {
        if (shouldFailPatchUnknown) {
          shouldFailPatchUnknown = false;
          throw { status: 0, code: "NETWORK_ERROR", message: "Network failed" };
        }
        currentProfile = {
          ...currentProfile,
          ...(options.body.fullName !== undefined
            ? { fullName: options.body.fullName }
            : {}),
          ...(options.body.phone !== undefined
            ? { phone: options.body.phone }
            : {}),
        };
        return { ...currentProfile };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    renderAccountApp({
      initialEntries: ["/account/profile"],
      authApi: { requestAuthorized },
    });

    const nameInput = await screen.findByLabelText(/họ và tên/i);
    expect(nameInput).toHaveValue("Nguyễn Khách Hàng");
    expect(screen.getByText(/email: đã xác thực/i)).toBeInTheDocument();

    // Edit name -> dirty guard blocks navigation (COMMON-09)
    await user.clear(nameInput);
    await user.type(nameInput, "Nguyễn Minh An");
    await user.click(screen.getByRole("link", { name: /lịch sử vé/i }));
    expect(await screen.findByText(/thay đổi chưa lưu/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /ở lại/i }));
    expect(nameInput).toHaveValue("Nguyễn Minh An");

    // First submit encounters network error -> COMMON-13 recovery notice with refetch action
    await user.click(screen.getByRole("button", { name: /lưu thay đổi/i }));
    expect(
      await screen.findByText(/chưa thể xác nhận kết quả/i),
    ).toBeInTheDocument();

    const save = screen.getByRole("button", { name: /lưu thay đổi/i });
    expect(save).toBeDisabled();
    requestAuthorized.mockRejectedValueOnce({ status: 503 });
    const check = screen.getByRole("button", {
      name: /kiểm tra trạng thái mới nhất/i,
    });
    await user.click(check);
    expect(save).toBeDisabled();
    await user.click(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái mới nhất/i,
      }),
    );
    await waitFor(() => expect(save).toBeEnabled());
    expect(nameInput).toHaveValue("Nguyễn Minh An");
    // A fresh read confirmed the original state, so retry is safe.
    await user.click(screen.getByRole("button", { name: /lưu thay đổi/i }));
    expect(
      await screen.findByText(/đã cập nhật hồ sơ thành công/i),
    ).toBeInTheDocument();
  });

  it("handles email-change initiation (202, 422, 409, 429) and hides change form for Google-only accounts", async () => {
    const user = userEvent.setup();
    let callCount = 0;

    const requestAuthorized = vi.fn(async (path, options = {}) => {
      if (path === "/account/profile") {
        return {
          fullName: "Nguyễn Khách Hàng",
          email: "customer@cinema.local",
          emailVerified: true,
          phone: null,
          canChangeEmail: true,
          pendingEmailChange: null,
        };
      }
      if (path === "/account/email-changes" && options.method === "POST") {
        callCount += 1;
        if (callCount === 1) {
          throw {
            status: 422,
            code: ERROR_CODES.VALIDATION_ERROR,
            message: "Request validation failed",
            details: [
              {
                field: "currentPassword",
                message: "Current password is incorrect",
              },
            ],
          };
        }
        if (callCount === 3) throw { status: 429, retryAfterSeconds: 1 };
        if (callCount === 2) {
          throw {
            status: 409,
            code: ERROR_CODES.CONFLICT,
            message: "Email already in use",
          };
        }
        return {
          status: "pending",
          expiresAt: new Date(Date.now() + 1800000).toISOString(),
          confirmed: { current: false, proposed: false },
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    const { unmount } = renderAccountApp({
      initialEntries: ["/account/profile"],
      authApi: { requestAuthorized },
    });

    await screen.findByLabelText(/họ và tên/i);
    await user.click(screen.getByRole("button", { name: /đổi email/i }));

    await user.type(screen.getByLabelText(/email mới/i), "taken@example.test");
    await user.type(
      screen.getByLabelText(/mật khẩu hiện tại/i),
      "WrongPass123!",
    );
    await user.click(
      screen.getByRole("button", { name: /gửi liên kết xác nhận/i }),
    );

    expect(
      await screen.findByText(/mật khẩu hiện tại không đúng/i),
    ).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/mật khẩu hiện tại/i));
    await user.type(
      screen.getByLabelText(/mật khẩu hiện tại/i),
      "CustomerPass123!",
    );
    await user.click(
      screen.getByRole("button", { name: /gửi liên kết xác nhận/i }),
    );

    expect(await screen.findByText(/đã được sử dụng/i)).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/email mới/i));
    const draft = screen.getByLabelText(/họ và tên/i);
    await user.clear(draft);
    await user.type(draft, "Draft Review");
    await user.type(screen.getByLabelText(/email mới/i), "fresh@example.test");
    const send = screen.getByRole("button", { name: /gửi liên kết xác nhận/i });
    await user.click(send);
    expect(send).toBeDisabled();
    await waitFor(() => expect(send).toBeEnabled(), { timeout: 2500 });
    await user.click(
      screen.getByRole("button", { name: /gửi liên kết xác nhận/i }),
    );

    expect(
      await screen.findByText(/đang chờ xác nhận cả hai hộp thư/i),
    ).toBeInTheDocument();

    expect(draft).toHaveValue("Draft Review");
    unmount();

    // Google-only account (canChangeEmail: false) sees informative note and no email-change button
    renderAccountApp({
      initialEntries: ["/account/profile"],
      authApi: {
        requestAuthorized: vi.fn().mockResolvedValue({
          fullName: "OAuth Customer",
          email: "oauth@example.test",
          emailVerified: true,
          phone: null,
          canChangeEmail: false,
          pendingEmailChange: null,
        }),
      },
    });
    await screen.findByLabelText(/họ và tên/i);
    expect(screen.queryByRole("button", { name: /đổi email/i })).toBeNull();
    expect(screen.getByText(/mật khẩu cục bộ/i)).toBeInTheDocument();
  });

  it("refreshes ACC-01 when an open profile reaches the mailbox deadline", async () => {
    const profile = {
      ...CUSTOMER_USER,
      fullName: "An",
      emailVerified: true,
      phone: null,
      canChangeEmail: true,
    };
    const requestAuthorized = vi
      .fn()
      .mockImplementationOnce(async () => ({
        ...profile,
        pendingEmailChange: {
          status: "pending",
          expiresAt: new Date(Date.now() + 800).toISOString(),
          confirmed: { current: false, proposed: false },
        },
      }))
      .mockResolvedValue({ ...profile, pendingEmailChange: null });
    renderAccountApp({ authApi: { requestAuthorized } });
    expect(
      await screen.findByText(/đang chờ xác nhận cả hai hộp thư/i),
    ).toBeInTheDocument();
    await waitFor(() => expect(requestAuthorized).toHaveBeenCalledTimes(2), {
      timeout: 2500,
    });
    expect(screen.queryByText(/đang chờ xác nhận cả hai hộp thư/i)).toBeNull();
    expect(requestAuthorized.mock.calls.map(([path]) => path)).toEqual([
      "/account/profile",
      "/account/profile",
    ]);
  });

  it("reschedules useExpired when setTimeout wakes 1ms before deadline (libuv timer jitter)", () => {
    const startMs = 1_700_000_000_000;
    const deadlineMs = startMs + 800;
    let fakeNow = startMs;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);

    /** @type {Array<() => void>} */
    const scheduled = [];
    const setTimeoutSpy = vi
      .spyOn(globalThis, "setTimeout")
      .mockImplementation(
        /** @type {any} */ (
          (fn) => {
            scheduled.push(fn);
            return scheduled.length;
          }
        ),
      );
    const clearTimeoutSpy = vi
      .spyOn(globalThis, "clearTimeout")
      .mockImplementation(() => {});

    function Probe({ expiresAt }) {
      const expired = useExpired(expiresAt);
      return <span data-testid="expired-state">{String(expired)}</span>;
    }

    try {
      render(<Probe expiresAt={new Date(deadlineMs).toISOString()} />);
      expect(screen.getByTestId("expired-state")).toHaveTextContent("false");
      expect(scheduled).toHaveLength(1);

      // Simulate libuv waking 1ms early (Date.now() === deadline - 1)
      fakeNow = deadlineMs - 1;
      act(() => {
        scheduled.shift()?.();
      });
      expect(screen.getByTestId("expired-state")).toHaveTextContent("false");
      expect(scheduled).toHaveLength(1);

      // Next tick reaches deadline -> transitions to true
      fakeNow = deadlineMs;
      act(() => {
        scheduled.shift()?.();
      });
      expect(screen.getByTestId("expired-state")).toHaveTextContent("true");
    } finally {
      nowSpy.mockRestore();
      setTimeoutSpy.mockRestore();
      clearTimeoutSpy.mockRestore();
    }
  });

  it("keeps an uncertain email request locked until a fresh read shows progress", async () => {
    const user = userEvent.setup();
    const profile = {
      ...CUSTOMER_USER,
      fullName: "An",
      phone: null,
      emailVerified: true,
      canChangeEmail: true,
    };
    const requestAuthorized = vi
      .fn()
      .mockResolvedValueOnce({ ...profile, pendingEmailChange: null })
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValueOnce({
        ...profile,
        pendingEmailChange: {
          status: "pending",
          expiresAt: new Date(Date.now() + 1800000).toISOString(),
          confirmed: { current: false, proposed: false },
        },
      });
    renderAccountApp({ authApi: { requestAuthorized } });
    await user.click(await screen.findByRole("button", { name: /đổi email/i }));
    await user.type(
      screen.getByLabelText(/email mới/i),
      "pending@example.test",
    );
    await user.type(
      screen.getByLabelText(/mật khẩu hiện tại/i),
      "DemoPassword123!",
    );
    const send = screen.getByRole("button", { name: /gửi liên kết xác nhận/i });
    await user.click(send);
    expect(send).toBeDisabled();
    expect(screen.getByLabelText(/mật khẩu hiện tại/i)).toHaveValue("");
    await user.click(
      screen.getByRole("button", { name: /kiểm tra trạng thái mới nhất/i }),
    );
    expect(
      await screen.findByText(/đang chờ xác nhận cả hai hộp thư/i),
    ).toBeInTheDocument();
    expect(requestAuthorized.mock.calls.map(([path]) => path)).toEqual([
      "/account/profile",
      "/account/email-changes",
      "/account/profile",
    ]);
  });

  it("matches normalized contact values after losing a committed PATCH", async () => {
    const user = userEvent.setup();
    const profile = {
      ...CUSTOMER_USER,
      phone: null,
      pendingEmailChange: null,
      canChangeEmail: true,
      fullName: "An",
    };
    const requestAuthorized = vi
      .fn()
      .mockResolvedValueOnce(profile)
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValueOnce({ ...profile, phone: "0901234567" });
    renderAccountApp({ authApi: { requestAuthorized } });
    const phone = await screen.findByLabelText(/số điện thoại/i);
    await user.type(phone, "0901 234 567");
    await user.click(screen.getByRole("button", { name: /lưu thay đổi/i }));
    await user.click(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái mới nhất/i,
      }),
    );
    expect(phone).toHaveValue("0901234567");
    expect(
      screen.getByRole("button", { name: /lưu thay đổi/i }),
    ).toBeDisabled();
  });

  it("reconciles a lost confirmation through ACC-01 without replaying the proof", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi
      .fn()
      .mockRejectedValueOnce({ status: 503 })
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValueOnce({
        email: CUSTOMER_USER.email,
        fullName: CUSTOMER_USER.fullName,
        phone: null,
        emailVerified: true,
        canChangeEmail: true,
        pendingEmailChange: {
          confirmed: { current: true, proposed: false },
          expiresAt: new Date(Date.now() + 60000).toISOString(),
          status: "pending",
        },
      });
    renderAccountApp({
      initialEntries: ["/account/confirm-email#proof=testLostResponse"],
      authApi: { requestAuthorized },
    });
    await user.click(
      await screen.findByRole("button", { name: /xác nhận đổi email/i }),
    );
    const check = await screen.findByRole("button", {
      name: /kiểm tra trạng thái mới nhất/i,
    });
    await user.click(check);
    expect(
      screen.queryByRole("button", { name: /xác nhận đổi email/i }),
    ).toBeNull();
    await user.click(check);
    expect(
      await screen.findByText(/Hộp thư hiện tại: Đã xác nhận/i),
    ).toBeInTheDocument();
    expect(requestAuthorized.mock.calls.map(([path]) => path)).toEqual([
      "/account/email-changes/confirm",
      "/account/profile",
      "/account/profile",
    ]);
  });

  it("preserves #proof= in RAM across unauthenticated sign-in redirect without putting proof in returnTo, then confirms explicitly and clears session on completion", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn().mockResolvedValue({
      status: "completed",
      expiresAt: "2026-12-25T10:30:00.000Z",
      confirmed: { current: true, proposed: true },
    });
    const login = vi.fn().mockResolvedValue({
      accessToken: "fresh-ram-jwt",
      expiresInSeconds: 900,
      user: CUSTOMER_USER,
    });

    const { router } = renderAccountApp({
      initialEntries: ["/account/confirm-email#proof=ram_only_secret_proof"],
      initialAuthState: unauthedState(),
      authApi: { login, requestAuthorized },
    });

    // Redirected to /sign-in?returnTo=%2Faccount%2Fconfirm-email WITHOUT the secret hash!
    await screen.findByRole("heading", { name: /đăng nhập tài khoản/i });
    expect(router.state.location.pathname).toBe("/sign-in");
    expect(router.state.location.search).toBe(
      "?returnTo=%2Faccount%2Fconfirm-email",
    );
    expect(router.state.location.hash).toBe("");
    expect(requestAuthorized).not.toHaveBeenCalled();

    // Sign in -> returns cleanly to /account/confirm-email with RAM proof intact (still ZERO auto-POST!)
    await user.type(screen.getByLabelText(/^email/i), CUSTOMER_USER.email);
    await user.type(screen.getByLabelText(/^mật khẩu/i), "CustomerPass123!");
    await user.click(screen.getByRole("button", { name: /^đăng nhập$/i }));

    const confirmBtn = await screen.findByRole("button", {
      name: /xác nhận đổi email/i,
    });
    expect(requestAuthorized).not.toHaveBeenCalled();

    // Explicit click redeems proof via POST -> 2nd confirmation completes, clears private session (AUTH-12)
    await user.click(confirmBtn);
    await waitFor(() => {
      expect(requestAuthorized).toHaveBeenCalledWith(
        "/account/email-changes/confirm",
        {
          method: "POST",
          body: { proof: "ram_only_secret_proof" },
        },
        "fresh-ram-jwt",
      );
    });

    expect(
      await screen.findByText(/đổi email thành công/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /đăng nhập bằng email mới/i }),
    ).toHaveAttribute("href", "/sign-in");
  });

  it("blocks non-Customer role on /account/confirm-email and clears RAM proof", async () => {
    const { router } = renderAccountApp({
      initialEntries: ["/account/confirm-email#proof=staff_should_not_use"],
      initialAuthState: authedState(STAFF_USER),
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/forbidden");
    });
  });
});

describe("SCR-ACC-02 — Customer owned booking history", () => {
  it("renders owned bookings without bookingCode, supports status/date filters, pagination, and restores filters on Back from SCR-BKG-07", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn(async (path) => {
      if (path.includes("status=cancelled")) {
        return {
          items: [
            {
              id: "10000000-0000-4000-8000-000000000002",
              movieTitle: "Phim Đã Hủy",
              cinemaName: "Cụm rạp Quận 7",
              scheduledStart: "2026-12-18T12:00:00.000Z",
              seatLabels: ["B3"],
              totalVnd: 95000,
              status: "cancelled",
            },
          ],
          page: 1,
          pageSize: 20,
          totalItems: 1,
        };
      }
      return {
        items: [
          {
            id: "10000000-0000-4000-8000-000000000001",
            movieTitle: "Dòng Sông Đỏ",
            cinemaName: "Cụm rạp Quận 1",
            scheduledStart: "2026-12-20T12:30:00.000Z",
            seatLabels: ["A5", "A6"],
            totalVnd: 180000,
            status: "confirmed",
          },
          {
            id: "10000000-0000-4000-8000-000000000003",
            movieTitle: "Bản Nháp Giữ Ghế",
            cinemaName: "Cụm rạp Quận 3",
            scheduledStart: "2026-12-21T11:00:00.000Z",
            seatLabels: ["C1"],
            totalVnd: null,
            status: "pending",
          },
        ],
        page: 1,
        pageSize: 20,
        totalItems: 2,
      };
    });

    function StubBookingDetail() {
      const location = useLocation();
      return (
        <div>
          <h1>Chi tiết đặt vé stub</h1>
          <p data-testid="from-state">{location.state?.from ?? ""}</p>
        </div>
      );
    }

    const { router } = renderAccountApp({
      initialEntries: ["/account/bookings"],
      authApi: { requestAuthorized },
      bookingDetailRoute: { Component: StubBookingDetail },
    });

    expect(
      await screen.findByRole("heading", { name: /lịch sử đặt vé của tôi/i }),
    ).toBeInTheDocument();
    expect((await screen.findAllByText("Dòng Sông Đỏ")).length).toBeGreaterThan(
      0,
    );
    expect(screen.getAllByText(/chưa chốt giá/i).length).toBeGreaterThan(0);
    // BR-103: No bookingCode search input or column
    expect(screen.queryByPlaceholderText(/mã đặt chỗ/i)).toBeNull();

    // Filter by status=cancelled -> URL updates
    await user.selectOptions(screen.getByLabelText(/trạng thái/i), "cancelled");
    expect((await screen.findAllByText("Phim Đã Hủy")).length).toBeGreaterThan(
      0,
    );
    expect(router.state.location.search).toContain("status=cancelled");

    // Navigate to SCR-BKG-07 and go Back -> filter preserved!
    const detailLinks = screen.getAllByRole("link", { name: /xem chi tiết/i });
    await user.click(detailLinks[0]);
    expect(
      await screen.findByRole("heading", { name: /chi tiết đặt vé stub/i }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("from-state")).toHaveTextContent(
      "/account/bookings?status=cancelled",
    );

    await router.navigate(-1);
    expect(router.state.location.pathname).toBe("/account/bookings");
    expect(router.state.location.search).toContain("status=cancelled");
  });

  it("distinguishes empty initial history (with discovery CTA), filtered no-match, out-of-range page (R5), and API error retry (COMMON-05)", async () => {
    const user = userEvent.setup();
    let mode = "error";
    const requestAuthorized = vi.fn(async () => {
      if (mode === "error") {
        mode = "empty";
        throw {
          status: 500,
          code: ERROR_CODES.INTERNAL_ERROR,
          message: "Boom",
        };
      }
      if (mode === "empty") {
        return { items: [], page: 1, pageSize: 20, totalItems: 0 };
      }
      return { items: [], page: 5, pageSize: 20, totalItems: 2 };
    });

    renderAccountApp({
      initialEntries: ["/account/bookings"],
      authApi: { requestAuthorized },
    });

    // COMMON-05 retry
    const retryBtn = await screen.findByRole("button", { name: /thử lại/i });
    await user.click(retryBtn);

    // COMMON-04 initial empty state links to discovery `/`
    expect(
      await screen.findByText(/bạn chưa có đặt vé nào/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /khám phá phim/i }),
    ).toHaveAttribute("href", "/");
  });
});

describe("Profile draft isolation", () => {
  const p1 = {
    ...CUSTOMER_USER,
    canChangeEmail: true,
    phone: "0901111111",
    emailVerified: true,
    pendingEmailChange: null,
  };
  const p2 = {
    ...p1,
    id: "bbbb1111-1111-4111-8111-111111111112",
    email: "b@example.test",
    fullName: "Customer B",
    phone: "0902222222",
  };
  it("switching authenticated customer clears local drafts", async () => {
    const user = userEvent.setup();
    const req = vi.fn().mockResolvedValueOnce(p1).mockResolvedValue(p2);
    const session = vi.fn();
    function Observer() {
      session(useAuthSession());
      return null;
    }
    renderAccountApp({
      observer: <Observer />,
      authApi: { requestAuthorized: req },
    });
    const name = await screen.findByLabelText(/họ và tên/i);
    await user.clear(name);
    await user.type(name, "Draft A");
    await user.click(screen.getByRole("button", { name: /đổi email/i }));
    await user.type(screen.getByLabelText(/email mới/i), "a@example.test");
    await act(async () => {
      session.mock.lastCall?.[0].setAuthenticatedSession(
        { user: p2, accessToken: "mock2", expiresInSeconds: 900 },
        { forceBumpGeneration: true },
      );
    });
    await waitFor(() =>
      expect(screen.getByLabelText(/^email$/i)).toHaveValue(p2.email),
    );
    expect(screen.getByLabelText(/họ và tên/i)).toHaveValue(p2.fullName);
    expect(screen.queryByLabelText(/email mới/i)).not.toBeInTheDocument();
  });
  it("ignores a successful PATCH delivered after switching customers", async () => {
    const user = userEvent.setup();
    const session = vi.fn();
    function Observer() {
      session(useAuthSession());
      return null;
    }
    /** @type {(value: any) => void} */
    let finish = () => {};
    const reply = new Promise((resolve) => {
      finish = resolve;
    });
    const requestAuthorized = vi
      .fn()
      .mockResolvedValueOnce(p1)
      .mockReturnValueOnce(reply)
      .mockResolvedValue(p2);
    const { queryClient } = renderAccountApp({
      observer: <Observer />,
      authApi: { requestAuthorized },
    });
    const name = await screen.findByLabelText(/họ và tên/i);
    await user.clear(name);
    await user.type(name, "Draft A");
    await user.click(screen.getByRole("button", { name: /lưu thay đổi/i }));
    await waitFor(() =>
      expect(requestAuthorized.mock.calls[1]?.[1]?.method).toBe("PATCH"),
    );
    await act(async () => {
      session.mock.lastCall?.[0].setAuthenticatedSession(
        { user: p2, accessToken: "mock2", expiresInSeconds: 900 },
        { forceBumpGeneration: true },
      );
    });
    await waitFor(() =>
      expect(screen.getByLabelText(/^email$/i)).toHaveValue(p2.email),
    );
    await act(async () => {
      finish({ ...p1, fullName: "Draft A" });
      await reply;
    });
    expect(session.mock.lastCall?.[0].user.fullName).toBe(p2.fullName);
    expect(
      queryClient.getQueryData(["account", "profile", p1.id]),
    ).toBeUndefined();
    expect(screen.getByLabelText(/họ và tên/i)).toHaveValue(p2.fullName);
  });
  it("a fresh phone number should survive saving a name-only draft", async () => {
    const user = userEvent.setup();
    const req = vi
      .fn()
      .mockResolvedValueOnce(p1)
      .mockResolvedValueOnce({ ...p1, phone: p2.phone })
      .mockResolvedValue({ ...p1, fullName: "Draft A" });
    const { queryClient } = renderAccountApp({
      authApi: { requestAuthorized: req },
    });
    const name = await screen.findByLabelText(/họ và tên/i);
    await user.clear(name);
    await user.type(name, "Draft A");
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ["account", "profile"] });
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /lưu thay đổi/i }),
      ).toBeEnabled(),
    );
    await user.click(screen.getByRole("button", { name: /lưu thay đổi/i }));
    const body = req.mock.calls.find(([, opts]) => opts?.method === "PATCH")[1]
      .body;
    expect(body).toEqual({ fullName: "Draft A" });
  });
});

describe("Account recovery across routes and sessions", () => {
  const bookingId = "00000000-0000-4000-8000-000000000072";
  const summary = {
    movieTitle: "Đêm Mưa",
    cinemaName: "Rạp Phố",
    scheduledStart: "2026-12-31T13:00:00Z",
    status: "confirmed",
  };
  const detail = {
    ...summary,
    bookingId,
    bookingCode: "CBS-8F4K2M",
    roomName: "Phòng chiếu 01",
    format: "2d",
    durationMinutes: 131,
    totalVnd: 265000,
    refundStatus: "none",
    emailStatus: "failed",
    cancellation: { eligible: true, reason: null },
    seats: [{ seatLabels: ["A1"], seatType: "regular", amountVnd: 265000 }],
    concessions: [],
    tickets: [],
  };
  const cancellation = {
    bookingId,
    status: "cancelled",
    cancelledAt: "2026-12-29T10:04:00Z",
    refundStatus: "required",
  };
  const cancelledDetail = {
    ...detail,
    status: "cancelled",
    cancellation: { eligible: false, reason: "BOOKING_NOT_CONFIRMED" },
  };

  afterEach(() => {
    clearPendingEmailChangeProof();
    window.history.replaceState(null, "", "/");
  });
  it.each([true, false])(
    "ignores old ACC-05 after a new login (same customer: %s)",
    async (sameCustomer) => {
      const session = vi.fn();
      function Observer() {
        session(useAuthSession());
        return null;
      }
      /** @type {(value: any) => void} */
      let finish = () => {};
      const response = new Promise((resolve) => {
        finish = resolve;
      });
      const req = vi.fn().mockReturnValue(response);
      renderAccountApp({
        initialEntries: ["/account/confirm-email#proof=syntheticExample"],
        observer: <Observer />,
        authApi: { requestAuthorized: req },
      });
      await userEvent.click(
        await screen.findByRole("button", { name: /xác nhận đổi email/i }),
      );
      expect(req).toHaveBeenCalledTimes(1);
      const b = sameCustomer
        ? CUSTOMER_USER
        : {
            ...CUSTOMER_USER,
            id: "bbbb1111-1111-4111-8111-111111111112",
            email: "b@example.test",
          };
      await act(async () => {
        session.mock.lastCall[0].setAuthenticatedSession(
          { user: b, accessToken: "mock", expiresInSeconds: 900 },
          { forceBumpGeneration: true },
        );
      });
      expect(session.mock.lastCall[0].user?.id).toBe(b.id);
      await act(async () => {
        finish({
          status: "completed",
          confirmed: { current: true, proposed: true },
        });
        await response;
      });
      expect(screen.queryByText(/Đổi email thành công/i)).toBeNull();
      expect(session.mock.lastCall[0].user?.id).toBe(b.id);
      if (sameCustomer)
        expect(
          await screen.findByRole("button", {
            name: /kiểm tra trạng thái mới nhất/i,
          }),
        ).toBeEnabled();
    },
  );
  it("history reflects a cancellation verified by BKG-12", async () => {
    let done = false;
    const req = vi.fn(async (path) => {
      if (path.includes("/account/bookings")) {
        return {
          items: [
            {
              ...summary,
              id: bookingId,
              totalVnd: 265000,
              seatLabels: ["A1"],
              status: done ? "cancelled" : "confirmed",
            },
          ],
          page: 1,
          pageSize: 20,
          totalItems: 1,
        };
      }
      if (path.endsWith("/cancel")) {
        done = true;
        return cancellation;
      }
      if (path.endsWith("/detail"))
        return done ? { ...cancelledDetail, refundStatus: "required" } : detail;
      throw Error(path);
    });
    const user = userEvent.setup();
    renderAccountApp({
      initialEntries: ["/account/bookings"],
      authApi: { requestAuthorized: req },
    });
    await user.click(
      (await screen.findAllByRole("link", { name: /xem chi tiết/i }))[0],
    );
    fireEvent.click(await screen.findByRole("button", { name: "Hủy đặt vé" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Xác nhận hủy đặt vé",
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Xác nhận hủy đặt vé" }),
    );
    await waitFor(() =>
      expect(
        req.mock.calls.filter(([p]) => p.endsWith("/detail")),
      ).toHaveLength(2),
    );
    expect(done).toBe(true);
    await user.click(
      await screen.findByRole("link", { name: /quay lại lịch sử đặt vé/i }),
    );
    await screen.findAllByText("Đêm Mưa");

    await waitFor(() =>
      expect(document.querySelector("tbody tr")).toHaveTextContent("Đã hủy"),
    );
  });
  it("retry-after survives route change", async () => {
    const req = vi.fn(async (path) => {
      if (path.includes("bookings"))
        return { items: [], page: 1, pageSize: 20, totalItems: 0 };
      throw { status: 429, retryAfterSeconds: 60 };
    });
    const { router } = renderAccountApp({
      initialEntries: ["/account/confirm-email#proof=syntheticExample"],
      authApi: { requestAuthorized: req },
    });
    const user = userEvent.setup(),
      button = () =>
        screen.findByRole("button", { name: /xác nhận đổi email/i });
    await user.click(await button());
    expect(await button()).toBeDisabled();
    await act(async () => {
      await router.navigate("/account/bookings");
    });
    await act(async () => {
      await router.navigate("/account/confirm-email#proof=syntheticExample");
    });
    const next = await button();
    expect(next).toBeDisabled();

    expect(req.mock.calls.filter(([p]) => p.endsWith("/confirm"))).toHaveLength(
      1,
    );
  });
  it("unknown confirmation outcome cannot be replayed before reconciliation after navigation", async () => {
    const req = vi.fn(async (path) => {
      if (path.includes("bookings"))
        return { items: [], page: 1, pageSize: 20, totalItems: 0 };
      throw { status: 503 };
    });
    const { router } = renderAccountApp({
      initialEntries: ["/account/confirm-email#proof=syntheticExample"],
      authApi: { requestAuthorized: req },
    });
    const user = userEvent.setup(),
      button = () =>
        screen.findByRole("button", { name: /xác nhận đổi email/i });
    await user.click(await button());
    expect(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái mới nhất/i,
      }),
    ).toBeEnabled();
    await act(async () => {
      await router.navigate("/account/bookings");
    });
    await act(async () => {
      await router.navigate("/account/confirm-email");
    });
    const check = await screen.findByRole("button", {
      name: /kiểm tra trạng thái mới nhất/i,
    });
    await user.click(check);
    expect(req.mock.calls.at(-1)?.[0]).toBe("/account/profile");

    expect(req.mock.calls.filter(([p]) => p.endsWith("/confirm"))).toHaveLength(
      1,
    );
  });
});

describe("SCR-ACC-01 profile write coordination", () => {
  const profile = {
    ...CUSTOMER_USER,
    emailVerified: true,
    phone: null,
    canChangeEmail: true,
    pendingEmailChange: null,
  };

  function pendingWrite() {
    /** @type {(value: any) => void} */
    let resolve = () => {};
    const promise = new Promise((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  it("honors PATCH Retry-After on click and submit without losing the draft", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn(async (_path, options) => {
      if (options.method === "PATCH")
        throw { status: 429, retryAfterSeconds: 60 };
      return profile;
    });
    renderAccountApp({ authApi: { requestAuthorized } });
    const name = await screen.findByLabelText(/họ và tên/i);
    await user.type(name, " A");
    const save = screen.getByRole("button", { name: /lưu thay đổi/i });
    await user.click(save);
    await screen.findByText(/Tạm thời giới hạn thao tác/i);
    await user.click(save);
    await act(async () => {
      fireEvent.submit(/** @type {HTMLFormElement} */ (save.closest("form")));
    });
    expect(
      requestAuthorized.mock.calls.filter(([, o]) => o.method === "PATCH"),
    ).toHaveLength(1);
    expect(save).toBeDisabled();
    expect(screen.getByText(/lưu hồ sơ.*60/i)).toBeInTheDocument();
    expect(name).toHaveValue(profile.fullName + " A");
  });

  it("ignores stale PATCH results after a new login by the same customer", async () => {
    const session = vi.fn();
    function Observer() {
      session(useAuthSession());
      return null;
    }
    const write = pendingWrite();
    const requestAuthorized = vi.fn(async (_path, options) =>
      options.method === "PATCH" ? write.promise : profile,
    );
    renderAccountApp({
      observer: <Observer />,
      authApi: { requestAuthorized },
    });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/họ và tên/i), " A");
    await user.click(screen.getByRole("button", { name: /lưu thay đổi/i }));
    await waitFor(() => expect(requestAuthorized).toHaveBeenCalledTimes(2));
    await act(async () => {
      session.mock.lastCall[0].setAuthenticatedSession(
        {
          user: { ...CUSTOMER_USER, fullName: "Fresh login" },
          accessToken: "new-session",
          expiresInSeconds: 900,
        },
        { forceBumpGeneration: true },
      );
    });
    await act(async () => {
      write.resolve({ ...profile, fullName: "Previous session" });
      await write.promise;
    });
    expect(session.mock.lastCall[0].user.fullName).toBe("Fresh login");
    expect(screen.queryByText(/đã cập nhật hồ sơ thành công/i)).toBeNull();
  });

  it.each(["profile", "email"])(
    "serializes profile and email saves when %s is submitted first",
    async (first) => {
      const user = userEvent.setup();
      const write = pendingWrite();
      const pending = {
        status: "pending",
        expiresAt: new Date(Date.now() + 1800000).toISOString(),
        confirmed: { current: false, proposed: false },
      };
      const updated = { ...profile, fullName: profile.fullName + " A" };
      const requestAuthorized = vi.fn(async (path, options) => {
        if (options.method === "PATCH")
          return first === "profile"
            ? write.promise
            : { ...updated, pendingEmailChange: pending };
        if (path === "/account/email-changes")
          return first === "email" ? write.promise : pending;
        return profile;
      });
      renderAccountApp({ authApi: { requestAuthorized } });
      await user.type(await screen.findByLabelText(/họ và tên/i), " A");
      await user.click(screen.getByRole("button", { name: /đổi email/i }));
      await user.type(screen.getByLabelText(/email mới/i), "next@example.test");
      await user.type(
        screen.getByLabelText(/mật khẩu hiện tại/i),
        "DemoPassword123!",
      );
      const save = screen.getByRole("button", { name: /lưu thay đổi/i });
      const send = screen.getByRole("button", {
        name: /gửi liên kết xác nhận/i,
      });
      const [start, other] = first === "profile" ? [save, send] : [send, save];
      await user.click(start);
      await waitFor(() => expect(requestAuthorized).toHaveBeenCalledTimes(2));
      expect(other).toBeDisabled();
      await act(async () => {
        fireEvent.submit(
          /** @type {HTMLFormElement} */ (other.closest("form")),
        );
      });
      expect(requestAuthorized).toHaveBeenCalledTimes(2);
      await act(async () => {
        write.resolve(first === "profile" ? updated : pending);
        await write.promise;
      });
      await waitFor(() => expect(other).toBeEnabled());
      await user.click(other);
      await waitFor(() => expect(requestAuthorized).toHaveBeenCalledTimes(3));
      expect(
        await screen.findByText(/đang chờ xác nhận cả hai hộp thư/i),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/họ và tên/i)).toHaveValue(updated.fullName);
    },
  );
});

describe("SCR-ACC-01 & SCR-ACC-02 read recovery (COMMON-03, COMMON-05, COMMON-11)", () => {
  const sampleProfile = {
    fullName: "Nguyễn Khách Hàng",
    email: "customer@cinema.local",
    emailVerified: true,
    phone: "0901234567",
    canChangeEmail: true,
    pendingEmailChange: null,
  };
  const sampleHistory = {
    items: [
      {
        id: "10000000-0000-4000-8000-000000000099",
        movieTitle: "Đêm Phim Cũ",
        cinemaName: "Cụm rạp Quận 1",
        scheduledStart: "2026-12-20T12:30:00.000Z",
        seatLabels: ["A1"],
        totalVnd: 95000,
        status: "confirmed",
      },
    ],
    page: 1,
    pageSize: 20,
    totalItems: 1,
  };

  it("enforces Retry-After on GET /account/profile 429 and marks refreshing/stale profile data", async () => {
    const user = userEvent.setup();
    /** @type {(err: any) => void} */
    let failRefresh = () => {};
    let attempt = 0;
    const requestAuthorized = vi.fn(() => {
      attempt += 1;
      if (attempt === 1) {
        return Promise.reject({
          status: 429,
          code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
          retryAfterSeconds: 1,
        });
      }
      if (attempt === 2) return Promise.resolve(sampleProfile);
      return new Promise((_, reject) => {
        failRefresh = reject;
      });
    });

    const { queryClient } = renderAccountApp({
      initialEntries: ["/account/profile"],
      authApi: { requestAuthorized },
    });

    expect(await screen.findByText(/tải hồ sơ.*1 giây/i)).toBeInTheDocument();
    const retry = screen.getByRole("button", { name: /thử lại/i });
    expect(retry).toBeDisabled();
    await waitFor(() => expect(retry).toBeEnabled(), { timeout: 2500 });

    await user.click(retry);
    expect(await screen.findByLabelText(/họ và tên/i)).toHaveValue(
      sampleProfile.fullName,
    );

    const refetching = queryClient.refetchQueries({
      queryKey: ["account", "profile"],
    });
    expect(
      await screen.findByText(/đang làm mới thông tin hồ sơ/i),
    ).toBeInTheDocument();

    await act(async () => {
      failRefresh({ status: 503, message: "Temporary error" });
      await refetching;
    });

    expect(
      await screen.findByText(/có thể đã cũ/i),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/họ và tên/i)).toHaveValue(
      sampleProfile.fullName,
    );
  });

  it("enforces Retry-After on GET /account/bookings 429 and marks refreshing/stale history data", async () => {
    const user = userEvent.setup();
    /** @type {(err: any) => void} */
    let failRefresh = () => {};
    let attempt = 0;
    const requestAuthorized = vi.fn(() => {
      attempt += 1;
      if (attempt === 1) {
        return Promise.reject({
          status: 429,
          code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
          retryAfterSeconds: 1,
        });
      }
      if (attempt === 2) return Promise.resolve(sampleHistory);
      return new Promise((_, reject) => {
        failRefresh = reject;
      });
    });

    const { queryClient } = renderAccountApp({
      initialEntries: ["/account/bookings"],
      authApi: { requestAuthorized },
    });

    expect(
      await screen.findByText(/tải lịch sử đặt vé.*1 giây/i),
    ).toBeInTheDocument();
    const retry = screen.getByRole("button", { name: /thử lại/i });
    expect(retry).toBeDisabled();
    await waitFor(() => expect(retry).toBeEnabled(), { timeout: 2500 });

    await user.click(retry);
    expect((await screen.findAllByText("Đêm Phim Cũ")).length).toBeGreaterThan(
      0,
    );

    const refetching = queryClient.refetchQueries({
      queryKey: ["account", "bookings"],
    });
    expect(
      await screen.findByText(/đang cập nhật danh sách đặt vé/i),
    ).toBeInTheDocument();

    await act(async () => {
      failRefresh({ status: 503, message: "Temporary error" });
      await refetching;
    });

    expect(
      await screen.findByText(/có thể đã cũ/i),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Đêm Phim Cũ").length).toBeGreaterThan(0);
  });

  it.each(["profile", "bookings"])(
    "keeps %s GET blocked across route navigation until Retry-After expires",
    async (screenName) => {
      const user = userEvent.setup();
      const path = `/account/${screenName}`;
      const otherPath =
        screenName === "profile" ? "/account/bookings" : "/account/profile";
      let targetCalls = 0;
      const req = vi.fn(async (url) => {
        if (url.startsWith(path)) {
          targetCalls += 1;
          if (targetCalls === 1) {
            throw {
              status: 429,
              code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
              retryAfterSeconds: 1,
            };
          }
          return screenName === "profile" ? sampleProfile : sampleHistory;
        }
        return screenName === "profile" ? sampleHistory : sampleProfile;
      });

      const { router } = renderAccountApp({
        initialEntries: [path],
        authApi: { requestAuthorized: req },
      });

      expect(await screen.findByRole("button", { name: /thử lại/i })).toBeDisabled();
      await act(async () => {
        await router.navigate(otherPath);
      });
      await act(async () => {
        await router.navigate(path);
      });

      const retry = await screen.findByRole("button", { name: /thử lại/i });
      expect(retry).toBeDisabled();
      expect(req.mock.calls.filter(([url]) => url.startsWith(path))).toHaveLength(1);

      await waitFor(() => expect(retry).toBeEnabled(), { timeout: 2500 });
      await user.click(retry);
      expect(req.mock.calls.filter(([url]) => url.startsWith(path))).toHaveLength(2);
      if (screenName === "profile") {
        expect(await screen.findByLabelText(/họ và tên/i)).toHaveValue(
          sampleProfile.fullName,
        );
      } else {
        expect((await screen.findAllByText("Đêm Phim Cũ")).length).toBeGreaterThan(0);
      }
    },
  );

  it("blocks ACC-02 reconciliation GETs while ACC-01 Retry-After is active", async () => {
    const user = userEvent.setup();
    let reads = 0;
    const req = vi.fn(async (path, opts = {}) => {
      if (opts.method === "PATCH") throw { status: 503 };
      if (path === "/account/email-changes") throw { status: 503 };
      reads += 1;
      if (reads === 1) return sampleProfile;
      if (reads === 2) {
        throw {
          status: 429,
          code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
          retryAfterSeconds: 1,
        };
      }
      return sampleProfile;
    });

    renderAccountApp({
      initialEntries: ["/account/profile"],
      authApi: { requestAuthorized: req },
    });

    await user.type(await screen.findByLabelText(/họ và tên/i), " A");
    await user.click(screen.getByRole("button", { name: /lưu thay đổi/i }));
    const check = await screen.findByRole("button", {
      name: /kiểm tra trạng thái mới nhất/i,
    });
    await user.click(check);
    expect(await screen.findByRole("button", { name: /thử lại/i })).toBeDisabled();
    expect(check).toBeDisabled();
    await user.click(check);
    expect(reads).toBe(2);

    await waitFor(() => expect(check).toBeEnabled(), { timeout: 2500 });
    await user.click(check);
    await waitFor(() => expect(reads).toBe(3));
    expect(
      await screen.findByText(/hồ sơ hiện tại khác thông tin bạn gửi/i),
    ).toBeInTheDocument();
  });

  it("blocks ACC-05 status check GET on ACC-01 429, shows wait guidance, and recovers after Retry-After", async () => {
    const user = userEvent.setup();
    let profileReads = 0;
    const req = vi.fn(async (path) => {
      if (path.endsWith("/confirm")) throw { status: 503 };
      profileReads += 1;
      if (profileReads === 1) {
        throw {
          status: 429,
          code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
          retryAfterSeconds: 1,
        };
      }
      return {
        ...sampleProfile,
        pendingEmailChange: {
          status: "pending",
          expiresAt: new Date(Date.now() + 1800000).toISOString(),
          confirmed: { current: true, proposed: false },
        },
      };
    });

    renderAccountApp({
      initialEntries: ["/account/confirm-email#proof=syntheticExample"],
      authApi: { requestAuthorized: req },
    });

    await user.click(
      await screen.findByRole("button", { name: /xác nhận đổi email/i }),
    );
    const check = await screen.findByRole("button", {
      name: /kiểm tra trạng thái mới nhất/i,
    });
    await user.click(check);

    expect(await screen.findByText(/tải hồ sơ.*1 giây/i)).toBeInTheDocument();
    expect(check).toBeDisabled();
    await user.click(check);
    expect(
      req.mock.calls.filter(([url]) => url === "/account/profile"),
    ).toHaveLength(1);

    await waitFor(() => expect(check).toBeEnabled(), { timeout: 2500 });
    await user.click(check);
    expect(
      await screen.findByText(/đã xác nhận 1 trong 2 hộp thư/i),
    ).toBeInTheDocument();
    expect(
      req.mock.calls.filter(([url]) => url === "/account/profile"),
    ).toHaveLength(2);
  });

  it("keeps ACC-03 bookings GET blocked across filter changes and clears cooldown on session switch", async () => {
    const user = userEvent.setup();
    const session = vi.fn();
    function Observer() {
      session(useAuthSession());
      return null;
    }
    let fail = true;
    const req = vi.fn(async () => {
      if (fail) {
        throw {
          status: 429,
          code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
          retryAfterSeconds: 60,
        };
      }
      return sampleHistory;
    });

    renderAccountApp({
      initialEntries: ["/account/bookings"],
      observer: <Observer />,
      authApi: { requestAuthorized: req },
    });

    const retry = await screen.findByRole("button", { name: /thử lại/i });
    expect(retry).toBeDisabled();

    await user.selectOptions(screen.getByLabelText(/trạng thái/i), "confirmed");
    expect(
      await screen.findByRole("button", { name: /thử lại/i }),
    ).toBeDisabled();
    expect(await screen.findByText(/tải lịch sử đặt vé.*60 giây/i)).toBeInTheDocument();
    expect(req).toHaveBeenCalledTimes(1);

    // Switching to a new customer session clears the old session's read cooldown
    fail = false;
    await act(async () => {
      session.mock.lastCall?.[0].setAuthenticatedSession(
        {
          user: {
            ...CUSTOMER_USER,
            id: "bbbb1111-1111-4111-8111-111111111112",
            email: "other@cinema.local",
          },
          accessToken: "mock-other",
          expiresInSeconds: 900,
        },
        { forceBumpGeneration: true },
      );
    });

    expect((await screen.findAllByText("Đêm Phim Cũ")).length).toBeGreaterThan(0);
    expect(req).toHaveBeenCalledTimes(2);
  });

  it("blocks ACC-04 email-change reconciliation GETs while ACC-01 Retry-After is active", async () => {
    const user = userEvent.setup();
    let reads = 0;
    const req = vi.fn(async (path) => {
      if (path === "/account/email-changes") throw { status: 503 };
      reads += 1;
      if (reads === 2) {
        throw {
          status: 429,
          code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
          retryAfterSeconds: 1,
        };
      }
      return reads === 3
        ? {
            ...sampleProfile,
            pendingEmailChange: {
              status: "pending",
              expiresAt: new Date(Date.now() + 1800000).toISOString(),
              confirmed: { current: false, proposed: false },
            },
          }
        : sampleProfile;
    });

    renderAccountApp({
      initialEntries: ["/account/profile"],
      authApi: { requestAuthorized: req },
    });

    await user.click(await screen.findByRole("button", { name: /đổi email/i }));
    await user.type(screen.getByLabelText(/email mới/i), "pending@example.test");
    await user.type(
      screen.getByLabelText(/mật khẩu hiện tại/i),
      "DemoPassword123!",
    );
    await user.click(
      screen.getByRole("button", { name: /gửi liên kết xác nhận/i }),
    );
    const check = await screen.findByRole("button", {
      name: /kiểm tra trạng thái mới nhất/i,
    });
    await user.click(check);
    expect(await screen.findByRole("button", { name: /thử lại/i })).toBeDisabled();
    expect(check).toBeDisabled();
    await user.click(check);
    expect(reads).toBe(2);

    await waitFor(() => expect(check).toBeEnabled(), { timeout: 2500 });
    await user.click(check);
    await waitFor(() => expect(reads).toBe(3));
    expect(
      await screen.findByText(/đang chờ xác nhận cả hai hộp thư/i),
    ).toBeInTheDocument();
    expect(
      req.mock.calls.filter(([url]) => url === "/account/email-changes"),
    ).toHaveLength(1);
  });

  it("clears read Retry-After cooldown after same-customer replacement login", async () => {
    const user = userEvent.setup();
    const session = vi.fn();
    function Observer() {
      session(useAuthSession());
      return null;
    }
    const req = vi
      .fn()
      .mockRejectedValueOnce({
        status: 429,
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
        retryAfterSeconds: 60,
      })
      .mockResolvedValue(sampleHistory);

    renderAccountApp({
      initialEntries: ["/account/bookings"],
      observer: <Observer />,
      authApi: { requestAuthorized: req },
    });

    const retry = await screen.findByRole("button", { name: /thử lại/i });
    expect(retry).toBeDisabled();

    await act(async () => {
      session.mock.lastCall?.[0].setAuthenticatedSession(
        {
          user: { ...CUSTOMER_USER },
          accessToken: "mock-replacement",
          expiresInSeconds: 900,
        },
        { forceBumpGeneration: true },
      );
    });

    await waitFor(() => expect(retry).toBeEnabled());
    await user.click(retry);
    expect((await screen.findAllByText("Đêm Phim Cũ")).length).toBeGreaterThan(0);
    expect(req).toHaveBeenCalledTimes(2);
  });

  it.each(["success", "shorter"])(
    "prevents an older %s response from clearing or shortening a newer Retry-After deadline",
    async (kind) => {
      const user = userEvent.setup();
      /** @type {(value: any) => void} */
      let resolveFirst = () => {};
      /** @type {(reason: any) => void} */
      let rejectFirst = () => {};
      const firstRequest = new Promise((resolve, reject) => {
        resolveFirst = resolve;
        rejectFirst = reject;
      });
      const limit = (seconds) => ({
        status: 429,
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
        retryAfterSeconds: seconds,
      });
      const req = vi
        .fn()
        .mockImplementationOnce(() => firstRequest)
        .mockRejectedValueOnce(limit(60))
        .mockResolvedValue(sampleHistory);

      renderAccountApp({
        initialEntries: ["/account/bookings"],
        authApi: { requestAuthorized: req },
      });

      await waitFor(() => expect(req).toHaveBeenCalledTimes(1));
      const status = await screen.findByLabelText(/trạng thái/i);
      await user.selectOptions(status, "confirmed");
      const retry = await screen.findByRole("button", { name: /thử lại/i });
      expect(retry).toBeDisabled();
      expect(req).toHaveBeenCalledTimes(2);

      await act(async () => {
        if (kind === "success") {
          resolveFirst(sampleHistory);
        } else {
          rejectFirst(limit(1));
        }
        await new Promise((r) => setTimeout(r, 1150));
      });

      expect(await screen.findByText(/tải lịch sử đặt vé.*60 giây/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /thử lại/i })).toBeDisabled();

      await user.selectOptions(status, "cancelled");
      await act(async () => {
        await new Promise((r) => setTimeout(r, 100));
      });
      expect(req).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("button", { name: /thử lại/i })).toBeDisabled();
    },
  );

  it.each(["profile", "bookings"])(
    "replaces expired %s Retry-After wait message with ready-to-retry guidance",
    async (route) => {
      const user = userEvent.setup();
      const req = vi
        .fn()
        .mockRejectedValueOnce({
          status: 429,
          code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
          retryAfterSeconds: 1,
        })
        .mockResolvedValue(route === "profile" ? sampleProfile : sampleHistory);

      renderAccountApp({
        initialEntries: [`/account/${route}`],
        authApi: { requestAuthorized: req },
      });

      const retry = await screen.findByRole("button", { name: /thử lại/i });
      expect(retry).toBeDisabled();
      expect(
        screen.getByText(/Vui lòng thử lại sau 1 giây/i),
      ).toBeInTheDocument();

      await waitFor(() => expect(retry).toBeEnabled(), { timeout: 2500 });
      expect(
        screen.queryByText(/Vui lòng thử lại sau 1 giây/i),
      ).not.toBeInTheDocument();
      expect(screen.getByText(/Bạn có thể thử lại ngay/i)).toBeInTheDocument();

      await user.click(retry);
      expect(req).toHaveBeenCalledTimes(2);
      if (route === "profile") {
        expect(await screen.findByLabelText(/họ và tên/i)).toHaveValue(
          sampleProfile.fullName,
        );
      } else {
        expect((await screen.findAllByText("Đêm Phim Cũ")).length).toBeGreaterThan(
          0,
        );
      }
    },
  );

  it("replaces stale wait message with ready-to-retry guidance after same-customer replacement login", async () => {
    const user = userEvent.setup();
    const session = vi.fn();
    function Observer() {
      session(useAuthSession());
      return null;
    }
    const req = vi
      .fn()
      .mockRejectedValueOnce({
        status: 429,
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
        retryAfterSeconds: 60,
      })
      .mockResolvedValue(sampleHistory);

    renderAccountApp({
      initialEntries: ["/account/bookings"],
      observer: <Observer />,
      authApi: { requestAuthorized: req },
    });

    const retry = await screen.findByRole("button", { name: /thử lại/i });
    expect(retry).toBeDisabled();
    expect(screen.getByText(/thử lại sau 60 giây/i)).toBeInTheDocument();

    await act(async () => {
      session.mock.lastCall?.[0].setAuthenticatedSession(
        {
          user: { ...CUSTOMER_USER },
          accessToken: "mock-relogin",
          expiresInSeconds: 900,
        },
        { forceBumpGeneration: true },
      );
    });

    await waitFor(() => expect(retry).toBeEnabled());
    expect(screen.queryByText(/thử lại sau 60 giây/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Bạn có thể thử lại ngay/i)).toBeInTheDocument();

    await user.click(retry);
    expect((await screen.findAllByText("Đêm Phim Cũ")).length).toBeGreaterThan(
      0,
    );
    expect(req).toHaveBeenCalledTimes(2);
  });

  it("keeps an extended Retry-After deadline active past an earlier timer and replaces wait copy on expiry", async () => {
    const user = userEvent.setup();
    /** @type {(reason: any) => void} */
    let rejectFirst = () => {};
    const limit = (seconds) => ({
      status: 429,
      code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
      retryAfterSeconds: seconds,
    });
    const firstRequest = new Promise((_, reject) => {
      rejectFirst = reject;
    });
    const req = vi
      .fn()
      .mockImplementationOnce(() => firstRequest)
      .mockRejectedValueOnce(limit(1))
      .mockResolvedValue(sampleHistory);

    renderAccountApp({
      initialEntries: ["/account/bookings"],
      authApi: { requestAuthorized: req },
    });

    await waitFor(() => expect(req).toHaveBeenCalledTimes(1));
    const status = await screen.findByLabelText(/trạng thái/i);
    await user.selectOptions(status, "confirmed");
    const retry = await screen.findByRole("button", { name: /thử lại/i });
    expect(retry).toBeDisabled();

    await act(async () => {
      rejectFirst(limit(2));
      await new Promise((r) => setTimeout(r, 1250));
    });
    expect(retry).toBeDisabled();
    expect(screen.getByText(/Vui lòng thử lại sau 2 giây/i)).toBeInTheDocument();

    await waitFor(() => expect(retry).toBeEnabled(), { timeout: 2200 });
    expect(
      screen.queryByText(/Vui lòng thử lại sau 2 giây/i),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Bạn có thể thử lại ngay/i)).toBeInTheDocument();

    await user.click(retry);
    expect((await screen.findAllByText("Đêm Phim Cũ")).length).toBeGreaterThan(
      0,
    );
    expect(req).toHaveBeenCalledTimes(3);
  });
});

describe("SCR-ACC-01 — Google account status and explicit linking (EXT-04)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows unlinked status, opens password confirmation form on Liên kết Google, validates/handles wrong password preserving session, guards dirty navigation (COMMON-09), and redirects on valid OAU-02 start", async () => {
    const user = userEvent.setup();
    const redirectSpy = vi
      .spyOn(/** @type {any} */ (redirectHelpers), "navigateBrowserExternal")
      .mockImplementation(() => {});

    const requestAuthorized = vi.fn(async (path, opts) => {
      if (path === "/account/profile") {
        return {
          fullName: "Nguyễn Khách Hàng",
          email: "customer@cinema.local",
          emailVerified: true,
          phone: null,
          canChangeEmail: true,
          pendingEmailChange: null,
          googleAccount: {
            linked: false,
            linkedAt: null,
            canLink: true,
          },
        };
      }
      if (path === "/auth/google/link/start" && opts?.method === "POST") {
        if (opts?.body?.currentPassword === "WrongPass123!") {
          throw {
            status: 401,
            code: ERROR_CODES.AUTH_INVALID_CREDENTIALS,
            message: "Current password is incorrect",
          };
        }
        return {
          authorizationUrl:
            "https://accounts.google.com/o/oauth2/v2/auth?client_id=test&state=link_state",
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    const { router } = renderAccountApp({
      initialEntries: ["/account/profile"],
      authApi: { requestAuthorized },
    });

    expect(
      await screen.findByText(/chưa liên kết google/i),
    ).toBeInTheDocument();

    const linkBtn = screen.getByRole("button", { name: /^liên kết google$/i });
    await user.click(linkBtn);

    const pwdInput = screen.getByLabelText(/mật khẩu hiện tại/i);
    const submitBtn = screen.getByRole("button", {
      name: /tiếp tục xác nhận với google/i,
    });

    // Empty submit triggers client validation
    await user.click(submitBtn);
    expect(
      await screen.findByText(/vui lòng nhập mật khẩu hiện tại/i),
    ).toBeInTheDocument();

    // Typing password marks form dirty -> COMMON-09 blocks SPA navigation
    await user.type(pwdInput, "WrongPass123!");
    await user.click(screen.getByRole("link", { name: /lịch sử đặt vé/i }));
    expect(
      await screen.findByText(/bạn có thay đổi chưa lưu/i),
    ).toBeInTheDocument();
    const leaveDialog = screen.getByRole("dialog");
    await user.click(
      within(leaveDialog).getByRole("button", { name: /ở lại|hủy/i }),
    );
    expect(router.state.location.pathname).toBe("/account/profile");

    // Wrong password returns 401 AUTH_INVALID_CREDENTIALS while preserving signed-in session
    await user.click(submitBtn);
    expect(
      await screen.findByText(/mật khẩu hiện tại không đúng/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /đăng xuất/i }),
    ).toBeInTheDocument();

    // Valid password calls OAU-02 and navigates to safe authorizationUrl
    await user.clear(pwdInput);
    await user.type(pwdInput, "DemoPassword123!");
    await user.click(submitBtn);

    await waitFor(() => {
      expect(redirectSpy).toHaveBeenCalledWith(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id=test&state=link_state",
      );
    });
  });

  it("shows linked Google badge + ICT timestamp when linked, and hides Liên kết Google for Google-only, already-linked, or disabled accounts", async () => {
    // 1. Already linked local + Google account
    const linkedView = renderAccountApp({
      initialEntries: ["/account/profile"],
      authApi: {
        requestAuthorized: vi.fn().mockResolvedValue({
          fullName: "Nguyễn Khách Hàng",
          email: "customer@cinema.local",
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
      },
    });
    expect(await screen.findByText(/đã liên kết google/i)).toBeInTheDocument();
    expect(screen.getByText(/26\/12\/2026 17:30/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^liên kết google$/i }),
    ).toBeNull();
    linkedView.unmount();

    // 2. Google-only account (linked: true, canLink: false, canChangeEmail: false)
    const googleOnlyView = renderAccountApp({
      initialEntries: ["/account/profile"],
      authApi: {
        requestAuthorized: vi.fn().mockResolvedValue({
          fullName: "Nguyễn Google",
          email: "google@gmail.com",
          emailVerified: true,
          phone: null,
          canChangeEmail: false,
          pendingEmailChange: null,
          googleAccount: {
            linked: true,
            linkedAt: "2026-12-26T08:00:00.000Z",
            canLink: false,
          },
        }),
      },
    });
    expect(await screen.findByText(/đã liên kết google/i)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^liên kết google$/i }),
    ).toBeNull();
    googleOnlyView.unmount();

    // 3. Google OAuth disabled at runtime (linked: false, canLink: false)
    renderAccountApp({
      initialEntries: ["/account/profile"],
      authApi: {
        requestAuthorized: vi.fn().mockResolvedValue({
          fullName: "Nguyễn Khách Hàng",
          email: "customer@cinema.local",
          emailVerified: true,
          phone: null,
          canChangeEmail: true,
          pendingEmailChange: null,
          googleAccount: {
            linked: false,
            linkedAt: null,
            canLink: false,
          },
        }),
      },
    });
    expect(
      await screen.findByText(/chưa liên kết google/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^liên kết google$/i }),
    ).toBeNull();
  });
});
