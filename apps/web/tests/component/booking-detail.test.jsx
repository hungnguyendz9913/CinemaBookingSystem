import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { createAuthApi } from "../../src/features/auth/api.js";
import { AuthSessionProvider, useAuthSession } from "../../src/features/auth/auth-context.jsx";
import { createAppRoutes } from "../../src/routes/router.jsx";

const bookingId = "00000000-0000-4000-8000-000000000072";
const detailPath = `/bookings/${bookingId}`;
/** @type {import('../../src/features/auth/auth-reducer.js').AuthState} */
const guest = { status: "unauthenticated", accessToken: null, expiresAt: null, user: null, lastReason: null, refreshBlocked: false };
/** @returns {import('../../src/features/auth/auth-reducer.js').AuthState} */
const auth = (id = "owner") => ({ ...guest, status: "authenticated", accessToken: `${id}-bearer`, user: { id, role: "customer", fullName: "Khách Hàng", email: `${id}@example.test`, cinemaClusterId: null } });
const ticketIds = ["TK-regular-01", "TK-couple-02"];
const summary = { movieTitle: "Đêm Mưa", cinemaName: "Rạp Phố", scheduledStart: "2026-12-31T13:00:00Z", status: "confirmed" };
const detail = {
  ...summary, bookingId, bookingCode: "CBS-8F4K2M", roomName: "Phòng chiếu 01", format: "2d", durationMinutes: 131,
  maskedName: null, maskedEmail: "g***@example.test", totalVnd: 265000, refundStatus: "none",
  emailStatus: "failed", cancellation: { eligible: true, reason: null },
  seats: [{ seatLabels: ["C1", "C2"], seatType: "couple", amountVnd: 200000 }],
  concessions: [{ name: "Combo Bắp Ngọt", quantity: 1, unitPriceVnd: 65000 }],
  tickets: [
    { ticketId: ticketIds[0], seatLabels: ["A1"], seatType: "regular", status: "valid", qrPayload: "qr-regular" },
    { ticketId: ticketIds[1], seatLabels: ["C1", "C2"], seatType: "couple", status: "valid", qrPayload: "qr-couple" },
  ],
};
const cancellation = { bookingId, status: "cancelled", cancelledAt: "2026-12-29T10:04:00Z", refundStatus: "required" };
const cancelledDetail = { ...detail, status: "cancelled", cancellation: { eligible: false, reason: "BOOKING_NOT_CONFIRMED" } };
const refreshDetail = () => fireEvent.click(screen.getByRole("button", { name: "Làm mới trạng thái" }));

async function confirmCancellation() {
  const dialog = await openCancellation();
  fireEvent.click(within(dialog).getByRole("button", { name: "Xác nhận hủy đặt vé" }));
}

function ChangeAccount() {
  const { setAuthenticatedSession } = useAuthSession();
  return <button onClick={() => setAuthenticatedSession(auth("other"))}>Đổi tài khoản</button>;
}

/** @param {typeof fetch} fetchImpl @param {{state?: import('../../src/features/auth/auth-reducer.js').AuthState, entry?: import('react-router').InitialEntry}} [options] */
function mount(fetchImpl, { state = auth(), entry = detailPath } = {}) {
  vi.stubGlobal("fetch", fetchImpl);
  const router = createMemoryRouter(createAppRoutes(), { initialEntries: [entry] });
  render(<QueryClientProvider client={new QueryClient()}>
    <AuthSessionProvider initialState={state} authApi={createAuthApi(fetchImpl)} skipBootstrap>
      <ChangeAccount />
      <RouterProvider router={router} />
    </AuthSessionProvider>
  </QueryClientProvider>);
  return router;
}

afterEach(() => vi.unstubAllGlobals());

const detailApiPath = `/api/v1${detailPath}/detail`;
const cancelApiPath = `/api/v1${detailPath}/cancel`;
const refreshApiPath = "/api/v1/auth/refresh";
const ownerTokenExpired = () => Response.json({ code: "AUTH_TOKEN_EXPIRED" }, { status: 401 });
const renewedOwnerSession = () => Response.json({
  accessToken: "renewed-owner-bearer", expiresInSeconds: 900, user: auth().user,
});

