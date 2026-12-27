import { onlineManager, QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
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
 *   bookingDetailRoute?: import("react-router").NonIndexRouteObject,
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
  bookingDetailRoute,
} = {}) {
  const routes = createAppRoutes({ extraRoutes, bookingDetailRoute });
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

describe("Payment checkout route entry", () => {
  const id = "00000000-0000-4000-8000-000000000006";
  const base = "/checkout/" + id;
  const bookingPath = "/bookings/" + id;

  function lockedBooking() {
    return {
      id, status: "pending", checkoutLocked: true, reviewStatus: "locked",
      serverTime: "2026-12-22T12:00:00Z", holdExpiresAt: "2026-12-22T12:10:00Z",
      showtime: { id, movieTitle: "Mai", cinema: { name: "Rạp Q1" }, roomName: "Phòng 01",
        scheduledStart: "2026-12-22T13:00:00Z", bookable: true, format: "2d" },
      seatLabels: ["C5"], contact: { fullName: "An", email: "an@example.test" },
      concessions: [], unavailableComboIds: [], allowedPaymentModes: ["simulated"],
      latestAttempt: null, canStartNewAttempt: true, compensations: [],
      quote: { seats: [], concessions: [], seatSubtotalVnd: 95000, concessionSubtotalVnd: 0,
        totalVnd: 95000, reviewVersion: "locked" },
    };
  }

  it("opens payment from locked Customer review and Back does not submit", async () => {
    const requestAuthorized = vi.fn().mockImplementation(async (path) =>
      path === bookingPath ? lockedBooking() : { items: [] },
    );
    const { router } = renderApp({
      initialEntries: [base + "/review"],
      initialAuthState: authedState(DEMO_USERS.customer),
      authApi: { requestAuthorized },
    });
    await userEvent.click(await screen.findByRole("link", { name: "Tiếp tục thanh toán" }));
    expect(await screen.findByRole("heading", { name: "Xác nhận thanh toán đơn đặt vé" })).toBeVisible();
    expect(requestAuthorized).toHaveBeenCalledWith(bookingPath, expect.anything(), "in-memory-jwt");
    await act(() => router.navigate(-1));
    expect(await screen.findByRole("link", { name: "Tiếp tục thanh toán" })).toBeVisible();
    expect(requestAuthorized.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
  });

  it("loads a direct Guest result with the existing checkout requester", async () => {
    const requestAuthorized = vi.fn().mockResolvedValue(lockedBooking());
    renderApp({ initialEntries: [base + "/result"], authApi: { requestAuthorized } });
    expect(await screen.findByRole("heading", { name: "Kết quả đặt vé" })).toBeVisible();
    expect(requestAuthorized).toHaveBeenCalledWith(bookingPath, expect.anything(), null);
  });

  it.each([401, 404])("sends a Guest with a %s booking response to lookup", async (status) => {
    const { router } = renderApp({
      initialEntries: [base + "/payment"],
      authApi: { requestAuthorized: vi.fn().mockRejectedValue({ status }) },
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/booking-lookup"));
    expect(screen.queryByText("an@example.test")).toBeNull();
  });

  it("sends staff to forbidden before making a booking read", async () => {
    const { router, mockApi } = renderApp({
      initialEntries: [base + "/result"], initialAuthState: authedState(DEMO_USERS.staff),
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/forbidden"));
    expect(mockApi.requestAuthorized).not.toHaveBeenCalled();
  });

  it("discards a Guest booking result that arrives after navigation", async () => {
    /** @type {(value: ReturnType<typeof lockedBooking>) => void} */
    let resolveRead;
    const read = new Promise((resolve) => { resolveRead = resolve; });
    const requestAuthorized = vi.fn().mockReturnValue(read);
    const { router } = renderApp({ initialEntries: [base + "/payment"], authApi: { requestAuthorized } });
    await waitFor(() => expect(requestAuthorized).toHaveBeenCalledWith(bookingPath, expect.anything(), null));
    await act(() => router.navigate("/booking-lookup"));
    await act(async () => resolveRead(lockedBooking()));
    expect(router.state.location.pathname).toBe("/booking-lookup");
    expect(screen.queryByText("an@example.test")).toBeNull();
  });

  it("drops Customer payment data when the actor signs out", async () => {
    const requestAuthorized = vi.fn().mockResolvedValue(lockedBooking());
    const { queryClient } = renderApp({
      initialEntries: [base + "/payment"],
      initialAuthState: authedState(DEMO_USERS.customer),
      authApi: { requestAuthorized },
    });
    const heading = await screen.findByRole("heading", { name: "Xác nhận thanh toán đơn đặt vé" });
    const nav = screen.getByRole("navigation", { name: /điều hướng chính/i });
    await userEvent.click(within(nav).getByRole("button", { name: "Đăng xuất" }));
    await waitFor(() => expect(heading).not.toBeInTheDocument());
    expect(queryClient.getQueryData(["checkout", DEMO_USERS.customer.id, id])).toBeUndefined();
  });

  it("locked payment screen displays the server total, original deadline and recipient", async () => {
    renderApp({
      initialEntries: [base + "/payment"],
      authApi: { requestAuthorized: vi.fn().mockImplementation(async () => lockedBooking()) },
    });
    expect(await screen.findByRole("button", { name: "Thanh toán" })).toBeEnabled();
    expect(screen.getAllByText(/95\.000/).length).toBeGreaterThan(0);
    expect(screen.getByText(/an@example\.test/)).toBeVisible();
    expect(screen.getByText(/không gia hạn khi tải lại/i)).toBeVisible();
    expect(screen.getByText(/thanh toán giả lập/i)).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it.each(["quote", "mode", "cutoff"])("locked payment screen blocks unavailable %s", async (reason) => {
    const original = lockedBooking();
    const booking = {
      ...original,
      ...(reason === "quote" ? { quote: null } : {}),
      ...(reason === "mode" ? { allowedPaymentModes: [] } : {}),
      ...(reason === "cutoff" ? { holdExpiresAt: original.serverTime } : {}),
    };
    const requestAuthorized = vi.fn().mockResolvedValue(booking);
    renderApp({ initialEntries: [base + "/payment"], authApi: { requestAuthorized } });
    expect(await screen.findByRole("button", { name: "Thanh toán" })).toBeDisabled();
    expect(requestAuthorized.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
  });

  it("locked payment screen suppresses the action when the browser goes offline", async () => {
    const requestAuthorized = vi.fn().mockResolvedValue(lockedBooking());
    renderApp({ initialEntries: [base + "/payment"], authApi: { requestAuthorized } });
    const button = await screen.findByRole("button", { name: "Thanh toán" });
    try {
      act(() => onlineManager.setOnline(false));
      expect(button).toBeDisabled();
      expect(screen.getByText("Không có kết nối mạng.")).toBeVisible();
      await userEvent.click(button);
      expect(requestAuthorized.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
    } finally {
      act(() => onlineManager.setOnline(true));
    }
  });

  it("payment initiation uses a single simulated POST for rapid clicks", async () => {
    const booking = lockedBooking();
    const requestAuthorized = vi.fn(async (_path, options) => {
      if (options?.method !== "POST") return booking;
      return { id: "attempt-1", bookingId: id };
    });
    const { router } = renderApp({ initialEntries: [base + "/payment"], authApi: { requestAuthorized } });
    await userEvent.dblClick(await screen.findByRole("button", { name: "Thanh toán" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(base + "/result"));
    const posts = requestAuthorized.mock.calls.filter(([, options]) => options?.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0][0]).toBe(bookingPath + "/payment-attempts");
    expect(posts[0][1]).toMatchObject({
      body: { mode: "simulated" }, idempotencyKey: expect.stringMatching(/^[\w-]{16,128}$/),
    });
  });

  it("payment initiation uses the authenticated requester for the Customer owner", async () => {
    const booking = { ...lockedBooking(), id: "00000000-0000-4000-8000-000000000041" };
    const requestAuthorized = vi.fn(async (_path, options) => {
      if (options?.method !== "POST") return booking;
      return { id: "customer-attempt", bookingId: booking.id };
    });
    const path = "/checkout/" + booking.id;
    const { router } = renderApp({
      initialEntries: [path + "/payment"], initialAuthState: authedState(DEMO_USERS.customer),
      authApi: { requestAuthorized },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Thanh toán" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(path + "/result"));
    expect(requestAuthorized).toHaveBeenCalledWith(
      "/bookings/" + booking.id + "/payment-attempts",
      expect.objectContaining({ method: "POST", body: { mode: "simulated" } }),
      "in-memory-jwt",
    );
  });

  it("payment initiation reads first and explicitly replays the same key after a lost response", async () => {
    const booking = lockedBooking();
    let sendCount = 0;
    const requestAuthorized = vi.fn(async (_path, options) => {
      if (options?.method !== "POST") return booking;
      if (++sendCount === 1) throw new Error("timeout");
      return { id: "attempt-1", bookingId: id };
    });
    renderApp({ initialEntries: [base + "/payment"], authApi: { requestAuthorized } });
    const pay = await screen.findByRole("button", { name: "Thanh toán" });
    pay.focus();
    await userEvent.keyboard("{Enter}");
    const replay = await screen.findByRole("button", { name: "Gửi lại yêu cầu thanh toán" });
    expect(sendCount).toBe(1);
    expect(requestAuthorized.mock.calls.at(-1)?.[1]?.method).not.toBe("POST");
    await userEvent.click(replay);
    const posts = requestAuthorized.mock.calls.filter(([, options]) => options?.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[1][1].idempotencyKey).toBe(posts[0][1].idempotencyKey);
  });

  it("payment initiation follows the durable attempt when Core rejects a concurrent submission", async () => {
    const booking = lockedBooking();
    const attempt = { id: "attempt-1", status: "pending", confirmation: "pending" };
    const requestAuthorized = vi.fn(async (path, options) => {
      if (path.endsWith("/attempt-1")) return attempt;
      if (options?.method === "POST") {
        Object.assign(booking, { latestAttempt: attempt, canStartNewAttempt: false });
        throw Object.assign(new Error("conflict"), { status: 409, code: "PAYMENT_IN_PROGRESS" });
      }
      return booking;
    });
    renderApp({ initialEntries: [base + "/payment"], authApi: { requestAuthorized } });
    await userEvent.click(await screen.findByRole("button", { name: "Thanh toán" }));
    expect(await screen.findByText("Đang xác minh thanh toán")).toBeVisible();
    expect(requestAuthorized.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
  });

  it("payment initiation honors Core Retry-After", async () => {
    const booking = { ...lockedBooking(), id: "00000000-0000-4000-8000-000000000038" };
    const requestAuthorized = vi.fn(async (_path, options) => {
      if (options?.method === "POST") throw Object.assign(new Error("throttled"), { status: 429, retryAfterSeconds: 15 });
      return booking;
    });
    renderApp({ initialEntries: ["/checkout/" + booking.id + "/payment"], authApi: { requestAuthorized } });
    await userEvent.click(await screen.findByRole("button", { name: "Thanh toán" }));
    expect(await screen.findByText(/15 giây/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Gửi lại yêu cầu thanh toán" })).toBeDisabled();
  });

  it("payment initiation shows validation rejection without starting another request", async () => {
    const booking = { ...lockedBooking(), id: "00000000-0000-4000-8000-000000000042" };
    const requestAuthorized = vi.fn(async (_path, options) => {
      if (options?.method === "POST") {
        throw Object.assign(new Error("validation"), { status: 422, code: "VALIDATION_ERROR" });
      }
      return booking;
    });
    renderApp({ initialEntries: ["/checkout/" + booking.id + "/payment"], authApi: { requestAuthorized } });
    await userEvent.click(await screen.findByRole("button", { name: "Thanh toán" }));
    expect(await screen.findByText(/Core chưa chấp nhận yêu cầu/)).toBeVisible();
    expect(requestAuthorized.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
  });

  it("payment initiation retains the key across reload when Core shows an older failed attempt", async () => {
    const booking = {
      ...lockedBooking(), id: "00000000-0000-4000-8000-000000000039",
      latestAttempt: { id: "older", status: "failed", confirmation: "not_applicable" },
    };
    let calls = 0;
    const requestAuthorized = vi.fn(async (_path, options) => {
      if (options?.method !== "POST") return booking;
      if (++calls === 1) throw new Error("timeout");
      return { id: "newer", bookingId: booking.id };
    });
    const options = { initialEntries: ["/checkout/" + booking.id + "/payment"], authApi: { requestAuthorized } };
    const first = renderApp(options);
    await userEvent.click(await screen.findByRole("button", { name: "Thanh toán" }));
    expect(await screen.findByText("Đang xác minh yêu cầu thanh toán.")).toBeVisible();
    first.router.dispose();
    first.unmount();
    const { router } = renderApp(options);
    await userEvent.click(await screen.findByRole("button", { name: "Gửi lại yêu cầu thanh toán" }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/result$/));
    const posts = requestAuthorized.mock.calls.filter(([, opts]) => opts?.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[0][1].idempotencyKey).toBe(posts[1][1].idempotencyKey);
  });

  it("payment initiation retains the key in memory if tab storage is unavailable", async () => {
    const booking = { ...lockedBooking(), id: "00000000-0000-4000-8000-000000000040" };
    const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage unavailable", "SecurityError");
    });
    let calls = 0;
    const requestAuthorized = vi.fn(async (_path, options) => {
      if (options?.method !== "POST") return booking;
      if (++calls === 1) throw new Error("timeout");
      return { id: "replayed", bookingId: booking.id };
    });
    try {
      const path = "/checkout/" + booking.id;
      const { router } = renderApp({ initialEntries: [path + "/payment"], authApi: { requestAuthorized } });
      await userEvent.click(await screen.findByRole("button", { name: "Thanh toán" }));
      expect(await screen.findByText("Đang xác minh yêu cầu thanh toán.")).toBeVisible();
      await act(() => router.navigate(path + "/result"));
      await act(() => router.navigate(path + "/payment"));
      await userEvent.click(await screen.findByRole("button", { name: "Gửi lại yêu cầu thanh toán" }));
      await waitFor(() => expect(router.state.location.pathname).toBe(path + "/result"));
      const posts = requestAuthorized.mock.calls.filter(([, opts]) => opts?.method === "POST");
      expect(posts).toHaveLength(2);
      expect(posts[0][1].idempotencyKey).toBe(posts[1][1].idempotencyKey);
    } finally {
      storage.mockRestore();
    }
  });

  it("verified result reads the server attempt and a fresh booking before labelling success", async () => {
    const booking = {
      ...lockedBooking(), canStartNewAttempt: false,
      latestAttempt: { id: "attempt-1", status: "succeeded", confirmation: "pending" },
    };
    const requestAuthorized = vi.fn(async (path) => path === bookingPath ? booking : booking.latestAttempt);
    renderApp({ initialEntries: [base + "/result?success=true"], authApi: { requestAuthorized } });
    expect(await screen.findByText("Đang xác minh đặt chỗ")).toBeVisible();
    expect(screen.queryByText("Đặt vé thành công")).toBeNull();
    expect(requestAuthorized.mock.calls.map(([path]) => path)).toEqual([
      bookingPath, bookingPath + "/payment-attempts/attempt-1", bookingPath,
    ]);
  });

  it("verified result keeps reversal separate from Core-approved retry", async () => {
    const booking = {
      ...lockedBooking(), latestAttempt: { id: "attempt-1", status: "succeeded", confirmation: "unusable" },
      compensations: [{ attemptId: "attempt-1", kind: "reversal", amountVnd: 95000, status: "required" }],
    };
    const requestAuthorized = vi.fn(async (path) => path === bookingPath ? booking : booking.latestAttempt);
    renderApp({ initialEntries: [base + "/result"], authApi: { requestAuthorized } });
    expect(await screen.findByText(/đang chờ hoàn tất/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Thử thanh toán lại" })).toHaveAttribute("href", base + "/payment");
  });

  it("verified result discards a late attempt read after leaving checkout", async () => {
    const booking = {
      ...lockedBooking(), canStartNewAttempt: false,
      latestAttempt: { id: "attempt-1", status: "pending", confirmation: "pending" },
    };
    /** @type {(value: any) => void} */
    let resolveAttempt;
    const attempt = new Promise((resolve) => { resolveAttempt = resolve; });
    const requestAuthorized = vi.fn(async (path, options) => {
      if (path === bookingPath) return booking;
      expect(options.signal).toBeInstanceOf(AbortSignal);
      return attempt;
    });
    const { router } = renderApp({ initialEntries: [base + "/result"], authApi: { requestAuthorized } });
    await waitFor(() => expect(requestAuthorized).toHaveBeenCalledTimes(2));
    const attemptSignal = requestAuthorized.mock.calls[1][1].signal;
    await act(() => router.navigate("/booking-lookup"));
    expect(attemptSignal.aborted).toBe(true);
    await act(async () => resolveAttempt({ id: "attempt-1", status: "succeeded", confirmation: "accepted" }));
    expect(router.state.location.pathname).toBe("/booking-lookup");
    expect(requestAuthorized).toHaveBeenCalledTimes(2);
  });

  it("verified result from a confirmed contract fixture keeps issued tickets separate from email failure", async () => {
    const booking = {
      ...lockedBooking(), status: "confirmed", canStartNewAttempt: false,
      latestAttempt: { id: "attempt-1", status: "succeeded", confirmation: "accepted" },
      tickets: { available: true, count: 1, emailStatus: "failed" },
    };
    renderApp({
      initialEntries: [base + "/result"],
      authApi: { requestAuthorized: vi.fn(async (path) => path === bookingPath ? booking : booking.latestAttempt) },
    });
    expect(await screen.findByRole("heading", { name: "Đặt vé thành công" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Xem vé điện tử & Mã QR" })).toHaveAttribute("href", bookingPath);
    expect(screen.getByText("Đã phát hành (xem mã QR chi tiết tại trang Vé điện tử)")).toBeVisible();
    expect(screen.getByText("Gửi email thất bại")).toBeVisible();
    expect(screen.getByText("Mã đặt chỗ")).toBeVisible();
    expect(screen.getByText("Chưa có mã đặt chỗ")).toBeInTheDocument();
    expect(screen.queryByText(id)).toBeNull();
    expect(screen.queryByRole("img", { name: /mã QR/i })).toBeNull();
  });

  it.each([true, false])("confirmed ticket handoff uses the registered detail route only for issued tickets (%s)", async (available) => {
    const booking = {
      ...lockedBooking(), status: "confirmed", canStartNewAttempt: false,
      tickets: { available, count: available ? 1 : 0, emailStatus: "queued" },
    };
    renderApp({
      initialEntries: [base + "/result"],
      bookingDetailRoute: { element: <h1>Chi tiết vé mẫu</h1> },
      authApi: { requestAuthorized: vi.fn().mockResolvedValue(booking) },
    });
    const label = "Xem vé điện tử & Mã QR";
    await screen.findByRole("heading", { name: "Đặt vé thành công" });
    if (available) {
      const link = screen.getByRole("link", { name: label });
      expect(link).toHaveAttribute("href", bookingPath);
      await userEvent.click(link);
      expect(await screen.findByRole("heading", { name: "Chi tiết vé mẫu" })).toBeVisible();
    } else {
      expect(screen.getByRole("button", { name: label })).toBeDisabled();
      expect(screen.queryByRole("link", { name: label })).toBeNull();
    }
  });

  it.each([
    ["not_queued", "Chưa xếp hàng gửi"],
    ["queued", "Đã xếp hàng gửi tới an@example.test"],
    ["submitted", "Máy chủ email đã tiếp nhận"],
    ["unknown", "Chưa xác minh được"],
  ])("verified result renders the %s email state from Core", async (emailStatus, label) => {
    const booking = {
      ...lockedBooking(), status: "confirmed", canStartNewAttempt: false,
      tickets: { available: false, count: 0, emailStatus },
    };
    renderApp({
      initialEntries: [base + "/result"],
      authApi: { requestAuthorized: vi.fn().mockResolvedValue(booking) },
    });
    expect(await screen.findByText(label)).toBeVisible();
    expect(screen.getByText("Chưa có vé điện tử")).toBeVisible();
  });

  it("verified result preserves an expired booking and still offers read-only recheck for a pending payment", async () => {
    const booking = {
      ...lockedBooking(), status: "expired", canStartNewAttempt: false,
      latestAttempt: { id: "attempt-1", status: "pending", confirmation: "pending" },
    };
    const requestAuthorized = vi.fn(async (path, options) => {
      expect(options?.method).not.toBe("POST");
      return path === bookingPath ? booking : booking.latestAttempt;
    });
    renderApp({ initialEntries: [base + "/result"], authApi: { requestAuthorized } });
    expect(await screen.findByText("Đã hết thời gian đặt vé")).toBeVisible();
    expect(screen.getByRole("link", { name: "Chọn ghế lại" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Thử thanh toán lại" })).toBeNull();
    screen.getByRole("button", { name: "Kiểm tra lại" }).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(requestAuthorized.mock.calls.length).toBeGreaterThanOrEqual(6));
    expect(requestAuthorized.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
  });

  it("verified result displays a completed refund alongside a cancelled booking", async () => {
    const booking = {
      ...lockedBooking(), status: "cancelled", canStartNewAttempt: false,
      latestAttempt: { id: "attempt-1", status: "succeeded", confirmation: "accepted" },
      compensations: [{ attemptId: "attempt-1", kind: "refund", amountVnd: 95000, status: "completed" }],
    };
    renderApp({
      initialEntries: [base + "/result"],
      authApi: { requestAuthorized: vi.fn(async (path) => path === bookingPath ? booking : booking.latestAttempt) },
    });
    expect(await screen.findByText("Đã hủy")).toBeVisible();
    expect(screen.getByText(/Hoàn tiền do hủy đặt chỗ.*Đã hoàn tất/)).toBeVisible();
    expect(screen.queryByRole("link", { name: "Thử thanh toán lại" })).toBeNull();
  });

  it("verified result separates a later unusable attempt from an earlier confirmed booking", async () => {
    const booking = {
      ...lockedBooking(), status: "confirmed", canStartNewAttempt: false,
      latestAttempt: { id: "attempt-2", status: "succeeded", confirmation: "unusable" },
      compensations: [{ attemptId: "attempt-2", kind: "reversal", amountVnd: 95000, status: "required" }],
      tickets: { available: true, count: 1, emailStatus: "submitted" },
    };
    renderApp({
      initialEntries: [base + "/result"],
      authApi: { requestAuthorized: vi.fn(async (path) => path === bookingPath ? booking : booking.latestAttempt) },
    });
    expect(await screen.findByRole("heading", { name: "Đặt vé thành công" })).toBeVisible();
    expect(screen.getByText("Lần thanh toán gần nhất")).toBeVisible();
    expect(screen.getByText(/đang chờ hoàn tất/)).toBeVisible();
  });

  it("verified result shows issued ticket count, BOOKING-05 failure reassurance, bounded queued recheck, and zero QR codes", async () => {
    const queuedBooking = {
      ...lockedBooking(),
      status: "confirmed",
      canStartNewAttempt: false,
      seatLabels: ["A1", "J1", "J2"],
      latestAttempt: { id: "attempt-1", status: "succeeded", confirmation: "accepted" },
      tickets: { available: true, count: 2, emailStatus: "queued" },
    };
    const submittedBooking = {
      ...queuedBooking,
      tickets: { available: true, count: 2, emailStatus: "submitted" },
    };
    let currentBooking = queuedBooking;
    const requestAuthorized = vi.fn(async (path) => {
      if (path === bookingPath) {
        return currentBooking;
      }
      return queuedBooking.latestAttempt;
    });

    const view = renderApp({
      initialEntries: [base + "/result"],
      authApi: { requestAuthorized },
    });

    expect(await screen.findByText(/2 vé điện tử/i)).toBeVisible();
    expect(screen.getByText("Đã xếp hàng gửi tới an@example.test")).toBeVisible();
    // Never render a QR image on SCR-BKG-05
    expect(screen.queryByRole("img", { name: /mã qr/i })).toBeNull();
    // Offers read-only recheck while confirmed email is queued
    currentBooking = submittedBooking;
    const recheckBtn = screen.getByRole("button", { name: "Kiểm tra lại" });
    await userEvent.click(recheckBtn);
    expect(await screen.findByText("Máy chủ email đã tiếp nhận")).toBeVisible();
    view.unmount();

    // Failed email renders BOOKING-05 reassurance without resend/export
    const failedBooking = {
      ...queuedBooking,
      tickets: { available: true, count: 2, emailStatus: "failed" },
    };
    renderApp({
      initialEntries: [base + "/result"],
      authApi: {
        requestAuthorized: vi.fn(async (path) =>
          path === bookingPath ? failedBooking : failedBooking.latestAttempt,
        ),
      },
    });
    expect(await screen.findByText("Gửi email thất bại")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /vé điện tử.*vẫn hợp lệ/i,
    );
    expect(
      screen.queryByRole("button", { name: /gửi lại|tải xuống|xuất/i }),
    ).toBeNull();
    expect(screen.queryByRole("img", { name: /mã qr/i })).toBeNull();
  });
});

describe("PublicShell — Guest vs Customer navigation and mobile 360px drawer", () => {
  it.each(["/booking-lookup", "/bookings/sample-booking"])(
    "uses the same header as movie discovery on %s while selecting ticket lookup",
    async (path) => {
      const guestState = {
        status: "unauthenticated",
        accessToken: null,
        expiresAt: null,
        user: null,
        lastReason: null,
        refreshBlocked: false,
      };
      const homeView = renderApp({ initialAuthState: guestState });
      const homeHeader = within(await screen.findByRole("banner"));
      const homeLogo = homeHeader.getByRole("link", { name: "Cinema Booking" });
      const homeLogoMarkup = homeLogo.innerHTML;
      const homeLogoClass = homeLogo.className;
      const homeRowClass = homeLogo.parentElement.className;
      const signInClass = homeHeader.getByRole("link", { name: "Đăng nhập" }).className;
      homeView.unmount();

      renderApp({
        initialEntries: [path],
        initialAuthState: guestState,
        bookingDetailRoute: { element: <h1>Chi tiết đặt chỗ</h1> },
      });
      const header = within(await screen.findByRole("banner"));
      const logo = header.getByRole("link", { name: "Cinema Booking" });
      expect(logo.innerHTML).toBe(homeLogoMarkup);
      expect(logo.className).toBe(homeLogoClass);
      expect(logo.parentElement.className).toBe(homeRowClass);
      expect(header.getByRole("link", { name: "Đăng nhập" }).className).toBe(signInClass);
      expect(header.getByRole("link", { name: "Tra cứu vé" })).toHaveClass("bg-[var(--error-bg)]");
      expect(header.getByRole("link", { name: "Phim" })).not.toHaveClass("bg-[var(--error-bg)]");
    },
  );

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
    const moviesLink = within(nav).getByRole("link", { name: "Phim" });
    expect(moviesLink).toHaveAttribute("href", "/");
    expect(moviesLink.className).toContain("bg-[var(--error-bg)]");
    expect(moviesLink.className).toContain("text-[var(--primary)]");
    expect(moviesLink.className).not.toMatch(/underline/);
    const mainEl = screen.getByRole("main");
    expect(mainEl.className).toContain("w-full");
    expect(mainEl.className).not.toMatch(/max-w-/);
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

  it("never triggers token refresh on 403 AUTH_FORBIDDEN from authorizedRequest", async () => {
    /** @type {any} */
    let capturedAuth = null;
    function AuthProbe() {
      capturedAuth = useAuthSession();
      return null;
    }

    const refreshMock = vi.fn();
    const requestAuthorizedMock = vi.fn().mockRejectedValue({
      status: 403,
      code: "AUTH_FORBIDDEN",
      message: "Forbidden",
    });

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
            logout: vi.fn(),
            requestAuthorized: requestAuthorizedMock,
          }}
          skipBootstrap
        >
          <AuthProbe />
        </AuthSessionProvider>
      </QueryClientProvider>,
    );

    await expect(
      capturedAuth.authorizedRequest("/admin/movies"),
    ).rejects.toMatchObject({ status: 403, code: "AUTH_FORBIDDEN" });
    expect(refreshMock).not.toHaveBeenCalled();
    expect(capturedAuth.status).toBe("authenticated");
  });

  it("clears stale authenticated session when authorizedRequest retry after refresh still returns 401 without refresh loops", async () => {
    /** @type {any} */
    let capturedAuth = null;
    function AuthProbe() {
      capturedAuth = useAuthSession();
      return null;
    }

    const refreshMock = vi.fn().mockResolvedValue({
      accessToken: "renewed-jwt",
      expiresInSeconds: 900,
      user: DEMO_USERS.customer,
    });
    const requestAuthorizedMock = vi
      .fn()
      .mockRejectedValueOnce({
        status: 401,
        code: "AUTH_TOKEN_EXPIRED",
        message: "Expired",
      })
      .mockRejectedValueOnce({
        status: 401,
        code: "AUTH_TOKEN_EXPIRED",
        message: "Still unauthorized",
      });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(["private", "bookings"], [{ id: "b-1" }]);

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
            logout: vi.fn(),
            requestAuthorized: requestAuthorizedMock,
          }}
          skipBootstrap
        >
          <AuthProbe />
        </AuthSessionProvider>
      </QueryClientProvider>,
    );

    await expect(
      capturedAuth.authorizedRequest("/account/bookings"),
    ).rejects.toMatchObject({ status: 401, code: "AUTH_TOKEN_EXPIRED" });

    expect(refreshMock).toHaveBeenCalledTimes(1);
    expect(requestAuthorizedMock).toHaveBeenCalledTimes(2);
    await waitFor(() => {
      expect(capturedAuth.status).toBe("unauthenticated");
      expect(capturedAuth.isAuthenticated).toBe(false);
      expect(capturedAuth.user).toBeNull();
    });
    expect(queryClient.getQueryData(["private", "bookings"])).toBeUndefined();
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

  it("adopts an earlier queued login after a completed logout and clears stale private cache if the later lock-holding login fails, while rejecting superseded logouts", async () => {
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

      // 1. Finish logout in both tabs and deliver all logout/clear broadcasts so terminatedByClear is active.
      await act(async () => {
        await tabAAuth.logout();
        await tabBAuth.logout();
        env.flushBroadcastQueue();
      });

      expect(screen.getByTestId("fail-queued-a-status")).toHaveTextContent(
        "unauthenticated",
      );
      expect(screen.getByTestId("fail-queued-b-status")).toHaveTextContent(
        "unauthenticated",
      );
      expect(tabBQueryClient.getQueryData(["private", "bookings"])).toBeUndefined();

      // 2. Post-logout concurrent logins: Tab A succeeds Customer login, Tab B queues failing Admin login behind Web Lock.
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

      // Deliver Tab A's queued Customer broadcast while Tab B's invalid Admin login is pending -> deferred.
      await act(async () => {
        env.flushBroadcastQueue();
      });
      expect(screen.getByTestId("fail-queued-b-status")).toHaveTextContent(
        "unauthenticated",
      );
      expect(screen.getByTestId("fail-queued-b-email")).toHaveTextContent("none");

      // Tab B's Admin login fails -> Tab B MUST reject with 401 AND adopt Tab A's newer Customer session.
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

      expect(screen.getByTestId("fail-queued-a-status")).toHaveTextContent(
        /^authenticated$/,
      );
      expect(screen.getByTestId("fail-queued-a-email")).toHaveTextContent(
        DEMO_USERS.customer.email,
      );
      expect(screen.getByTestId("fail-queued-b-status")).toHaveTextContent(
        /^authenticated$/,
      );
      expect(screen.getByTestId("fail-queued-b-email")).toHaveTextContent(
        DEMO_USERS.customer.email,
      );
      expect(screen.getByTestId("fail-queued-b-token")).toHaveTextContent(
        "jwt-fail-fallback-customer",
      );

      // 3. When tabs are authenticated with private cache, failed-login fallback still adopts the newer user and clears stale cache.
      act(() => {
        tabBQueryClient.setQueryData(
          ["private", "bookings"],
          "CUSTOMER_B_STALE_PRIVATE",
        );
      });

      let loginAPromise2;
      let loginBPromise2;
      await act(async () => {
        loginAPromise2 = tabAAuth.login({
          email: DEMO_USERS.manager.email,
          password: "DemoPassword123!",
        });
        loginBPromise2 = tabBAuth.login({
          email: DEMO_USERS.admin.email,
          password: "WrongPassword!",
        });
        await Promise.resolve();
      });

      await act(async () => {
        resolveLoginA({
          accessToken: "jwt-fail-fallback-manager",
          expiresInSeconds: 900,
          user: DEMO_USERS.manager,
        });
        await loginAPromise2;
        await Promise.resolve();
      });
      expect(loginBMock).toHaveBeenCalledTimes(2);

      await act(async () => {
        env.flushBroadcastQueue();
      });

      await act(async () => {
        rejectLoginB({
          status: 401,
          code: "AUTH_INVALID_CREDENTIALS",
          message: "Invalid credentials",
        });
        await expect(loginBPromise2).rejects.toMatchObject({
          code: "AUTH_INVALID_CREDENTIALS",
        });
        env.flushBroadcastQueue();
      });

      expect(screen.getByTestId("fail-queued-a-email")).toHaveTextContent(
        DEMO_USERS.manager.email,
      );
      expect(screen.getByTestId("fail-queued-b-email")).toHaveTextContent(
        DEMO_USERS.manager.email,
      );
      expect(screen.getByTestId("fail-queued-b-token")).toHaveTextContent(
        "jwt-fail-fallback-manager",
      );
      expect(tabBQueryClient.getQueryData(["private", "bookings"])).toBeUndefined();

      // 4. Subsequent logout superseding a deferred login before Tab B's login fails MUST keep both tabs signed out.
      await act(async () => {
        await tabAAuth.logout();
        env.flushBroadcastQueue();
      });
      expect(screen.getByTestId("fail-queued-b-status")).toHaveTextContent(
        "unauthenticated",
      );

      let loginAPromise3;
      let loginBPromise3;
      await act(async () => {
        loginAPromise3 = tabAAuth.login({
          email: DEMO_USERS.customer.email,
          password: "DemoPassword123!",
        });
        loginBPromise3 = tabBAuth.login({
          email: DEMO_USERS.admin.email,
          password: "WrongPassword!",
        });
        await Promise.resolve();
      });

      await act(async () => {
        resolveLoginA({
          accessToken: "jwt-superseded-customer",
          expiresInSeconds: 900,
          user: DEMO_USERS.customer,
        });
        await loginAPromise3;
        await Promise.resolve();
      });
      expect(loginBMock).toHaveBeenCalledTimes(3);

      // Deliver A's Customer broadcast while B's login is pending -> deferred.
      // Then start a subsequent logout in Tab A and deliver LOGOUT_STARTED before B fails.
      let subsequentLogoutPromise;
      await act(async () => {
        env.flushBroadcastQueue();
        subsequentLogoutPromise = tabAAuth.logout();
        env.flushBroadcastQueue();
      });

      await act(async () => {
        rejectLoginB({
          status: 401,
          code: "AUTH_INVALID_CREDENTIALS",
          message: "Invalid credentials",
        });
        await expect(loginBPromise3).rejects.toMatchObject({
          code: "AUTH_INVALID_CREDENTIALS",
        });
      });

      // Immediately after B's login fails (before SESSION_CLEARED arrives), B MUST NOT adopt the superseded Customer session.
      expect(screen.getByTestId("fail-queued-b-status")).toHaveTextContent(
        "unauthenticated",
      );
      expect(screen.getByTestId("fail-queued-b-email")).toHaveTextContent("none");

      await act(async () => {
        await subsequentLogoutPromise;
        env.flushBroadcastQueue();
      });

      expect(screen.getByTestId("fail-queued-a-status")).toHaveTextContent(
        "unauthenticated",
      );
      expect(screen.getByTestId("fail-queued-a-email")).toHaveTextContent("none");
      expect(screen.getByTestId("fail-queued-b-status")).toHaveTextContent(
        "unauthenticated",
      );
      expect(screen.getByTestId("fail-queued-b-email")).toHaveTextContent("none");
      expect(localSetSpy).not.toHaveBeenCalled();
    } finally {
      localSetSpy.mockRestore();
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

  it("reconciles a lost confirmation response before allowing another action", async () => {
    const user = userEvent.setup();
    let locked = false;
    const requestAuthorized = vi.fn(async (_url, opts) => {
      if (opts?.method === "POST") {
        locked = true;
        throw new Error("lost response");
      }
      return { ...review, checkoutLocked: locked, reviewStatus: locked ? "locked" : "ready" };
    });
    renderApp({
      initialEntries: ["/checkout/" + bookingId + "/review"],
      initialAuthState: authedState(DEMO_USERS.customer),
      authApi: { requestAuthorized },
    });
    await user.click(await screen.findByRole("button", { name: /Xác nhận & Thanh toán/ }));
    expect(await screen.findByText(/Đặt chỗ đã được khóa/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Xác nhận & Thanh toán/ })).toBeNull();
    expect(requestAuthorized.mock.calls.filter(([, opts]) => opts?.method === "POST")).toHaveLength(1);
  });
  const review = {
    id: bookingId,
    bookingVersion: "b1",
    status: "pending",
    ...snapshot,
    holdExpiresAt: "2030-12-20T11:10:00Z",
    seatLabels: ["A1"],
    concessions: [],
    contact: { fullName: "An", email: "an@example.test", phone: null },
    reviewStatus: "ready",
    quote: {
      reviewVersion: "q1",
      seats: [{ seatLabels: ["A1"], unitId, unitPriceVnd: 90000 }],
      concessions: [],
      totalVnd: 90000,
      seatSubtotalVnd: 90000,
      concessionSubtotalVnd: 0,
    },
  };
  describe("SCR-BKG-02/03 recovery", () => {
    const reviewPath = "/checkout/" + bookingId + "/review";
    /** @param {(url:string, options?: {method?:string,body?:object,idempotencyKey?:string})=>Promise<unknown>} handler */
    function mount(handler, path = reviewPath) {
      const requestAuthorized = vi.fn(handler);
      const { router } = renderApp({
        initialEntries: [path],
        initialAuthState: authedState(DEMO_USERS.customer),
        authApi: { requestAuthorized },
      });
      return { user: userEvent.setup(), router, requestAuthorized };
    }
    const confirm = () => screen.findByRole("button", { name: /Xác nhận & Thanh toán/ });
    it("honors Retry-After on a rate limited booking read", async () => {
      mount(async () => {
        throw { status: 429, retryAfterSeconds: 30 };
      });
      expect(await screen.findByRole("button", { name: "Thử lại" })).toBeDisabled();
      expect(screen.getByText(/quá nhiều yêu cầu/i)).toBeVisible();
    });
    it("does not navigate away from another screen after a slow checkout patch", async () => {
      let resolve;
      const { user, router } = mount(async (url, opts) => {
        if (url.includes("concession-options")) return { items: [], totalItems: 0 };
        if (opts?.method === "PATCH")
          return new Promise((done) => {
            resolve = done;
          });
        return review;
      }, concessionsPath);
      await user.click(await screen.findByRole("button", { name: /Tiếp tục kiểm tra thông tin/ }));
      await waitFor(() => expect(resolve).toBeTypeOf("function"));
      await act(async () => router.navigate("/booking-lookup"));
      await act(async () => resolve({ ...review, bookingVersion: "b2" }));
      expect(router.state.location.pathname).toBe("/booking-lookup");
    });
    it("blocks immediate retries after 429", async () => {
      const { user, requestAuthorized } = mount(async (_, opts) => {
        if (opts?.method === "POST") throw { status: 429, retryAfterSeconds: 60 };
        return review;
      });
      await user.click(await confirm());
      expect(await screen.findByText(/quá nhiều yêu cầu/i)).toBeVisible();
      expect(await confirm()).toBeDisabled();
      await user.click(await confirm());
      expect(requestAuthorized.mock.calls.filter(([, o]) => o?.method === "POST")).toHaveLength(1);
    });
    it("preserves invalid server input and associates the field error", async () => {
      const { user } = mount(async (_, opts) => {
        if (opts?.method === "PATCH")
          throw { status: 422, details: [{ field: "contact.email", message: "invalid" }] };
        return review;
      });
      const email = await screen.findByDisplayValue(review.contact.email);
      await user.clear(email);
      await user.type(email, "new@example.test");
      await user.click(await confirm());
      await waitFor(() => expect(email).toHaveAttribute("aria-invalid", "true"));
      expect(email).toHaveValue("new@example.test");
      expect(email).toHaveAccessibleDescription(/email/i);
    });
    it("keeps the summary while reconciling the lock on tab resume", async () => {
      let resolve;
      let resumed = false;
      mount(async () =>
        resumed
          ? new Promise((done) => {
              resolve = done;
            })
          : review,
      );
      await confirm();
      resumed = true;
      act(() => window.dispatchEvent(new Event("pageshow")));
      expect(await screen.findByText(/Đang cập nhật đặt chỗ/)).toBeVisible();
      expect(screen.getByDisplayValue(review.contact.email)).toBeVisible();
      expect(await confirm()).toBeDisabled();
      await act(async () => resolve({ ...review, checkoutLocked: true, reviewStatus: "locked" }));
      expect(await screen.findByText(/Đặt chỗ đã được khóa/)).toBeVisible();
      expect(screen.getByDisplayValue(review.contact.email)).toHaveAttribute("readonly");
    });
    it("warns before discarding contact changes", async () => {
      const { user } = mount(async () => review);
      await user.type(await screen.findByDisplayValue("An"), " Na");
      await user.click(screen.getByRole("link", { name: /Quay lại chỉnh bắp nước/ }));
      expect(await screen.findByRole("button", { name: "Bỏ thay đổi" })).toBeVisible();
      await user.keyboard("{Escape}");
      expect(screen.getByDisplayValue("An Na")).toBeVisible();
    });
    it("routes lost authorization to safe lookup", async () => {
      const { router } = mount(async () => {
        throw { status: 404 };
      });
      await waitFor(() => expect(router.state.location.pathname).toBe("/booking-lookup"));
      expect(screen.queryByDisplayValue(review.contact.email)).toBeNull();
    });
    it("identifies unavailable selections and prevents confirmation", async () => {
      mount(async () => ({
        ...review,
        concessions: [{ comboId: unitId, quantity: 2 }],
        unavailableComboIds: [unitId],
        quote: null,
        reviewStatus: "combo_unavailable",
      }));
      expect(await screen.findByText(new RegExp(unitId))).toHaveTextContent(/× 2/);
      expect(screen.getByRole("button", { name: /Xác nhận & Thanh toán/ })).toBeDisabled();
    });
    it("allows removing an overflowing line without guessing a total", async () => {
      let saved = false;
      const { user, requestAuthorized } = mount(async (url, opts) => {
        if (url.includes("concession-options"))
          return { items: [{ id: unitId, name: "Bắp", unitPriceVnd: 1100000000 }], totalItems: 1 };
        if (opts?.method === "PATCH") saved = true;
        return saved
          ? { ...review, bookingVersion: "b2" }
          : {
              ...review,
              reviewStatus: "pricing_unavailable",
              quote: null,
              concessions: [{ comboId: unitId, quantity: 2 }],
            };
      }, concessionsPath);
      const remove = await screen.findByRole("button", { name: "Bỏ Bắp" });
      expect(screen.getByRole("button", { name: /Tiếp tục kiểm tra thông tin/ })).toBeDisabled();
      await user.click(remove);
      await user.click(screen.getByRole("button", { name: /Tiếp tục kiểm tra thông tin/ }));
      await confirm();
      expect(requestAuthorized.mock.calls.find(([, o]) => o?.method === "PATCH")[1].body).toEqual({
        expectedVersion: "b1",
        concessions: [],
      });
    });
    it("requires the same key after a lost response and a failed verification", async () => {
      let reads = 0;
      const keys = [];
      const { user } = mount(async (_, opts) => {
        if (opts?.method === "POST") {
          keys.push(opts.idempotencyKey);
          if (keys.length === 1) throw { status: 504 };
          return { ...review, checkoutLocked: true, reviewStatus: "locked" };
        }
        if (++reads === 2) throw { status: 503 };
        return review;
      });
      await user.click(await confirm());
      await user.click(await screen.findByRole("button", { name: "Thử lại" }));
      await user.click(await confirm());
      await screen.findByText(/Đặt chỗ đã được khóa/);
      expect(keys).toHaveLength(2);
      expect(keys[0]).toBeTruthy();
      expect(keys[0]).toBe(keys[1]);
    });

    describe("Issue #41 regression fixes, CheckoutShell & Figma alignment", () => {
      it("does not queue or send checkout confirmation after leaving an offline page", async () => {
        const { user, router, requestAuthorized } = mount(async () => review);
        const btn = await screen.findByRole("button", { name: /Xác nhận/ });
        try {
          act(() => onlineManager.setOnline(false));
          await waitFor(() => expect(btn).toBeDisabled());
          await user.click(btn);
          expect(requestAuthorized.mock.calls.filter(([, o]) => o?.method === "POST")).toHaveLength(0);
          await act(async () => {
            await router.navigate("/booking-lookup");
          });
          await act(async () => {
            onlineManager.setOnline(true);
            await new Promise((r) => setTimeout(r, 150));
          });
          expect(requestAuthorized.mock.calls.filter(([, o]) => o?.method === "POST")).toHaveLength(0);
        } finally {
          act(() => onlineManager.setOnline(true));
        }
      });

      it("does not queue or send concession PATCH after leaving an offline page", async () => {
        const { user, router, requestAuthorized } = mount(
          async (url) => (url.includes("concession-options") ? { items: [], page: 1, pageSize: 100, totalItems: 0 } : review),
          concessionsPath,
        );
        const btn = await screen.findByRole("button", { name: /Tiếp tục/ });
        await waitFor(() => expect(btn).toBeEnabled());
        try {
          act(() => onlineManager.setOnline(false));
          await waitFor(() => expect(btn).toBeDisabled());
          await user.click(btn);
          expect(requestAuthorized.mock.calls.filter(([, o]) => o?.method === "PATCH")).toHaveLength(0);
          await act(async () => {
            await router.navigate("/booking-lookup");
          });
          await act(async () => {
            onlineManager.setOnline(true);
            await new Promise((r) => setTimeout(r, 150));
          });
          expect(requestAuthorized.mock.calls.filter(([, o]) => o?.method === "PATCH")).toHaveLength(0);
        } finally {
          act(() => onlineManager.setOnline(true));
        }
      });

      it("explains offline read failure rather than hanging on infinite loading", async () => {
        try {
          act(() => onlineManager.setOnline(false));
          mount(async () => review);
          expect(await screen.findByRole("alert")).toHaveTextContent(/mạng|ngoại tuyến|kết nối/i);
          expect(screen.queryByText("Đang tải đặt chỗ…")).toBeNull();
          expect(screen.getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
        } finally {
          act(() => onlineManager.setOnline(true));
        }
      });

      it("retains previous booking summary marked stale and locks writes when background refresh fails", async () => {
        let reads = 0;
        mount(async () => {
          if (reads++ > 0) throw new Error("network");
          return review;
        });
        const btn = await screen.findByRole("button", { name: /Xác nhận/ });
        expect(screen.getAllByText(/River/).length).toBeGreaterThan(0);
        act(() => window.dispatchEvent(new Event("pageshow")));
        expect(await screen.findByRole("button", { name: "Thử lại" })).toBeVisible();
        expect(screen.getAllByText(/River/).length).toBeGreaterThan(0);
        expect(screen.getByRole("alert")).toHaveTextContent(/cũ|kết nối|cập nhật/i);
        expect(btn).toBeDisabled();
      });

      it("preserves unsaved contact edits and shows conflict warning when another tab updates booking version", async () => {
        let reads = 0;
        const { user } = mount(async () =>
          reads++ > 0
            ? { ...review, bookingVersion: "b2", quote: { ...review.quote, reviewVersion: "q2" } }
            : review,
        );
        const nameInput = await screen.findByDisplayValue("An");
        await user.type(nameInput, " Local");
        expect(nameInput).toHaveValue("An Local");
        act(() => window.dispatchEvent(new Event("pageshow")));
        await waitFor(() => expect(reads).toBeGreaterThan(1));
        expect(await screen.findByText(/đã thay đổi/i)).toBeVisible();
        expect(screen.getByDisplayValue("An Local")).toBeVisible();
        await user.click(screen.getByRole("button", { name: /Dùng dữ liệu mới nhất/i }));
        expect(await screen.findByDisplayValue("An")).toBeVisible();
      });

      it("preserves unsaved combo quantities and warns when another tab updates booking version", async () => {
        let reads = 0;
        const item = { id: unitId, name: "Pop", description: "1 Bắp", unitPriceVnd: 30000 };
        const { user } = mount(async (url) => {
          if (url.includes("concession-options")) {
            return { items: [item], page: 1, pageSize: 100, totalItems: 1 };
          }
          return reads++ > 0
            ? { ...review, bookingVersion: "b2", quote: { ...review.quote, reviewVersion: "q2" } }
            : review;
        }, concessionsPath);
        await user.click(await screen.findByRole("button", { name: "Tăng Pop" }));
        expect(screen.getByLabelText("Số lượng Pop")).toHaveTextContent("1");
        act(() => window.dispatchEvent(new Event("pageshow")));
        await waitFor(() => expect(reads).toBeGreaterThan(1));
        expect(await screen.findByText(/đã thay đổi/i)).toBeVisible();
        expect(screen.getByLabelText("Số lượng Pop")).toHaveTextContent("1");
      });

      it("renders consistent AUTH-09 forbidden feedback on POST 403 without redirecting to lookup", async () => {
        const { user, router } = mount(async (_, opts) => {
          if (opts?.method === "POST") throw { status: 403, code: "AUTH_FORBIDDEN" };
          return review;
        });
        await user.click(await screen.findByRole("button", { name: /Xác nhận/ }));
        expect(await screen.findByRole("heading", { name: "Không có quyền truy cập" })).toBeVisible();
        expect(router.state.location.pathname).not.toBe("/booking-lookup");
        expect(screen.queryByDisplayValue(review.contact.email)).toBeNull();
      });

      it("renders AUTH-10 feedback on PATCH 403 AUTH_ORIGIN_FORBIDDEN without redirecting to lookup", async () => {
        const { user, router } = mount(
          async (url, opts) => {
            if (url.includes("concession-options")) return { items: [], page: 1, pageSize: 100, totalItems: 0 };
            if (opts?.method === "PATCH") throw { status: 403, code: "AUTH_ORIGIN_FORBIDDEN" };
            return review;
          },
          concessionsPath,
        );
        await user.click(await screen.findByRole("button", { name: /Tiếp tục/ }));
        expect(await screen.findByRole("heading", { name: "Không thể xác minh phiên đăng nhập" })).toBeVisible();
        expect(router.state.location.pathname).not.toBe("/booking-lookup");
      });

      it("deduplicates shifted concession pages, computes subtotal once, and sends unique combo IDs", async () => {
        const item = { id: unitId, name: "Pop", description: "1 Bắp", unitPriceVnd: 30000 };
        const page1 = [
          ...Array.from({ length: 99 }, (_, i) => ({
            id: String(crypto.randomUUID()),
            name: "A" + String(i).padStart(2, "0"),
            description: null,
            unitPriceVnd: 25000,
          })),
          item,
        ];
        const { user, requestAuthorized } = mount(async (url, opts) => {
          if (url.includes("concession-options")) {
            return url.endsWith("page=1")
              ? { items: page1, page: 1, pageSize: 100, totalItems: 101 }
              : {
                  items: [item, { id: crypto.randomUUID(), name: "Z", description: null, unitPriceVnd: 30000 }],
                  page: 2,
                  pageSize: 100,
                  totalItems: 102,
                };
          }
          if (opts?.method === "PATCH") return { ...review, bookingVersion: "b2" };
          return review;
        }, concessionsPath);
        const buttons = await screen.findAllByRole("button", { name: "Tăng Pop" });
        expect(buttons).toHaveLength(1);
        await user.click(buttons[0]);
        expect(screen.getByText(/1× Pop/)).toBeVisible();
        expect(screen.getByText(/120\.000\s*₫/)).toBeVisible();
        await user.click(screen.getByRole("button", { name: /Tiếp tục/ }));
        await waitFor(() =>
          expect(requestAuthorized.mock.calls.some(([, o]) => o?.method === "PATCH")).toBe(true),
        );
        const sent = requestAuthorized.mock.calls.find(([, o]) => o?.method === "PATCH")[1].body.concessions;
        expect(sent).toEqual([{ comboId: unitId, quantity: 1 }]);
      });

      it("preserves an existing booking combo instead of dropping it when catalog pagination drifted", async () => {
        const existingId = "00000000-0000-4000-8000-000000000099";
        const shiftedItem = { id: unitId, name: "Pop", description: "1 Bắp", unitPriceVnd: 30000 };
        const page1 = [
          ...Array.from({ length: 99 }, (_, i) => ({
            id: String(crypto.randomUUID()),
            name: "A" + String(i).padStart(2, "0"),
            description: null,
            unitPriceVnd: 25000,
          })),
          shiftedItem,
        ];
        const bookingWithExisting = {
          ...review,
          concessions: [{ comboId: existingId, quantity: 2 }],
          quote: {
            ...review.quote,
            concessions: [{ comboId: existingId, name: "Combo Cũ", quantity: 2, unitPriceVnd: 40000 }],
            concessionSubtotalVnd: 80000,
            totalVnd: 170000,
          },
        };
        const { user, requestAuthorized } = mount(async (url, opts) => {
          if (url.includes("concession-options")) {
            return url.endsWith("page=1")
              ? { items: page1, page: 1, pageSize: 100, totalItems: 101 }
              : { items: [shiftedItem], page: 2, pageSize: 100, totalItems: 102 };
          }
          if (opts?.method === "PATCH") return { ...bookingWithExisting, bookingVersion: "b2" };
          return bookingWithExisting;
        }, concessionsPath);
        await screen.findByRole("button", { name: "Tăng Pop" });
        expect(screen.queryByText(/sẽ được bỏ khi tiếp tục/i)).toBeNull();
        await user.click(screen.getByRole("button", { name: /Tiếp tục/ }));
        await waitFor(() =>
          expect(requestAuthorized.mock.calls.some(([, o]) => o?.method === "PATCH")).toBe(true),
        );
        const sent = requestAuthorized.mock.calls.find(([, o]) => o?.method === "PATCH")[1].body.concessions;
        expect(sent).toContainEqual({ comboId: existingId, quantity: 2 });
      });

      it("exposes CheckoutShell with Data Router loader and action per system-architecture.md §7.3", async () => {
        const routes = createAppRoutes();
        const checkoutGroup = routes.find((route) =>
          route.children?.some((child) => child.path?.includes("checkout/:bookingId/review")),
        );
        expect(checkoutGroup).toBeDefined();
        expect(typeof checkoutGroup.lazy).toBe("function");
        const shellMod = await /** @type {() => Promise<any>} */ (checkoutGroup.lazy)();
        expect(shellMod.Component?.name).toBe("CheckoutShell");
        const reviewRoute = checkoutGroup.children.find((child) => child.path?.includes("review"));
        expect(typeof reviewRoute.lazy).toBe("function");
        const reviewMod = await /** @type {() => Promise<any>} */ (reviewRoute.lazy)();
        expect(typeof reviewMod.loader).toBe("function");
        expect(typeof reviewMod.action).toBe("function");
      });

      it("matches Figma SCR-BKG-02 and SCR-BKG-03 layout structure, 4-step stepper, timer, Customer badge, and labels", async () => {
        const { user } = mount(
          async (url, opts) => {
            if (url.includes("concession-options")) {
              return {
                items: [{ id: unitId, name: "Combo Bắp Ngọt", description: "1 Bắp + 1 Nước", unitPriceVnd: 65000 }],
                page: 1,
                pageSize: 100,
                totalItems: 1,
              };
            }
            if (opts?.method === "PATCH") {
              return {
                ...review,
                bookingVersion: "b2",
                concessions: [{ comboId: unitId, quantity: 1 }],
                quote: {
                  ...review.quote,
                  reviewVersion: "q2",
                  concessions: [{ comboId: unitId, name: "Combo Bắp Ngọt", quantity: 1, unitPriceVnd: 65000 }],
                  concessionSubtotalVnd: 65000,
                  totalVnd: 155000,
                },
              };
            }
            return review;
          },
          concessionsPath,
        );
        expect(await screen.findByRole("heading", { name: "Chọn combo bắp nước (Tùy chọn)" })).toBeVisible();
        const stepper = screen.getByRole("navigation", { name: "Tiến trình đặt vé" });
        const stepList = within(stepper).getByRole("list");
        expect(within(stepList).getByText("Chọn ghế")).toBeVisible();
        expect(within(stepList).getByText(/Bắp nước/)).toBeVisible();
        expect(within(stepList).getByText(/Thông tin & Xác nhận/)).toBeVisible();
        expect(within(stepList).getByText("Thanh toán")).toBeVisible();
        expect(screen.getByRole("heading", { name: "Tóm tắt đặt vé" })).toBeVisible();
        expect(screen.getByText(/Thời gian giữ ghế còn lại:/)).toBeVisible();
        expect(screen.getByText("Tổng tạm tính")).toBeVisible();
        expect(screen.getByRole("link", { name: "Quay lại chọn ghế" })).toBeVisible();

        await user.click(await screen.findByRole("button", { name: "Tăng Combo Bắp Ngọt" }));
        expect(screen.getByText(/1× Combo Bắp Ngọt/)).toBeVisible();
        await user.click(screen.getByRole("button", { name: "Tiếp tục kiểm tra thông tin" }));

        expect(await screen.findByRole("heading", { name: "Thông tin liên hệ nhận vé" })).toBeVisible();
        expect(screen.getByText("Đã điền sẵn từ tài khoản Customer")).toBeVisible();
        expect(screen.getByText(/Lưu ý khóa đơn:/)).toBeVisible();
        expect(screen.getByRole("heading", { name: "Tổng kết & Xác nhận" })).toBeVisible();
        expect(screen.getByText("Tổng thanh toán")).toBeVisible();
        expect(screen.getByRole("button", { name: "Xác nhận & Thanh toán" })).toBeVisible();
        expect(screen.getByRole("link", { name: "Quay lại chỉnh bắp nước" })).toBeVisible();
      });

      it("renders Guest checkout review guidance without the Customer prefill badge", async () => {
        const requestAuthorized = vi.fn(async () => ({
          ...review,
          contact: null,
          reviewStatus: "contact_required",
        }));
        renderApp({
          initialEntries: [reviewPath],
          initialAuthState: {
            status: "unauthenticated",
            accessToken: null,
            expiresAt: null,
            user: null,
            lastReason: null,
            refreshBlocked: false,
          },
          authApi: { requestAuthorized },
        });
        expect(await screen.findByRole("heading", { name: "Thông tin liên hệ nhận vé" })).toBeVisible();
        expect(
          screen.getByText("Đặt vé không cần tài khoản. Mã đặt chỗ và vé QR sẽ gửi về email này."),
        ).toBeVisible();
        expect(screen.queryByText("Đã điền sẵn từ tài khoản Customer")).toBeNull();
      });

      it("scrolls to the top so the 4-step stepper stays visible and announces saved contact politely (COMMON-08)", async () => {
        const user = userEvent.setup();
        const scrollToSpy = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
        const scrollIntoViewSpy = vi.fn();
        const origScrollIntoView = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = scrollIntoViewSpy;
        try {
          const requestAuthorized = vi.fn(async (_url, opts) =>
            opts?.method === "PATCH"
              ? {
                  ...review,
                  bookingVersion: "b2",
                  contact: { fullName: "Khách Mới", email: "khach@example.test", phone: null },
                }
              : {
                  ...review,
                  contact: null,
                  reviewStatus: "contact_required",
                },
          );
          renderApp({
            initialEntries: [reviewPath],
            initialAuthState: {
              status: "unauthenticated",
              accessToken: null,
              expiresAt: null,
              user: null,
              lastReason: null,
              refreshBlocked: false,
            },
            authApi: { requestAuthorized },
          });

          const heading = await screen.findByRole("heading", { name: "Thông tin liên hệ nhận vé" });
          expect(scrollToSpy).toHaveBeenCalledWith(0, 0);
          expect(scrollIntoViewSpy).not.toHaveBeenCalled();
          expect(document.activeElement).toBe(heading);

          await user.type(screen.getByLabelText(/Họ và tên người nhận vé/), "Khách Mới");
          await user.type(screen.getByLabelText(/Email nhận vé QR/), "khach@example.test");
          await user.click(screen.getByRole("button", { name: "Xác nhận & Thanh toán" }));

          const statusBanner = await screen.findByRole("status");
          expect(statusBanner).toHaveTextContent(/Đã lưu thông tin/);
          expect(statusBanner).toHaveAttribute("aria-live", "polite");
          expect(statusBanner.closest('[role="alert"]')).toBeNull();
        } finally {
          Element.prototype.scrollIntoView = origScrollIntoView;
          scrollToSpy.mockRestore();
        }
      });

      it("announces explicit re-confirm guidance instead of silently clearing conflict when contact matches server", async () => {
        const user = userEvent.setup();
        let reads = 0;
        const requestAuthorized = vi.fn(async (_url, opts) => {
          if (opts?.method === "POST") {
            return {
              ...review,
              bookingVersion: "b3",
              checkoutLocked: true,
              reviewStatus: "locked",
              quote: { ...review.quote, reviewVersion: "q2" },
            };
          }
          return reads++ === 0
            ? review
            : {
                ...review,
                bookingVersion: "b2",
                quote: { ...review.quote, reviewVersion: "q2", totalVnd: 115000 },
              };
        });
        renderApp({
          initialEntries: [reviewPath],
          initialAuthState: authedState(DEMO_USERS.customer),
          authApi: { requestAuthorized },
        });
        const nameInput = await screen.findByDisplayValue("An");
        await user.type(nameInput, " X");
        act(() => {
          window.dispatchEvent(new Event("pageshow"));
        });
        expect(await screen.findByText(/Đơn đặt chỗ đã thay đổi/)).toBeVisible();

        // User reverts their name back to match server contact while conflict banner is active.
        await user.clear(nameInput);
        await user.type(nameInput, "An");
        await user.click(screen.getByRole("button", { name: "Xác nhận & Thanh toán" }));

        expect(
          requestAuthorized.mock.calls.filter(([, o]) => o?.method === "POST"),
        ).toHaveLength(0);
        expect(screen.queryByText(/Đơn đặt chỗ đã thay đổi/)).toBeNull();
        expect(
          await screen.findByText(/bấm 'Xác nhận & Thanh toán' lần nữa để khóa đơn/i),
        ).toBeVisible();

        // Second click proceeds to lock against the refreshed version & quote.
        await user.click(screen.getByRole("button", { name: "Xác nhận & Thanh toán" }));
        expect(await screen.findByText(/Đặt chỗ đã được khóa/)).toBeVisible();
        expect(
          requestAuthorized.mock.calls.find(([, o]) => o?.method === "POST")?.[1].body,
        ).toEqual({
          expectedVersion: "b2",
          reviewVersion: "q2",
        });
      });

      it("does not repopulate private booking cache when a slow checkout action resolves after logout (AUTH-08)", async () => {
        const user = userEvent.setup();
        /** @type {(value: any) => void} */
        let resolvePost;
        const postPromise = new Promise((resolve) => {
          resolvePost = resolve;
        });
        const requestAuthorized = vi.fn((_url, opts) =>
          opts?.method === "POST" ? postPromise : Promise.resolve(review),
        );
        const { queryClient } = renderApp({
          initialEntries: [reviewPath],
          initialAuthState: authedState(DEMO_USERS.customer),
          authApi: { requestAuthorized },
        });
        const confirmBtn = await screen.findByRole("button", {
          name: "Xác nhận & Thanh toán",
        });
        await user.click(confirmBtn);
        await waitFor(() =>
          expect(
            requestAuthorized.mock.calls.filter(([, o]) => o?.method === "POST"),
          ).toHaveLength(1),
        );

        // Customer logs out while the confirmation request is still in flight.
        const nav = screen.getByRole("navigation", { name: /điều hướng chính/i });
        await user.click(within(nav).getByRole("button", { name: "Đăng xuất" }));
        await waitFor(() =>
          expect(
            queryClient.getQueryData(["checkout", DEMO_USERS.customer.id, bookingId]),
          ).toBeUndefined(),
        );

        // Late server response resolves after logout — cache MUST stay empty.
        await act(async () => {
          resolvePost({ ...review, checkoutLocked: true, reviewStatus: "locked" });
          await new Promise((r) => setTimeout(r, 30));
        });
        expect(
          queryClient.getQueryData(["checkout", DEMO_USERS.customer.id, bookingId]),
        ).toBeUndefined();
      });

      it("redirects operational roles from /checkout/:bookingId/review directly to /forbidden without calling Core", async () => {
        const requestAuthorized = vi.fn();
        const { router } = renderApp({
          initialEntries: [reviewPath],
          initialAuthState: authedState(DEMO_USERS.staff),
          authApi: { requestAuthorized },
        });
        await waitFor(() =>
          expect(router.state.location.pathname).toBe("/forbidden"),
        );
        expect(requestAuthorized).not.toHaveBeenCalled();
      });
    });
  });
  it("opens optional concessions and reviews prefilled contact before locking", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn(async (url, opts) =>
      url.includes("concession-options")
        ? { items: [], totalItems: 0 }
        : opts?.method === "POST"
          ? { ...review, checkoutLocked: true, reviewStatus: "locked" }
          : review,
    );
    renderApp({
      initialEntries: [concessionsPath],
      initialAuthState: authedState(DEMO_USERS.customer),
      authApi: { requestAuthorized },
    });
    expect(await screen.findByText(/Chưa có combo/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Tiếp tục/ }));
    expect(await screen.findByDisplayValue("an@example.test")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Xác nhận/ }));
    expect(await screen.findByText(/Đặt chỗ đã được khóa/)).toBeVisible();
    expect(requestAuthorized.mock.calls.find(([, opts]) => opts?.method === "POST")[1].body).toEqual({
      expectedVersion: "b1",
      reviewVersion: "q1",
    });
  });
  beforeEach(() => vi.stubGlobal("WebSocket", class { constructor() { throw new Error("Offline feed"); } }));
  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  describe.each(["Guest", "Customer"])("locked seat recovery for %s", (actor) => {
    const customer = actor === "Customer";
    const key = `cinema:seat-booking:${customer ? DEMO_USERS.customer.id : "guest"}:${id}`;
    const reviewPath = `/checkout/${bookingId}/review`;

    async function backToSeats() {
      const locked = { ...review, heldUnitIds: [unitId], checkoutLocked: true, reviewStatus: "locked",
        holdExpiresAt: "2030-12-20T11:00:02Z" };
      const held = { ...snapshot, units: [{ ...snapshot.units[0], status: "held" }] };
      const requestAuthorized = vi.fn().mockImplementation(async (path) =>
        path === `/bookings/${bookingId}` ? locked : held);
      sessionStorage.setItem(key, bookingId);
      const { router } = renderApp({
        initialEntries: [seatPath, reviewPath],
        initialAuthState: customer ? authedState(DEMO_USERS.customer) : undefined,
        authApi: { requestAuthorized },
      });
      await screen.findByText(/Đặt chỗ đã được khóa/);
      await act(async () => { await router.navigate(-1); });
      expect(await screen.findByRole("button", { name: /A1.*Bạn đang giữ/ })).toBeDisabled();
      return { router, requestAuthorized };
    }

    afterEach(() => vi.useRealTimers());

    it("blocks a new hold while the authorized booking read is pending", async () => {
      sessionStorage.setItem(key, bookingId);
      let finish;
      const pending = new Promise((resolve) => { finish = resolve; });
      const requestAuthorized = vi.fn(async (path) => path.startsWith("/bookings/") ? pending : snapshot);
      renderApp({ initialEntries: [seatPath], authApi: { requestAuthorized },
        initialAuthState: customer ? authedState(DEMO_USERS.customer) : undefined });
      const seat = await screen.findByRole("button", { name: /A1/ });
      expect(seat).toBeDisabled();
      await act(async () => finish({ ...review, checkoutLocked: true, reviewStatus: "ineligible", heldUnitIds: [] }));
      expect(sessionStorage.getItem(key)).toBeNull();
      expect(screen.queryByRole("button", { name: "Quay lại xem đặt chỗ" })).toBeNull();
      expect(seat).toBeEnabled();
    });

    it.each(["online", "retry"])("revalidates a failed booking read on %s before allowing any writes", async (trigger) => {
      sessionStorage.setItem(key, bookingId);
      let offline = true;
      const requestAuthorized = vi.fn().mockImplementation(async (path) => {
        if (path !== `/bookings/${bookingId}`) return snapshot;
        if (offline) throw Object.assign(new Error("Unavailable"), { status: 503 });
        return { ...review, heldUnitIds: [unitId], checkoutLocked: true, reviewStatus: "locked" };
      });
      renderApp({ initialEntries: [seatPath], authApi: { requestAuthorized },
        initialAuthState: customer ? authedState(DEMO_USERS.customer) : undefined });
      await screen.findByText(/Không thể xác minh chỗ đang giữ/);
      expect(await screen.findByRole("button", { name: /A1/ })).toBeDisabled();
      offline = false;
      if (trigger === "online") {
        await act(async () => { window.dispatchEvent(new Event("online")); });
      } else {
        await userEvent.setup().click(screen.getByRole("button", { name: "Thử lại" }));
      }
      expect(await screen.findByRole("button", { name: "Quay lại xem đặt chỗ" })).toBeEnabled();
      expect(screen.queryByText(/Không thể xác minh chỗ đang giữ/)).toBeNull();
      expect(requestAuthorized.mock.calls.filter(([path]) => path === `/bookings/${bookingId}`)).toHaveLength(2);
      expect(requestAuthorized.mock.calls.some(([, opts]) => opts?.method === "POST")).toBe(false);
    });

    it("returns to the same read-only review without any write", async () => {
      const { router, requestAuthorized } = await backToSeats();
      expect(screen.getByText("Đặt chỗ đã được khóa và không thể đổi ghế.")).toBeVisible();
      const resume = screen.getByRole("button", { name: "Quay lại xem đặt chỗ" });
      resume.focus();
      await userEvent.setup().keyboard("{Enter}");
      expect(await screen.findByLabelText(/Email nhận vé/)).toHaveAttribute("readonly");
      expect(screen.getByText(/Đặt chỗ đã được khóa/)).toBeVisible();
      expect(router.state.location.pathname).toBe(reviewPath);
      expect(requestAuthorized.mock.calls.some(([, opts]) => opts?.method === "POST")).toBe(false);
    });

    it("rejects an in-flight pre-expiry snapshot before enabling new holds", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
      const { requestAuthorized } = await backToSeats();
      let finish;
      const pending = new Promise((resolve) => { finish = resolve; });
      requestAuthorized.mockClear().mockReturnValueOnce(pending)
        .mockResolvedValue({ ...snapshot, serverTime: "2030-12-20T11:00:02Z",
          units: [{ ...snapshot.units[0], status: "booked" }] });
      window.dispatchEvent(new Event("focus"));
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      await act(async () => finish(snapshot));
      expect(requestAuthorized).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("button", { name: /A1/ })).toBeDisabled();
    });

    it.each(["available", "booked", "closed"])("refreshes at expiry with %s seats", async (status) => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
      const { requestAuthorized } = await backToSeats();
      const fresh = { ...snapshot, seatVersion: "2", serverTime: "2030-12-20T11:00:02Z",
        showtime: { ...snapshot.showtime, bookable: status !== "closed" },
        units: [{ ...snapshot.units[0], status: status === "booked" ? "booked" : "available" }] };
      requestAuthorized.mockClear().mockResolvedValue(fresh);
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(sessionStorage.getItem(key)).toBeNull();
      expect(requestAuthorized).toHaveBeenCalledWith(customer ? seatPath : seatPath + "?checkout=true",
        expect.anything(), customer ? "in-memory-jwt" : null);
      expect(screen.getByText(/Đã hết thời gian giữ ghế/)).toBeVisible();
      expect(screen.getByText("Chưa chọn ghế")).toBeVisible();
      const seat = screen.getByRole("button", { name: /A1/ });
      const submit = screen.getByRole("button", { name: "Giữ ghế" });
      expect(submit).toBeDisabled();
      if (status !== "available") {
        expect(seat).toBeDisabled();
        return;
      }
      requestAuthorized.mockResolvedValueOnce({ bookingId: "new", showtimeId: id, unitIds: [unitId],
        bookingVersion: "b2", serverTime: fresh.serverTime, expiresAt: "2030-12-20T11:10:02Z" });
      const user = userEvent.setup();
      await user.click(seat);
      await user.click(submit);
      expect(requestAuthorized.mock.calls.find(([url]) => url.endsWith("/holds"))?.[1].body)
        .toEqual({ unitIds: [unitId] });
      expect(sessionStorage.getItem(key)).toBe("new");
    });
  });

  it("supports keyboard selection, shows a server hold and continues to the authorized checkout route", async () => {
    const held = { bookingId, showtimeId: id, unitIds: [unitId], bookingVersion: "b1", serverTime: snapshot.serverTime, expiresAt: "2030-12-20T11:10:00Z" };
    const requestAuthorized = vi.fn().mockImplementation((path) => path.endsWith("/holds") ? held : path.includes("concession-options") ? { items:[], totalItems:0 } : path.startsWith("/bookings/") ? review : snapshot);
    const { router } = renderApp({ initialEntries: [seatPath], initialAuthState: authedState(DEMO_USERS.customer),
      authApi: { requestAuthorized },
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
    expect(await screen.findByRole("heading", { name: "Chọn combo bắp nước (Tùy chọn)" })).toBeInTheDocument();
  });

  it("limits a hold to eight physical seats and counts a Couple as two", async () => {
    const seat = (name, gridX, gridY, seatType = "regular") => ({ ...snapshot.units[0].slots[0], label: name,
      rowLabel: name[0], seatNumber: gridX + 1, segmentOrder: gridX, gridX, gridY, seatType,
      coupleGroup: seatType === "couple" ? "B-couple" : null });
    const units = [
      ...Array.from({ length: 10 }, (_, x) => ({ unitId: `a${x}`, seatType: "regular", status: "available", slots: [seat(`A${x + 1}`, x, 0)] })),
      { unitId: "pair", seatType: "couple", status: "available", slots: [seat("B1", 0, 1, "couple"), seat("B2", 1, 1, "couple")] },
    ];
    const requestAuthorized = vi.fn().mockResolvedValue({ ...snapshot, units });
    renderApp({ initialEntries: [seatPath], initialAuthState: authedState(DEMO_USERS.customer), authApi: { requestAuthorized } });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^B1 \/ B2,/ }));
    for (let number = 1; number <= 6; number++) await user.click(screen.getByRole("button", { name: new RegExp(`^A${number},`) }));
    const submit = screen.getByRole("button", { name: "Giữ ghế" });
    expect(screen.getByText("Đã chọn 8/8 ghế")).toBeVisible();
    expect(submit).toBeEnabled();
    const ninth = screen.getByRole("button", { name: /^A7,/ });
    await user.click(ninth);
    expect(screen.getByText(/tối đa 8 ghế/i)).toBeVisible();
    expect(submit).toBeDisabled();
    await user.click(ninth);
    expect(screen.queryByText(/tối đa 8 ghế/i)).toBeNull();
    expect(submit).toBeEnabled();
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
