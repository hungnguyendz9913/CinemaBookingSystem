import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { createAppRoutes } from "../../src/routes/router.jsx";

const bookingId = "00000000-0000-4000-8000-000000000042";
const summary = { movieTitle: "Dòng Sông", cinemaName: "Rạp Phố", scheduledStart: "2026-12-31T13:00:00Z", status: "confirmed" };
/** @type {import('../../src/features/auth/auth-reducer.js').AuthState} */
const guest = { status: "unauthenticated", accessToken: null, expiresAt: null, user: null, lastReason: null, refreshBlocked: false };
const json = (value, status = 200, headers = {}) => Response.json(value, { status, headers });

function mount(fetchImpl) {
  vi.stubGlobal("fetch", fetchImpl);
  const router = createMemoryRouter(createAppRoutes({
    bookingDetailRoute: { element: <h1>Chi tiết đặt chỗ mẫu</h1> },
  }), { initialEntries: ["/booking-lookup"] });
  render(<QueryClientProvider client={new QueryClient()}>
    <AuthSessionProvider initialState={guest} skipBootstrap>
      <RouterProvider router={router} />
    </AuthSessionProvider>
  </QueryClientProvider>);
  return router;
}

async function lookup(code) {
  const input = await screen.findByLabelText(/Mã đặt chỗ/);
  fireEvent.change(input, { target: { value: code } });
  fireEvent.click(screen.getByRole("button", { name: "Tra cứu đặt chỗ" }));
  return input;
}

afterEach(() => vi.unstubAllGlobals());

it("preserves a trimmed code in the POST body and displays only the public summary", async () => {
  const api = vi.fn().mockResolvedValue(json({ ...summary, contactEmail: "private@example.test", qrPayload: "hidden-qr" }));
  const router = mount(api);
  await lookup("  CBS-Ab12  ");
  expect(await screen.findByText("Dòng Sông")).toBeVisible();
  expect(screen.getByText("Rạp Phố")).toBeVisible();
  expect(screen.queryByText(/private@example|hidden-qr/)).not.toBeInTheDocument();
  expect(api).toHaveBeenCalledExactlyOnceWith("/api/v1/booking-lookup", expect.objectContaining({
    method: "POST", cache: "no-store", body: JSON.stringify({ bookingCode: "CBS-Ab12" }),
  }));
  expect(router.state.location.search).toBe("");
});

it("associates the required booking code label and its help with the input", async () => {
  mount(vi.fn());
  const input = await screen.findByRole("textbox", { name: "Mã đặt chỗ" });
  expect(input).toBeRequired();
  expect(input).toHaveAccessibleDescription("Nhập chính xác mã đặt chỗ nhận được sau khi đặt vé.");
  const marker = document.querySelector('label[for="booking-code"] [aria-hidden="true"]');
  expect(marker).toBeVisible();
  expect(marker).toHaveTextContent("*");
});