it.each(["initial", "manual"])("renews the owner session on the %s detail read", async (when) => {
  const api = vi.fn();
  if (when === "manual") api.mockResolvedValueOnce(Response.json(detail));
  api.mockResolvedValueOnce(ownerTokenExpired()).mockResolvedValueOnce(renewedOwnerSession())
    .mockResolvedValueOnce(Response.json({ ...detail, movieTitle: "Bản chi tiết mới" }));
  mount(api);
  if (when === "manual") {
    await screen.findByText(/Đêm Mưa/);
    refreshDetail();
  }
  expect(await screen.findByText(/Bản chi tiết mới/)).toBeVisible();
  expect(api.mock.calls.map(([path]) => path)).toEqual([
    ...(when === "manual" ? [detailApiPath] : []), detailApiPath, refreshApiPath, detailApiPath,
  ]);
  const [, options] = api.mock.lastCall;
  expect(options).toMatchObject({ credentials: "omit", headers: { Authorization: "Bearer renewed-owner-bearer" } });
  expect(options.headers).not.toHaveProperty("X-Booking-Access");
});

it("clears a revoked owner on the direct detail route without trying Guest checkout", async () => {
  const api = vi.fn().mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(Response.json({ code: "AUTH_SESSION_REVOKED" }, { status: 401 }));
  mount(api);
  await screen.findByText(/Đêm Mưa/);
  refreshDetail();
  await screen.findByText(/Xác minh lại để xem đặt chỗ/);
  expect(screen.queryByRole("img", { name: /mã qr/i })).not.toBeInTheDocument();
  expect(screen.getAllByRole("link", { name: "Đăng nhập" }).length).toBeGreaterThan(0);
  expect(api.mock.calls.map(([path]) => path)).toEqual([detailApiPath, detailApiPath]);
});

it("retries owner cancellation after renewal with the original key, body and signal", async () => {
  const api = vi.fn().mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(ownerTokenExpired()).mockResolvedValueOnce(renewedOwnerSession())
    .mockResolvedValueOnce(Response.json(cancellation))
    .mockResolvedValueOnce(Response.json({ ...cancelledDetail, refundStatus: "required" }));
  mount(api);
  await confirmCancellation();
  expect(await screen.findByText(/Đang chờ xác minh hoàn tiền/)).toBeVisible();
  expect(api.mock.calls.map(([path]) => path)).toEqual([
    detailApiPath, cancelApiPath, refreshApiPath, cancelApiPath, detailApiPath,
  ]);
  const first = api.mock.calls[1][1];
  const retry = api.mock.calls[3][1];
  const key = first.headers["Idempotency-Key"];
  expect(key).toBeTruthy();
  expect(retry).toMatchObject({
    method: "POST", credentials: "omit", body: JSON.stringify({ confirm: true }),
    headers: { Authorization: "Bearer renewed-owner-bearer", "Idempotency-Key": key },
  });
  expect(retry.signal).toBe(first.signal);
  expect(screen.queryByRole("img", { name: /mã qr/i })).not.toBeInTheDocument();
});

