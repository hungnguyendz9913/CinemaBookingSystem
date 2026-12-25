import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { createAuthApi } from "../../src/features/auth/api.js";
import { createAppRoutes } from "../../src/routes/router.jsx";

const id = "00000000-0000-4000-8000-000000000042";
const url = "/operations/bookings";
const summary = {
  bookingId: id, bookingCode: "BK-DEMO", status: "confirmed", totalVnd: 90000,
  showtime: {
    id, movie: { title: "Dòng Sông" }, cinema: { name: "Cụm A" }, room: { name: "Phòng A" },
    format: "2d", scheduledStart: "2026-12-31T13:00:00Z",
  },
  maskedName: "N***", maskedEmail: "a***@example.test", refundStatus: "none",
};
const detail = { ...summary, seats: [], concessions: [], tickets: [], cancelledAt: null };

function mount(role, path = url, fetchImpl = handler()) {
  vi.stubGlobal("fetch", fetchImpl);
  const router = createMemoryRouter(createAppRoutes(), { initialEntries: [path] });
  /** @type {import("../../src/features/auth/auth-reducer.js").AuthState} */
  const initialState = {
    status: "authenticated", accessToken: "test-token", expiresAt: Date.now() + 600000,
    user: { id, fullName: role, email: role + "@example.test", role, cinemaClusterId: role === "admin" ? null : id },
    lastReason: null, refreshBlocked: false,
  };
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthSessionProvider initialState={initialState} authApi={createAuthApi(fetchImpl)} skipBootstrap>
      <RouterProvider router={router} />
    </AuthSessionProvider>
  </QueryClientProvider>);
  return router;
}

function handler(booking = detail) {
  return vi.fn(async (path, init) => {
    if (path.endsWith("/search")) {
      const { page } = JSON.parse(init.body);
      return Response.json({ items: [summary], totalItems: 39, page, pageSize: 20 });
    }
    if (path.endsWith(id)) return Response.json(booking);
    return Response.json({ items: [], page: 1, pageSize: 100, totalItems: 0 });
  });
}

afterEach(() => vi.unstubAllGlobals());

it("restores the Manager's private code filter and page after detail navigation", async () => {
  const api = handler();
  const router = mount("manager", url, api);
  fireEvent.change(await screen.findByLabelText("Mã đặt chỗ"), { target: { value: "BK-DEMO" } });
  fireEvent.click(screen.getByRole("button", { name: "Lọc đặt chỗ" }));
  fireEvent.click(await screen.findByRole("button", { name: "Trang sau" }));
  fireEvent.click(await screen.findByRole("link", { name: "BK-DEMO" }));
  expect(await screen.findByRole("heading", { name: /Chi tiết đặt chỗ/ })).toBeVisible();
  expect(screen.queryByRole("button", { name: /Hủy toàn bộ/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: "Về danh sách đặt chỗ" }));
  expect(await screen.findByLabelText("Mã đặt chỗ")).toHaveValue("BK-DEMO");
  expect(router.state.location.search).toBe("?page=2");
  expect(api.mock.calls.some(([path, init]) => path.endsWith("/search") &&
    JSON.parse(init.body).bookingCode === "BK-DEMO")).toBe(true);
});

it("shows Admin filter and masked data on the detail screen", async () => {
  mount("admin");
  expect(await screen.findByLabelText("Cụm rạp")).toBeVisible();
  fireEvent.click(await screen.findByRole("link", { name: "BK-DEMO" }));
  await screen.findByRole("heading", { name: "Chi tiết đặt chỗ" });
  expect(await screen.findByText("a***@example.test")).toBeVisible();
});

it("shows safe missing feedback and allows a retry for server failures", async () => {
  const api = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 500 }))
    .mockResolvedValueOnce(Response.json({}, { status: 404 }));
  mount("manager", url + "/" + id, api);
  fireEvent.click(await screen.findByRole("button", { name: "Thử lại" }));
  expect(await screen.findByText("Không tìm thấy đặt chỗ.")).toBeVisible();
});

it("denies Staff direct access without requesting booking data", async () => {
  const api = vi.fn();
  const router = mount("staff", url + "/" + id, api);
  await waitFor(() => expect(router.state.location.pathname).toBe("/forbidden"));
  expect(api).not.toHaveBeenCalled();
});

const eligible = { ...detail, cancellation: { eligible: true, reason: null } };