it("marks the OTP as required and retains its label and focus after invalid proof", async () => {
  const api = vi.fn().mockResolvedValueOnce(json(summary)).mockResolvedValueOnce(json({
    challengeId: bookingId, expiresAt: new Date(Date.now() + 60000).toISOString(),
    resendAvailableAt: new Date(Date.now() + 30000).toISOString(),
  }, 202)).mockResolvedValueOnce(json({}, 422));
  mount(api);
  await lookup("CBS-1234");
  fireEvent.click(await screen.findByRole("button", { name: "Gửi mã xác minh" }));
  const input = await screen.findByRole("textbox", { name: "Mã xác minh (OTP)" });
  expect(input).toBeRequired();
  const marker = document.querySelector('label[for="booking-otp"] [aria-hidden="true"]');
  expect(marker).toBeVisible();
  expect(marker).toHaveTextContent("*");
  fireEvent.change(input, { target: { value: "012345" } });
  fireEvent.click(screen.getByRole("button", { name: "Xác minh và xem vé" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/Mã xác minh không hợp lệ/);
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(input).toHaveFocus();
});

it.each(["", "ABC 12", "abc_12", "é12", "a".repeat(33)])("rejects malformed code %s without a request", async (code) => {
  const api = vi.fn();
  mount(api);
  const input = await lookup(code);
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(input).toHaveFocus();
  expect(api).not.toHaveBeenCalled();
});

it("shows safe COMMON-12 feedback and can retry after a network failure", async () => {
  const api = vi.fn().mockResolvedValueOnce(json({ message: "private debug" }, 404))
    .mockRejectedValueOnce(new Error("raw network failure")).mockResolvedValueOnce(json(summary));
  mount(api);
  await lookup("CBS-999999");
  expect(await screen.findByRole("alert")).toHaveTextContent("Không tìm thấy thông tin đặt chỗ phù hợp");
  expect(screen.queryByText(/private debug/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Tra cứu đặt chỗ" }));
  expect(await screen.findByText(/Không thể kết nối/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Tra cứu đặt chỗ" }));
  expect(await screen.findByText("Dòng Sông")).toBeVisible();
});

it("honors the server retry delay", async () => {
  mount(vi.fn().mockResolvedValue(json({}, 429, { "Retry-After": "120" })));
  await lookup("CBS-1234");
  expect(await screen.findByRole("alert")).toHaveTextContent(/thử lại sau/i);
  expect(screen.getByRole("button", { name: "Tra cứu đặt chỗ" })).toBeDisabled();
});

it("ignores a lookup response after switching to another code", async () => {
  let settle;
  mount(vi.fn().mockImplementation(() => new Promise((resolve) => { settle = resolve; })));
  const input = await lookup("CBS-old");
  fireEvent.change(input, { target: { value: "CBS-new" } });
  await act(async () => { settle(json(summary)); });
  expect(screen.queryByText("Dòng Sông")).not.toBeInTheDocument();
});

it("verifies a leading-zero OTP and uses only benign history state", async () => {
  const api = vi.fn().mockResolvedValueOnce(json(summary)).mockResolvedValueOnce(json({
    challengeId: bookingId, expiresAt: new Date(Date.now() + 60000).toISOString(),
    resendAvailableAt: new Date(Date.now() + 30000).toISOString(),
  }, 202)).mockResolvedValueOnce(json({ bookingId, bookingAccessToken: "private-proof", expiresAt: new Date(Date.now() + 60000).toISOString() }));
  const router = mount(api);
  await lookup("CBS-1234");
  fireEvent.click(await screen.findByRole("button", { name: "Gửi mã xác minh" }));
  const input = await screen.findByLabelText(/Mã xác minh \(OTP\)/);
  expect(input).toHaveFocus();
  expect(screen.getByRole("button", { name: /Gửi lại mã/ })).toBeDisabled();
  fireEvent.change(input, { target: { value: "012345" } });
  fireEvent.click(screen.getByRole("button", { name: "Xác minh và xem vé" }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/bookings/${bookingId}`));
  expect(api).toHaveBeenLastCalledWith("/api/v1/booking-lookup/challenges/verify", expect.objectContaining({
    body: JSON.stringify({ challengeId: bookingId, otp: "012345" }),
  }));
  expect(router.state.location.state).toEqual({ bookingOrigin: "lookup" });
});

it("keeps an expired challenge on lookup and allows a new OTP when resend is due", async () => {
  const api = vi.fn().mockResolvedValueOnce(json(summary)).mockResolvedValueOnce(json({
    challengeId: bookingId, expiresAt: new Date(Date.now() - 1).toISOString(),
    resendAvailableAt: new Date(Date.now() - 1).toISOString(),
  }, 202));
  const router = mount(api);
  await lookup("CBS-1234");
  fireEvent.click(await screen.findByRole("button", { name: "Gửi mã xác minh" }));
  expect(await screen.findByText(/Mã xác minh đã hết hạn/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Xác minh và xem vé" })).toBeDisabled();
  expect(screen.getByRole("button", { name: /Gửi lại mã/ })).toBeEnabled();
  expect(router.state.location.pathname).toBe("/booking-lookup");
});