it.each(["AUTH_SESSION_REVOKED", "AUTH_UNAUTHORIZED"])("clears owner cancellation if renewal returns %s", async (code) => {
  const api = vi.fn().mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(ownerTokenExpired()).mockResolvedValueOnce(Response.json({ code }, { status: 401 }));
  mount(api);
  await confirmCancellation();
  await screen.findByText(/Xác minh lại để xem đặt chỗ/);
  expect(screen.queryByRole("img", { name: /mã qr/i })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Hủy đặt vé" })).not.toBeInTheDocument();
  expect(api.mock.calls.map(([path]) => path)).toEqual([detailApiPath, cancelApiPath, refreshApiPath]);
});

it("discards the old cancellation when the account changes during renewal", async () => {
  let finishRefresh;
  const api = vi.fn().mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(ownerTokenExpired())
    .mockImplementationOnce(() => new Promise((resolve) => { finishRefresh = resolve; }));
  mount(api);
  await confirmCancellation();
  await waitFor(() => expect(api.mock.calls.map(([path]) => path)).toContain(refreshApiPath));
  fireEvent.click(screen.getByRole("button", { name: "Đổi tài khoản" }));
  await screen.findByText(/Xác minh lại để xem đặt chỗ/);
  await act(async () => finishRefresh(renewedOwnerSession()));
  expect(api.mock.calls.map(([path]) => path)).toEqual([detailApiPath, cancelApiPath, refreshApiPath]);
  expect(screen.queryByRole("img", { name: /mã qr/i })).not.toBeInTheDocument();
});

async function openCancellation() {
  const trigger = await screen.findByRole("button", { name: "Hủy đặt vé" });
  trigger.focus();
  fireEvent.click(trigger);
  return screen.getByRole("dialog", { name: "Xác nhận hủy đặt vé" });
}

it("shows the whole locked booking in an accessible confirmation and dismisses without writing", async () => {
  const api = vi.fn().mockResolvedValueOnce(Response.json(detail));
  mount(api);
  const dialog = await openCancellation();
  expect(within(dialog).getByText(/CBS-8F4K2M/)).toBeVisible();
  expect(within(dialog).getByText(/Đêm Mưa/)).toBeVisible();
  expect(within(dialog).getByText(/C1, C2/)).toBeVisible();
  expect(within(dialog).getByText(/1× Combo Bắp Ngọt/)).toBeVisible();
  expect(within(dialog).getByText(/265\.000/)).toBeVisible();
  const safeAction = within(dialog).getByRole("button", { name: "Giữ đặt chỗ" });
  expect(safeAction).toHaveFocus();
  await userEvent.tab({ shift: true });
  expect(within(dialog).getByRole("list", { name: "Ghế và bắp nước trong đơn" })).toHaveFocus();
  await userEvent.tab({ shift: true });
  expect(within(dialog).getByRole("button", { name: "Xác nhận hủy đặt vé" })).toHaveFocus();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(dialog).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Hủy đặt vé" })).toHaveFocus();
  const reopened = await openCancellation();
  fireEvent.click(within(reopened).getByRole("button", { name: "Giữ đặt chỗ" }));
  expect(reopened).not.toBeInTheDocument();
  expect(api).toHaveBeenCalledTimes(1);
});

it("routes an eligible checkout-cookie visitor to verification without carrying the code", async () => {
  const api = vi.fn().mockResolvedValueOnce(Response.json(detail));
  mount(api, { state: guest });
  expect(await screen.findByRole("link", { name: "Xác minh để hủy đặt vé" })).toHaveAttribute("href", "/booking-lookup");
  expect(screen.queryByRole("button", { name: "Hủy đặt vé" })).not.toBeInTheDocument();
  expect(api).toHaveBeenCalledTimes(1);
});

it("does not offer a destructive action when Core reports ineligibility", async () => {
  mount(vi.fn().mockResolvedValueOnce(Response.json({ ...detail, cancellation: { eligible: false, reason: "SHOWTIME_CLOSED" } })));
  await screen.findByRole("heading", { name: /CBS-8F4K2M/ });
  expect(screen.queryByRole("button", { name: "Hủy đặt vé" })).not.toBeInTheDocument();
});

it("sends one owner mutation and immediately invalidates QR while the status read is still outstanding", async () => {
  let finishPost;
  let finishRead;
  const api = vi.fn().mockResolvedValueOnce(Response.json(detail))
    .mockImplementationOnce(() => new Promise((resolve) => { finishPost = resolve; }))
    .mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
  mount(api);
  const confirm = within(await openCancellation()).getByRole("button", { name: "Xác nhận hủy đặt vé" });
  act(() => { confirm.click(); confirm.click(); });
  expect(api).toHaveBeenCalledTimes(2);
  expect(api.mock.calls[1]).toMatchObject([`/api/v1${detailPath}/cancel`, {
    method: "POST", credentials: "omit", cache: "no-store", body: '{"confirm":true}',
    headers: { Authorization: "Bearer owner-bearer", "Idempotency-Key": expect.any(String) },
  }]);
  expect(api.mock.calls[1][1].headers).not.toHaveProperty("X-Booking-Access");
  expect(screen.getByText(/Đang xử lý yêu cầu hủy/)).toBeVisible();
  await act(async () => finishPost(Response.json(cancellation)));
  expect(api.mock.calls[2][1].method).toBe("GET");
  expect(screen.getByRole("heading", { name: /CBS-8F4K2M/ })).toHaveFocus();
  expect(screen.queryAllByRole("img", { name: /mã qr/i })).toHaveLength(0);
  expect(screen.getByText(/TK-couple-02/)).toBeVisible();
  expect(screen.getAllByText(/265\.000/).length).toBeGreaterThan(0);
  expect(screen.getByText(/Đang chờ xác minh hoàn tiền/)).toBeVisible();
  expect(screen.queryByText(/Đã hoàn tiền giả lập/)).not.toBeInTheDocument();
  await act(async () => finishRead(Response.json({}, { status: 503 })));
  expect(screen.getByText(/Không thể làm mới trạng thái/)).toBeVisible();
  expect(screen.getByText(/Đang chờ xác minh hoàn tiền/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Hủy đặt vé" })).not.toBeInTheDocument();
});

it.each([
  ["a lost response", () => Promise.reject(new DOMException("Timed out", "TimeoutError"))],
  ["an invalid success", () => Promise.resolve(Response.json({ ...cancellation, bookingId: "wrong" }))],
  ["a non-ISO receipt date", () => Promise.resolve(Response.json({ ...cancellation, cancelledAt: "2026" }))],
  ["a server outage", () => Promise.resolve(Response.json({}, { status: 503 }))],
  ["an operation pending", () => Promise.resolve(Response.json({ code: "OPERATION_PENDING" }, { status: 409, headers: { "Retry-After": "1" } }))],
])("reconciles %s before offering an explicit same-key retry", async (_failure, respond) => {
  const api = vi.fn().mockResolvedValueOnce(Response.json(detail)).mockImplementationOnce(respond)
    .mockResolvedValueOnce(Response.json(detail)).mockResolvedValueOnce(Response.json(cancellation))
    .mockResolvedValueOnce(Response.json({ ...cancelledDetail, refundStatus: "required" }));
  mount(api);
  await confirmCancellation();
  const retry = await screen.findByRole("button", { name: "Gửi lại yêu cầu hủy" });
  expect(api.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "POST", "GET"]);
  expect(screen.queryByRole("button", { name: "Hủy đặt vé" })).not.toBeInTheDocument();
  if (_failure === "an operation pending") expect(retry).toBeDisabled();
  await waitFor(() => expect(retry).toBeEnabled());
  fireEvent.click(retry);
  await screen.findByText(/Toàn bộ vé điện tử/);
  expect(api.mock.calls[3][1].headers["Idempotency-Key"]).toBe(api.mock.calls[1][1].headers["Idempotency-Key"]);
});

it("blocks replay after a failed read and settles a later cancelled read without sending again", async () => {
  const api = vi.fn().mockResolvedValueOnce(Response.json(detail)).mockRejectedValueOnce(new Error("network"))
    .mockResolvedValueOnce(Response.json({}, { status: 503 })).mockResolvedValueOnce(Response.json(cancelledDetail));
  mount(api);
  await confirmCancellation();
  await screen.findByText(/Không thể làm mới trạng thái/);
  expect(screen.queryByRole("button", { name: /Gửi lại yêu cầu hủy|^Hủy đặt vé$/ })).not.toBeInTheDocument();
  refreshDetail();
  await screen.findByText(/Toàn bộ vé điện tử/);
  expect(screen.queryByText(/Trạng thái hoàn tiền giả lập/)).not.toBeInTheDocument();
  expect(api.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "POST", "GET", "GET"]);
});

it.each([
  ["SHOWTIME_CLOSED", "SHOWTIME_CLOSED", /Suất chiếu đã đóng/],
  ["CONFLICT", "TICKET_CHECKED_IN", /không còn đủ điều kiện hủy/],
  ["IDEMPOTENCY_CONFLICT", "BOOKING_NOT_CONFIRMED", /xung đột với một yêu cầu trước đó/],
])("refreshes a definitive %s refusal and respects Core eligibility", async (code, reason, message) => {
  const api = vi.fn().mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(Response.json({ code }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ...detail, cancellation: { eligible: false, reason } }));
  mount(api);
  await confirmCancellation();
  expect(await screen.findByText(message)).toBeVisible();
  await waitFor(() => expect(api.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "POST", "GET"]));
  expect(screen.queryByRole("button", { name: /Gửi lại yêu cầu hủy|^Hủy đặt vé$/ })).not.toBeInTheDocument();
});