it("requires an explicit Admin reason and presents cancellation separately from refund", async () => {
  let current = eligible;
  const api = vi.fn(async (path, options) => {
    if (!path.endsWith("/cancel")) return Response.json(current);
    current = { ...detail, cancellation: { eligible: false, reason: "BOOKING_NOT_CONFIRMED" }, status: "cancelled", refundStatus: "required" };
    expect(JSON.parse(options.body)).toEqual({ reason: "Khách đề nghị" });
    expect(options.headers["Idempotency-Key"]).toBeTruthy();
    return Response.json({ bookingId: id, status: "cancelled", refundStatus: "required" });
  });
  mount("admin", url + "/" + id, api);
  fireEvent.click(await screen.findByRole("button", { name: "Hủy toàn bộ đặt chỗ" }));
  const confirm = screen.getByRole("button", { name: "Xác nhận hủy" });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Lý do hủy"), { target: { value: "  Khách đề nghị  " } });
  fireEvent.click(confirm);
  expect(await screen.findByText("Đã hủy")).toBeVisible();
  expect(screen.getByText("Đang hoàn tiền")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Hủy toàn bộ đặt chỗ" })).not.toBeInTheDocument();
});

it("refetches authoritative detail after a cancellation conflict", async () => {
  let current = eligible;
  const api = vi.fn(async (path) => {
    if (!path.endsWith("/cancel")) return Response.json(current);
    current = { ...detail, cancellation: { eligible: false, reason: "TICKET_CHECKED_IN" } };
    return Response.json({ code: "CONFLICT" }, { status: 409 });
  });
  mount("admin", url + "/" + id, api);
  fireEvent.click(await screen.findByRole("button", { name: "Hủy toàn bộ đặt chỗ" }));
  fireEvent.change(screen.getByLabelText("Lý do hủy"), { target: { value: "Khách đề nghị" } });
  fireEvent.click(screen.getByRole("button", { name: "Xác nhận hủy" }));
  expect(await screen.findByText(/Trạng thái đặt chỗ đã thay đổi/)).toBeVisible();
  expect(screen.queryByText("Đã hủy")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Hủy toàn bộ đặt chỗ" })).not.toBeInTheDocument();
});

it("never offers cancellation to Managers even with an eligible payload", async () => {
  mount("manager", url + "/" + id, handler(eligible));
  expect(await screen.findByText("BK-DEMO")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Hủy toàn bộ đặt chỗ" })).not.toBeInTheDocument();
});

it("returns to the last populated page and preserves filters when the result count shrinks", async () => {
  const api = vi.fn(async (path, init) => {
    if (!path.endsWith("/search")) return Response.json({ items: [], page: 1, pageSize: 100, totalItems: 0 });
    const { page, status } = JSON.parse(init.body);
    expect(status).toBe("confirmed");
    return Response.json({ items: page === 2 ? [summary] : [], page, totalItems: 39, pageSize: 20 });
  });
  const router = mount("admin", url + "?status=confirmed&page=3", api);
  expect(await screen.findByRole("link", { name: "BK-DEMO" })).toBeVisible();
  expect(new URLSearchParams(router.state.location.search).get("page")).toBe("2");
  expect(screen.getByLabelText("Trạng thái đơn")).toHaveValue("confirmed");
});

it.each(["1.5", "Infinity", "999999999999999", "0", "-2", "3e1", "1x", "0x10"])(
  "normalizes invalid page %s without discarding filters or sending it to Core",
  async (page) => {
    const api = handler();
    const router = mount("manager", url + "?status=confirmed&page=" + page, api);
    await screen.findByRole("link", { name: "BK-DEMO" });
    expect(api.mock.calls.filter(([path]) => path.endsWith("/search")).map(([, init]) => JSON.parse(init.body)))
      .toEqual([{ page: 1, status: "confirmed" }]);
    expect(router.state.location.search).toBe("?status=confirmed");
  },
);

it("keeps focus inside a pending cancellation and returns it to the detail when the trigger disappears", async () => {
  let current = eligible;
  /** @type {() => void} */
  let finishRequest = () => { throw new Error("Cancellation request did not start"); };
  const api = vi.fn((path) => {
    if (!path.endsWith("/cancel")) return Promise.resolve(Response.json(current));
    return new Promise((resolve) => {
      finishRequest = () => {
        current = { ...eligible, status: "cancelled", refundStatus: "required", cancellation: { eligible: false, reason: "BOOKING_NOT_CONFIRMED" } };
        resolve(Response.json({ bookingId: id, status: "cancelled", refundStatus: "required" }));
      };
    });
  });
  mount("admin", url + "/" + id, api);
  const open = await screen.findByRole("button", { name: "Hủy toàn bộ đặt chỗ" });
  open.focus();
  fireEvent.click(open);
  const dialog = screen.getByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Lý do hủy"), { target: { value: "Khách đề nghị" } });
  const confirm = within(dialog).getByRole("button", { name: "Xác nhận hủy" });
  confirm.focus();
  fireEvent.click(confirm);
  expect(dialog.contains(document.activeElement)).toBe(true);
  fireEvent.keyDown(document.activeElement, { key: "Escape" });
  expect(dialog).toBeInTheDocument();
  finishRequest();
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(screen.getByRole("heading", { name: "Chi tiết đặt chỗ" })).toHaveFocus();
});

it("allows a Manager to refresh current booking information without a mutation", async () => {
  const api = vi.fn()
    .mockImplementationOnce(async () => Response.json(detail))
    .mockImplementationOnce(async () => Response.json({ ...detail, status: "cancelled", refundStatus: "required" }));
  mount("manager", url + "/" + id, api);
  expect(await screen.findByText("Đã xác nhận")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Làm mới đặt chỗ" }));
  expect(await screen.findByText("Đã hủy")).toBeVisible();
  expect(screen.getByText("Đang hoàn tiền")).toBeVisible();
  expect(api.mock.calls.map(([, init]) => init.method)).toEqual(["GET", "GET"]);
});

it("identifies the booking and explains the full refund in the cancellation dialog", async () => {
  mount("admin", url + "/" + id, handler(eligible));
  fireEvent.click(await screen.findByRole("button", { name: "Hủy toàn bộ đặt chỗ" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText(/BK-DEMO/)).toBeVisible();
  expect(dialog.getByText(/hoàn toàn bộ.*thanh toán/i)).toBeVisible();
});
