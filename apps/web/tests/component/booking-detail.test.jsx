import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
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

function ChangeAccount() {
  const { setAuthenticatedSession } = useAuthSession();
  return <button onClick={() => setAuthenticatedSession(auth("other"))}>Đổi tài khoản</button>;
}

/** @param {typeof fetch} fetchImpl @param {{state?: import('../../src/features/auth/auth-reducer.js').AuthState, entry?: import('react-router').InitialEntry}} [options] */
function mount(fetchImpl, { state = auth(), entry = detailPath } = {}) {
  vi.stubGlobal("fetch", fetchImpl);
  const router = createMemoryRouter(createAppRoutes(), { initialEntries: [entry] });
  render(<QueryClientProvider client={new QueryClient()}>
    <AuthSessionProvider initialState={state} skipBootstrap>
      <ChangeAccount />
      <RouterProvider router={router} />
    </AuthSessionProvider>
  </QueryClientProvider>);
  return router;
}

afterEach(() => vi.unstubAllGlobals());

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
  const api = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { settle = resolve; }))
    .mockResolvedValueOnce(Response.json({}, { status: 404 }));
  mount(api);
  await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole("button", { name: "Đổi tài khoản" }));
  expect(await screen.findByText(/Xác minh lại để xem đặt chỗ/)).toBeVisible();
  await act(async () => settle(Response.json(detail)));
  expect(screen.queryByText(/CBS-8F4K2M/)).not.toBeInTheDocument();
  expect(screen.queryAllByRole("img", { name: /mã qr/i })).toHaveLength(0);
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
  const clock = vi.spyOn(Date, "now").mockReturnValue(expiresAt);
  try {
    fireEvent(document, new Event("visibilitychange"));
    expect(await screen.findByText(/Xác minh lại để xem đặt chỗ/)).toBeVisible();
    expect(screen.queryAllByRole("img", { name: /mã qr/i })).toHaveLength(0);
  } finally {
    clock.mockRestore();
  }
});