it("honors a rate limit before a fresh confirmation issues a new key", async () => {
  await import("../../src/features/booking-lookup/booking-detail.jsx");
  const api = vi.fn().mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(Response.json({}, { status: 429, headers: { "Retry-After": "1" } }))
    .mockResolvedValueOnce(Response.json(detail)).mockResolvedValueOnce(Response.json(cancellation))
    .mockResolvedValueOnce(Response.json(cancelledDetail));
  mount(api);
  const dialog = await openCancellation();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  let clockOffset = 0;
  const clock = vi.spyOn(Date, "now").mockImplementation(() => new Date().getTime() - clockOffset);
  const action = () => screen.getByRole("button", { name: "Hủy đặt vé" });
  try {
    fireEvent.click(within(dialog).getByRole("button", { name: "Xác nhận hủy đặt vé" }));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText(/quá nhiều yêu cầu hủy/)).toBeVisible();
    expect(api.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "POST", "GET"]);

    // Model a timer firing one millisecond before the wall-clock deadline.
    clockOffset = 1;
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(action()).toBeDisabled();
    expect(api).toHaveBeenCalledTimes(3);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(action()).toBeEnabled();
    expect(api).toHaveBeenCalledTimes(3);
  } finally {
    clock.mockRestore();
    vi.useRealTimers();
  }
  await confirmCancellation();
  await screen.findByText(/Toàn bộ vé điện tử/);
  expect(api.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "POST", "GET", "POST", "GET"]);
  expect(JSON.parse(api.mock.calls[3][1].body)).toEqual({ confirm: true });
  expect(api.mock.calls[3][1].headers["Idempotency-Key"]).not.toBe(api.mock.calls[1][1].headers["Idempotency-Key"]);
}, 15_000);

