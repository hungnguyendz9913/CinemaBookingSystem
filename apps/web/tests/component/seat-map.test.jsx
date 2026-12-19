import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  screen,
  render,
  fireEvent,
  waitFor,
  act,
} from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, it, vi } from "vitest";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { createAppRoutes } from "../../src/routes/router.jsx";
import {
  roomId,
  clusterId,
  emptyLayout,
  publishedLayout,
} from "../seat-map-fixtures.js";

function mount({
  layout = emptyLayout,
  role = "admin",
  id = roomId,
  fail = null,
  write = null,
  returnState = null,
  refresh = null,
  latest = null,
  bootstrap = false,
} = {}) {
  let current = structuredClone(layout);
  const user = role ? { role, id: "user", fullName: "Admin" } : null;
  const request = vi.fn(async (path, options, token) => {
    if (fail) await fail(path);
    if (options.method === "POST") {
      if (write) await write(options, token);
      current = {
        roomId,
        currentVersion: (current.currentVersion ?? 0) + 1,
        seats: options.body.seats,
      };
      return current;
    }
    if (path.endsWith("/seat-map")) {
      const requestedRoom = path.split("/").at(-2);
      return requestedRoom === roomId
        ? (latest?.(current) ?? current)
        : { ...emptyLayout, roomId: requestedRoom };
    }
    if (path.includes("/rooms/")) {
      const requestedRoom = path.split("/").at(-1);
      return {
        id: requestedRoom,
        cinemaClusterId: clusterId,
        name: requestedRoom === roomId ? "Phòng 01" : "Phòng 02",
      };
    }
    return { id: clusterId, name: "Quận 1" };
  });
  const router = createMemoryRouter(createAppRoutes(), {
    initialEntries: [
      { pathname: "/admin/rooms/" + id + "/seat-map", state: returnState },
    ],
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthSessionProvider
        skipBootstrap={!bootstrap}
        initialState={
          /** @type {any} */ ({
            status: bootstrap
              ? "idle"
              : role
                ? "authenticated"
                : "unauthenticated",
            user: bootstrap ? null : user,
            accessToken: bootstrap ? null : "test",
          })
        }
        authApi={
          /** @type {any} */ ({
            requestAuthorized: request,
            refresh: refresh && (() => refresh(user)),
          })
        }
      >
        <RouterProvider router={router} />
      </AuthSessionProvider>
    </QueryClientProvider>,
  );
  return { router, request };
}
const button = (name) => screen.findByRole("button", { name });
const click = async (name) => fireEvent.click(await button(name));
it.each(["", "customer", "staff", "manager"])(
  "protects editor from %s",
  async (role) => {
    const { router, request } = mount({ role });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        role ? "/forbidden" : "/sign-in",
      ),
    );
    expect(request).not.toHaveBeenCalled();
  },
);
it.each([401, 403, 404, 500])("handles failed read %i", async (status) => {
  const { router } = mount({ fail: () => Promise.reject({ status }) });
  if (status < 404)
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        status === 401 ? "/sign-in" : "/forbidden",
      ),
    );
  else expect(await screen.findByRole("alert")).toBeVisible();
});
it("rejects malformed id before reading", async () => {
  const { request } = mount({ id: "bad" });
  await screen.findByRole("alert");
  expect(request).not.toHaveBeenCalled();
});
it("ignores late layout after leaving", async () => {
  let finish;
  const { router } = mount({
    fail: (path) =>
      path.endsWith("/seat-map")
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : undefined,
  });
  await waitFor(() => expect(finish).toBeDefined());
  await act(() => router.navigate("/admin/genres"));
  await act(async () => finish());
  expect(screen.queryByText("MÀN HÌNH")).toBeNull();
});
it("adds first row, publishes and resets dirty", async () => {
  const { request } = mount();
  await click("Thêm hàng");
  expect(await button("A1")).toBeVisible();
  await click("Lưu sơ đồ ghế");
  await click("Xác nhận");
  await waitFor(() =>
    expect(
      request.mock.calls.find(([, o]) => o.method === "POST")?.[1],
    ).toMatchObject({
      body: { expectedVersion: null },
      idempotencyKey: expect.any(String),
    }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Lưu sơ đồ ghế" }),
    ).toBeDisabled(),
  );
});
it("selects a grouped pair by keyboard, splits and discards", async () => {
  mount({ layout: publishedLayout });
  const first = await button("C1-C2");
  first.focus();
  fireEvent.keyDown(first, { key: "ArrowRight" });
  expect(await button("C3-C4")).toHaveFocus();
  fireEvent.click(first);
  await click("Tách cặp ghế đôi");
  await button("C1");
  await click("Hủy thay đổi");
  await click("Xác nhận");
  expect(await button("C1-C2")).toBeVisible();
});
it.each([
  "LAYOUT_VERSION_CONFLICT",
  "IDEMPOTENCY_CONFLICT",
  "VALIDATION_ERROR",
  "NETWORK_ERROR",
  "OPERATION_PENDING",
])("preserves draft on %s", async (code) => {
  const write = vi.fn().mockRejectedValueOnce({
    code,
    status:
      code === "NETWORK_ERROR" ? 0 : code === "VALIDATION_ERROR" ? 422 : 409,
    details: [{ field: "seats.0.label", message: "Invalid" }],
  });
  const { request } = mount({ write });
  await click("Thêm hàng");
  await click("Lưu sơ đồ ghế");
  await click("Xác nhận");
  await screen.findByRole("alert");
  expect(await button("A1")).toBeVisible();
  if (code === "NETWORK_ERROR" || code === "OPERATION_PENDING") {
    await click("Thử lại");
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    expect(write.mock.calls[1][0]).toEqual(write.mock.calls[0][0]);
  } else
    expect(
      request.mock.calls.filter(([, o]) => o.method === "POST"),
    ).toHaveLength(1);
});
it("retries a failed read without offering an empty draft", async () => {
  const fail = vi.fn().mockRejectedValueOnce({ status: 500 });
  mount({ fail });
  await screen.findByRole("alert");
  expect(screen.queryByText("Thêm hàng")).toBeNull();
  await click("Thử lại");
  await button("Thêm hàng");
});
it("validates rename and placement before writing", async () => {
  mount({ layout: publishedLayout });
  await click("A1");
  const field = screen.getByLabelText("Nhãn hàng / ghế đang chọn");
  fireEvent.change(field, { target: { value: "A2" } });
  expect(await button("Lưu sơ đồ ghế")).toBeDisabled();
  await screen.findByRole("alert");
  fireEvent.change(field, { target: { value: "Front" } });
  fireEvent.change(screen.getByLabelText("Cột", { exact: true }), {
    target: { value: "1" },
  });
  expect(await button("Lưu sơ đồ ghế")).toBeDisabled();
});
it("pairs a right neighbour then changes the aisle without splitting a pair", async () => {
  mount({ layout: publishedLayout });
  await click("A1");
  await click("Ghép cặp ghế đôi");
  await click("A2");
  await click("A1-A2");
  await click("Thêm lối đi");
  await screen.findByRole("alert");
  await click("Tách cặp ghế đôi");
  await click("Thêm lối đi");
  await click("Bớt lối đi");
  await button("A2");
});
it("only discards stale work after explicit reload confirmation", async () => {
  mount({
    write: () =>
      Promise.reject({ status: 409, code: "LAYOUT_VERSION_CONFLICT" }),
  });
  await click("Thêm hàng");
  await click("Lưu sơ đồ ghế");
  await click("Xác nhận");
  await click("Tải phiên bản mới");
  await click("Ở lại");
  await button("A1");
  await click("Tải phiên bản mới");
  await click("Xác nhận");
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "A1" })).toBeNull(),
  );
});
it("freezes editing during submission and preserves a confirmed result on read failure", async () => {
  let finish,
    posted = false;
  const { request } = mount({
    write: () =>
      new Promise((resolve) => {
        posted = true;
        finish = resolve;
      }),
    fail: (path) =>
      posted && path.endsWith("/seat-map")
        ? Promise.reject({ status: 500 })
        : undefined,
  });
  await click("Thêm hàng");
  await click("Lưu sơ đồ ghế");
  await click("Xác nhận");
  expect(await button("Lưu sơ đồ ghế")).toBeDisabled();
  expect(await button("Thêm hàng")).toBeDisabled();
  await act(async () => finish());
  await screen.findByRole("alert");
  expect(screen.getByRole("status")).toHaveTextContent("Đã lưu");
  expect(
    request.mock.calls.filter(([, o]) => o.method === "POST"),
  ).toHaveLength(1);
});
it("honours Retry-After and expires the frozen key before replay", async () => {
  const { request } = mount({
    write: () =>
      Promise.reject({
        status: 409,
        code: "OPERATION_PENDING",
        retryAfterSeconds: 0.05,
      }),
  });
  await click("Thêm hàng");
  await click("Lưu sơ đồ ghế");
  await click("Xác nhận");
  expect(await button("Thử lại")).toBeDisabled();
  await waitFor(() => expect(screen.getByText("Thử lại")).toBeEnabled());
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + 86400001);
  try {
    await click("Thử lại");
    await button("Tải phiên bản mới");
    expect(
      request.mock.calls.filter(([, o]) => o.method === "POST"),
    ).toHaveLength(1);
  } finally {
    clock.mockRestore();
  }
});
it("aligns unequal rows on physical columns and exposes both physical pair labels", async () => {
  const seats = publishedLayout.seats.filter(
    (s) => s.rowLabel !== "B" || s.gridX > 3,
  );
  mount({ layout: { ...publishedLayout, seats } });
  const b = await button("B5"),
    a = await button("A5");
  expect(b.style.gridColumnStart).not.toBe("");
  expect(b.style.gridColumnStart).toBe(a.style.gridColumnStart);
  await click("C1-C2");
  expect(screen.getByLabelText("Nhãn ghế thứ nhất")).toHaveValue("C1");
  expect(screen.getByLabelText("Nhãn ghế thứ hai")).toHaveValue("C2");
});
it("renames an existing row without changing seat identities or labels", async () => {
  const { request } = mount({ layout: publishedLayout });
  await click("A1");
  fireEvent.change(screen.getByLabelText("Nhãn hàng hiện tại"), {
    target: { value: "Front" },
  });
  await click("Đổi nhãn hàng");
  expect(screen.getAllByText("Front")).toHaveLength(2);
  await click("Lưu sơ đồ ghế");
  await click("Xác nhận");
  const write = request.mock.calls.find(
    ([, options]) => options.method === "POST",
  );
  expect(write[1].body.seats[0]).toEqual({
    ...publishedLayout.seats[0],
    rowLabel: "Front",
  });
});
it("publishes using browser randomness when randomUUID is unavailable", async () => {
  const getRandomValues = crypto.getRandomValues.bind(crypto);
  vi.stubGlobal("crypto", { getRandomValues });
  try {
    const { request } = mount();
    await click("Thêm hàng");
    await click("Lưu sơ đồ ghế");
    await click("Xác nhận");
    await waitFor(() =>
      expect(
        request.mock.calls.find(([, options]) => options.method === "POST")?.[1]
          .idempotencyKey,
      ).toMatch(
        /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
      ),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
it.each([
  [401, "/sign-in"],
  [403, "/forbidden"],
])("clears draft on denied publication %i", async (status, target) => {
  const { router } = mount({ write: () => Promise.reject({ status }) });
  await click("Thêm hàng");
  await click("Lưu sơ đồ ghế");
  await click("Xác nhận");
  await waitFor(() => expect(router.state.location.pathname).toBe(target));
  expect(screen.queryByRole("button", { name: "A1" })).toBeNull();
});
it("offers room-list recovery when publication target disappears", async () => {
  mount({ write: () => Promise.reject({ status: 404 }) });
  await click("Thêm hàng");
  await click("Lưu sơ đồ ghế");
  await click("Xác nhận");
  expect(
    await screen.findByRole("link", { name: "Quay lại danh sách phòng" }),
  ).toHaveAttribute("href", "/admin/cinemas/" + clusterId + "/rooms");
});
it("labels indexed rejections with the submitted seat", async () => {
  const { request } = mount({
    write: vi.fn().mockRejectedValueOnce({
      status: 422,
      details: [
        { field: "seats.0.label", message: "Kiểm tra nhãn" },
        { field: "seats", message: "Kiểm tra đoạn" },
      ],
    }),
  });
  await click("Thêm hàng");
  await click("Lưu sơ đồ ghế");
  await click("Xác nhận");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "A1 — Kiểm tra nhãn. Kiểm tra đoạn",
  );
  await click("A1");
  fireEvent.change(screen.getByLabelText("Nhãn hàng / ghế đang chọn"), {
    target: { value: "Front1" },
  });
  await click("Lưu sơ đồ ghế");
  await click("Xác nhận");
  const writes = request.mock.calls.filter(
    ([, options]) => options.method === "POST",
  );
  expect(writes).toHaveLength(2);
  expect(writes[0][1].idempotencyKey).not.toBe(writes[1][1].idempotencyKey);
});
it("keeps independent room and cinema query state on clean exit", async () => {
  const { router, request } = mount({
    returnState: { roomQuery: "?q=imax", clusterQuery: "?page=2" },
  });
  const link = await screen.findByRole("link", {
    name: /Quay lại phòng chiếu/,
  });
  expect(link).toHaveAttribute(
    "href",
    "/admin/cinemas/" + clusterId + "/rooms?q=imax",
  );
  fireEvent.click(link);
  await waitFor(() => expect(router.state.location.search).toBe("?q=imax"));
  expect(router.state.location.state.clusterQuery).toBe("?page=2");
  expect(
    request.mock.calls.some(
      ([path]) => path === "/admin/cinema-clusters/" + clusterId,
    ),
  ).toBe(true);
});
it("reuses an unchanged publication after the real auth provider renews the token", async () => {
  const write = vi
    .fn()
    .mockRejectedValueOnce({ status: 401, code: "AUTH_TOKEN_EXPIRED" });
  mount({
    write,
    refresh: (user) =>
      Promise.resolve({ user, accessToken: "renewed", expiresInSeconds: 900 }),
  });
  await click("Thêm hàng");
  await click("Lưu sơ đồ ghế");
  await click("Xác nhận");
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("Đã lưu phiên bản 1"),
  );
  expect(write).toHaveBeenCalledTimes(2);
  expect(write.mock.calls[1]).toEqual([write.mock.calls[0][0], "renewed"]);
});
it("protects a dirty draft from sidebar navigation and supports confirmed exit", async () => {
  const { router } = mount();
  await click("Thêm hàng");
  const films = screen.getByRole("link", { name: "Phim" });
  fireEvent.click(films);
  await click("Ở lại");
  await button("A1");
  fireEvent.click(films);
  await click("Rời trang");
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/admin/movies"),
  );
});
it("ignores a late snapshot after switching to another room", async () => {
  const other = "00000000-0000-4000-8000-000000000003";
  let finish;
  const { router } = mount({
    layout: publishedLayout,
    fail: (path) =>
      path.endsWith(roomId + "/seat-map")
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : undefined,
  });
  await waitFor(() => expect(finish).toBeDefined());
  await act(() => router.navigate("/admin/rooms/" + other + "/seat-map"));
  await screen.findByRole("heading", { name: /Phòng 02/ });
  await act(async () => finish());
  expect(screen.queryByRole("button", { name: "C1-C2" })).toBeNull();
  expect(await button("Thêm hàng")).toBeVisible();
});
it("reads the latest layout after a historical replay response", async () => {
  const write = vi
    .fn()
    .mockRejectedValueOnce({ status: 0, code: "NETWORK_ERROR" });
  mount({
    write,
    latest: (current) =>
      current.currentVersion === 1
        ? {
            ...current,
            currentVersion: 2,
            seats: current.seats.map((seat, i) =>
              i ? seat : { ...seat, label: "Latest" },
            ),
          }
        : current,
  });
  await click("Thêm hàng");
  await click("Lưu sơ đồ ghế");
  await click("Xác nhận");
  await click("Thử lại");
  expect(await button("Latest")).toBeVisible();
  await click("Latest");
  fireEvent.change(screen.getByLabelText("Nhãn hàng / ghế đang chọn"), {
    target: { value: "Reviewed" },
  });
  await click("Lưu sơ đồ ghế");
  await click("Xác nhận");
  await waitFor(() =>
    expect(write.mock.calls[2][0].body.expectedVersion).toBe(2),
  );
});
it("uses the restored token on the first deep-link queries after bootstrap", async () => {
  const { request } = mount({
    bootstrap: true,
    refresh: (user) =>
      Promise.resolve({ user, accessToken: "restored", expiresInSeconds: 900 }),
  });
  await button("Thêm hàng");
  expect(request.mock.calls.length).toBeGreaterThanOrEqual(3);
  expect(request.mock.calls.map(([, , token]) => token)).toEqual([
    "restored",
    "restored",
    "restored",
  ]);
});
it("moves focus to the surviving physical seat after splitting", async () => {
  mount({ layout: publishedLayout });
  await click("C1-C2");
  const split = await button("Tách cặp ghế đôi");
  split.focus();
  fireEvent.click(split);
  await waitFor(async () => expect(await button("C1")).toHaveFocus());
});