it.each([401, 403, 404])("disposes private state after a denied cancellation (%s)", async (status) => {
  const api = vi.fn().mockResolvedValueOnce(Response.json(detail)).mockResolvedValueOnce(Response.json({}, { status }));
  mount(api);
  await confirmCancellation();
  await screen.findByText(/Xác minh lại để xem đặt chỗ/);
  expect(screen.queryByText(/CBS-8F4K2M|TK-couple-02/)).not.toBeInTheDocument();
  expect(api).toHaveBeenCalledTimes(2);
});

it("aborts the mutation and ignores a late success after an account change", async () => {
  let settle;
  const api = vi.fn().mockResolvedValueOnce(Response.json(detail))
    .mockImplementationOnce(() => new Promise((resolve) => { settle = resolve; }));
  mount(api);
  await confirmCancellation();
  fireEvent.click(screen.getByRole("button", { name: "Đổi tài khoản" }));
  await screen.findByText(/Xác minh lại để xem đặt chỗ/);
  expect(api.mock.calls[1][1].signal.aborted).toBe(true);
  await act(async () => settle(Response.json(cancellation)));
  expect(screen.queryByText(/CBS-8F4K2M|TK-couple-02/)).not.toBeInTheDocument();
  expect(api).toHaveBeenCalledTimes(2);
});

it("aborts a pending cancellation when the owner leaves the detail route", async () => {
  let settle;
  const api = vi.fn().mockResolvedValueOnce(Response.json(detail))
    .mockImplementationOnce(() => new Promise((resolve) => { settle = resolve; }));
  const router = mount(api);
  await confirmCancellation();
  await act(async () => router.navigate("/booking-lookup"));
  expect(api.mock.calls[1][1].signal.aborted).toBe(true);
  await act(async () => settle(Response.json(cancellation)));
  expect(screen.getByRole("heading", { name: /Tra cứu vé bằng mã đặt chỗ/ })).toBeVisible();
  expect(screen.queryByRole("img", { name: /mã qr/i })).not.toBeInTheDocument();
  expect(api).toHaveBeenCalledTimes(2);
});

it("renders verified refund progress without bringing tickets or cancellation back", async () => {
  const api = vi.fn().mockResolvedValueOnce(Response.json({ ...cancelledDetail, refundStatus: "required" }))
    .mockResolvedValueOnce(Response.json({ ...cancelledDetail, refundStatus: "completed" }))
    .mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(Response.json({ ...cancelledDetail, refundStatus: "required" }))
    .mockResolvedValueOnce(Response.json({}, { status: 404 }));
  mount(api);
  const pending = await screen.findByText(/Đang chờ xác minh hoàn tiền/);
  const refundPanel = screen.getAllByRole("status").find((region) => region.contains(pending));
  expect(refundPanel).toHaveTextContent(/Trạng thái hoàn tiền giả lập/);
  expect(pending).toHaveTextContent(/265\.000/);
  expect(pending.parentElement).toHaveClass("bg-[var(--warning-bg)]");
  refreshDetail();
  const completed = await within(refundPanel).findByText(/Đã hoàn tiền giả lập/);
  expect(completed).toHaveTextContent(/265\.000/);
  expect(completed.parentElement).toHaveClass("bg-[var(--success-bg)]");
  for (const calls of [3, 4]) {
    refreshDetail();
    await waitFor(() => expect(api).toHaveBeenCalledTimes(calls));
    await waitFor(() => expect(screen.getByRole("button", { name: "Làm mới trạng thái" })).toBeEnabled());
    expect(screen.getByText(/Đã hoàn tiền giả lập/)).toBeVisible();
    expect(screen.queryAllByRole("img", { name: /mã qr/i })).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Hủy đặt vé" })).not.toBeInTheDocument();
  }
  refreshDetail();
  await screen.findByText(/Xác minh lại để xem đặt chỗ/);
  expect(screen.queryByText(/Đã hoàn tiền giả lập/)).not.toBeInTheDocument();
});

it("reads owner detail, displays the retained prices and renders only one QR for the Couple pair", async () => {
  const api = vi.fn().mockImplementation(() => Promise.resolve(Response.json(detail)));
  mount(api);
  expect(await screen.findByRole("heading", { name: /Chi tiết đặt chỗ CBS-8F4K2M/ })).toBeVisible();
  expect(screen.getAllByRole("img", { name: /mã qr/i })).toHaveLength(2);
  expect(screen.getByText(/265\.000/)).toBeVisible();
  expect(screen.getByText(/g\*\*\*@example\.test/)).toBeVisible();
  expect(screen.getByText(/Gửi email thất bại/)).toBeVisible();
  expect(screen.getByRole("link", { name: "Quay lại lịch sử đặt vé" })).toHaveAttribute("href", "/account/bookings");
  expect(api).toHaveBeenCalledExactlyOnceWith(`/api/v1${detailPath}/detail`, expect.objectContaining({
    cache: "no-store", headers: expect.objectContaining({ Authorization: "Bearer owner-bearer" }),
  }));
});

it("uses checkout cookie only and refreshes to cancelled detail without reusable QR", async () => {
  const checkedIn = { ...detail, tickets: [detail.tickets[0], { ...detail.tickets[1], status: "checked_in" }] };
  const api = vi.fn().mockResolvedValueOnce(Response.json(checkedIn)).mockResolvedValueOnce(Response.json({ ...detail, status: "cancelled" }));
  mount(api, { state: guest, entry: { pathname: detailPath, state: { bookingOrigin: "result" } } });
  expect(await screen.findByRole("heading", { name: /Chi tiết đặt chỗ CBS-8F4K2M/ })).toBeVisible();
  expect(screen.getByRole("link", { name: "Quay lại kết quả đặt vé" })).toHaveAttribute("href", `/checkout/${bookingId}/result`);
  expect(api.mock.calls[0][1].credentials).toBe("include");
  expect(api.mock.calls[0][1].headers).not.toHaveProperty("Authorization");
  expect(api.mock.calls[0][1].headers).not.toHaveProperty("X-Booking-Access");
  expect(screen.getAllByRole("img", { name: /mã qr/i })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Làm mới trạng thái" }));
  expect(await screen.findByText(/Toàn bộ vé điện tử/)).toBeVisible();
  expect(screen.queryAllByRole("img", { name: /mã qr/i })).toHaveLength(0);
  expect(screen.getByText(/TK-couple-02/)).toBeVisible();
});

it.each([401, 403, 404])("clears private detail on denied refresh (%s), with no alternate credential", async (status) => {
  const api = vi.fn().mockResolvedValueOnce(Response.json(detail)).mockResolvedValueOnce(Response.json({ message: "foreign owner" }, { status }));
  mount(api);
  expect(await screen.findByRole("heading", { name: /Chi tiết đặt chỗ CBS-8F4K2M/ })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Làm mới trạng thái" }));
  expect(await screen.findByText(/Xác minh lại để xem đặt chỗ/)).toBeVisible();
  expect(screen.queryAllByRole("img", { name: /mã qr/i })).toHaveLength(0);
  expect(screen.queryByText(/foreign owner/)).not.toBeInTheDocument();
  expect(api).toHaveBeenCalledTimes(2);
});

it("ignores a late response from the previous account", async () => {
  let settle;
  const api = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { settle = resolve; }));
  mount(api);
  await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole("button", { name: "Đổi tài khoản" }));
  expect(await screen.findByText(/Xác minh lại để xem đặt chỗ/)).toBeVisible();
  expect(api.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => settle(Response.json(detail)));
  expect(screen.queryByText(/CBS-8F4K2M/)).not.toBeInTheDocument();
  expect(screen.queryAllByRole("img", { name: /mã qr/i })).toHaveLength(0);
  expect(api).toHaveBeenCalledTimes(1);
});

it("requires a new lookup after reloading an OTP-origin URL without its in-memory grant", async () => {
  const api = vi.fn();
  mount(api, { entry: { pathname: detailPath, state: { bookingOrigin: "lookup" } } });
  expect(await screen.findByText(/Xác minh lại để xem đặt chỗ/)).toBeVisible();
  expect(api).not.toHaveBeenCalled();
});

it("uses only the OTP credential even for a signed-in customer and removes QR on expiry", async () => {
  const expiresAt = Date.now() + 30_000;
  const api = vi.fn()
    .mockResolvedValueOnce(Response.json(summary))
    .mockResolvedValueOnce(Response.json({ challengeId: bookingId, expiresAt: new Date(expiresAt), resendAvailableAt: new Date(expiresAt) }))
    .mockResolvedValueOnce(Response.json({ bookingId, bookingAccessToken: "in-memory-proof", expiresAt: new Date(expiresAt) }))
    .mockResolvedValueOnce(Response.json(detail));
  mount(api, { entry: "/booking-lookup" });
  fireEvent.change(await screen.findByLabelText(/Mã đặt chỗ/), { target: { value: "CBS-8F4K2M" } });
  fireEvent.click(screen.getByRole("button", { name: "Tra cứu đặt chỗ" }));
  fireEvent.click(await screen.findByRole("button", { name: "Gửi mã xác minh" }));
  fireEvent.change(await screen.findByLabelText(/Mã xác minh \(OTP\)/), { target: { value: "012345" } });
  fireEvent.click(screen.getByRole("button", { name: "Xác minh và xem vé" }));
  expect(await screen.findByRole("heading", { name: /Chi tiết đặt chỗ CBS-8F4K2M/ })).toBeVisible();
  expect(screen.getAllByRole("img", { name: /mã qr/i })).toHaveLength(2);
  expect(api.mock.calls[3][1]).toMatchObject({ credentials: "omit", headers: { "X-Booking-Access": "in-memory-proof" } });
  expect(api.mock.calls[3][1].headers).not.toHaveProperty("Authorization");
  const dialog = await openCancellation();
  const clock = vi.spyOn(Date, "now").mockReturnValue(expiresAt);
  try {
    fireEvent(document, new Event("visibilitychange"));
    expect(await screen.findByText(/Xác minh lại để xem đặt chỗ/)).toBeVisible();
    expect(dialog).not.toBeInTheDocument();
    expect(screen.queryAllByRole("img", { name: /mã qr/i })).toHaveLength(0);
  } finally {
    clock.mockRestore();
  }
});
