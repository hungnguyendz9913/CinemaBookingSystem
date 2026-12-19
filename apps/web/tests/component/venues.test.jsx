import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { it, expect, vi } from "vitest";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { createAppRoutes } from "../../src/routes/router.jsx";

const cinema = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Riverside",
  location: "Q1",
  status: "active",
};
const room = {
  id: "00000000-0000-4000-8000-000000000002",
  cinemaClusterId: cinema.id,
  name: "IMAX",
  status: "active",
  currentLayoutVersion: null,
  schedulable: false,
};
const rooms = "/" + cinema.id + "/rooms";
const edit = "/" + cinema.id + "/edit";
const roomEdit = rooms + "/" + room.id + "/edit";
const paths = ["", "/new", edit, rooms, rooms + "/new", roomEdit];
const page = (items) => ({
  items,
  page: 1,
  pageSize: 20,
  totalItems: items.length,
});
function read(path) {
  if (path.includes("?"))
    return page([path.includes("/rooms") ? room : cinema]);
  return path.includes("/rooms/") ? room : cinema;
}
/** @param {string} path @param {import("vitest").Mock} [request] @param {string} [role] */
function mount(
  path,
  request = vi.fn(async (url) => read(url)),
  role = "admin",
) {
  const router = createMemoryRouter(createAppRoutes(), {
    initialEntries: ["/admin/cinemas" + path],
  });
  /** @type {import("../../src/features/auth/auth-reducer.js").AuthState} */
  const state = {
    status: role ? "authenticated" : "unauthenticated",
    user: role
      ? {
          id: "1",
          role: /** @type {import("../../src/features/auth/auth-reducer.js").AuthUser["role"]} */ (
            role
          ),
          fullName: "An",
          email: "an@example.test",
          cinemaClusterId: null,
        }
      : null,
    accessToken: "token",
    expiresAt: Date.now() + 900000,
    lastReason: null,
    refreshBlocked: false,
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthSessionProvider
        skipBootstrap
        initialState={state}
        authApi={/** @type {any} */ ({ requestAuthorized: request })}
      >
        <RouterProvider router={router} />
      </AuthSessionProvider>
    </QueryClientProvider>,
  );
  return { router, request };
}
const click = async (label) => fireEvent.click(await screen.findByText(label));
const change = (field, value) => fireEvent.change(field, { target: { value } });

for (const path of paths) {
  it.each(["", "staff", "manager", "customer"])(
    "protects " + path + " from %s",
    async (role) => {
      const { router, request } = mount(path, undefined, role);
      await waitFor(() =>
        expect(router.state.location.pathname).toBe(
          role ? "/forbidden" : "/sign-in",
        ),
      );
      expect(request).not.toHaveBeenCalled();
    },
  );
  it("Admin loads " + path, async () => {
    mount(path);
    expect(
      await screen.findByRole(
        path.endsWith("edit") || path.endsWith("new") ? "form" : "table",
      ),
    ).toBeVisible();
  });
}
it.each([401, 403])("rejects %s", async (status) => {
  const { router } = mount(
    "",
    vi.fn().mockRejectedValue({ status, code: "AUTH_UNAUTHORIZED" }),
  );
  await waitFor(() =>
    expect(router.state.location.pathname).toBe(
      status === 401 ? "/sign-in" : "/forbidden",
    ),
  );
});
it("retries failed read and resets empty search", async () => {
  const request = vi
    .fn()
    .mockRejectedValueOnce({ status: 500 })
    .mockResolvedValueOnce(page([]))
    .mockResolvedValue(page([cinema]));
  mount("?q=none", request);
  await click("Thử lại");
  await click("Xóa bộ lọc");
  expect(await screen.findByText("Riverside")).toBeVisible();
});
it("ignores stale pages and corrects page overflow", async () => {
  let finish;
  const request = vi
    .fn()
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce({ ...page([]), page: 3, totalItems: 1 })
    .mockResolvedValue(page([cinema]));
  const { router } = mount("", request);
  await waitFor(() => expect(request).toHaveBeenCalled());
  await act(() => router.navigate("/admin/cinemas?page=3"));
  await screen.findByText("Riverside");
  await act(async () => finish(page([])));
  expect(screen.getByRole("table")).toBeVisible();
  expect(router.state.location.search).not.toContain("page=3");
});
it.each([edit, roomEdit])(
  "submits changed name only and focuses 422 %s",
  async (path) => {
    const request = vi.fn(async (url, options) => {
      if (options.method === "PATCH")
        throw { status: 422, details: [{ field: "name", message: "Tên sai" }] };
      return read(url);
    });
    mount(path, request);
    const field = await screen.findByDisplayValue(
      path === edit ? "Riverside" : "IMAX",
    );
    change(field, "  ABC  ");
    fireEvent.submit(screen.getByRole("form"));
    await waitFor(() => expect(field).toHaveFocus());
    expect(request.mock.calls.at(-1)[1].body).toEqual({ name: "ABC" });
    expect(field).toHaveAttribute("aria-invalid", "true");
  },
);
it.each(["/bad/edit", edit, roomEdit])(
  "blocks missing or mismatched parent %s",
  async (path) => {
    mount(
      path,
      path === edit
        ? vi.fn().mockRejectedValue({ status: 404 })
        : vi.fn().mockResolvedValue(cinema),
    );
    await screen.findByRole("alert");
    expect(screen.queryByRole("form")).toBeNull();
  },
);
it("shows published layout despite archived parent", async () => {
  const request = vi.fn(async (url) =>
    url.includes("/rooms")
      ? page([{ ...room, currentLayoutVersion: 2 }])
      : { ...cinema, status: "archived" },
  );
  mount(rooms, request);
  expect(await screen.findByText(/Đã cấu hình/)).toBeVisible();
  expect(screen.getByText(/Cụm rạp đã lưu trữ/)).toBeVisible();
  expect(request).toHaveBeenCalledTimes(2);
});
it.each(["Hủy", "Cụm rạp", "Phim", /Mở trình/])(
  "guards dirty exit %s",
  async (label) => {
    mount(roomEdit);
    const input = await screen.findByDisplayValue("IMAX");
    change(input, "draft");
    fireEvent.click(screen.getAllByText(label).at(-1));
    await click("Ở lại");
    expect(input).toHaveValue("draft");
  },
);
it.each(["/new", edit])("reconciles lost write %s", async (path) => {
  const request = vi.fn(async (url, options) => {
    if (options.method) throw { status: 0 };
    return read(url);
  });
  mount(path, request);
  change(await screen.findByLabelText(/Tên cụm rạp/), "New");
  change(screen.getByLabelText(/Địa điểm/), "Q1");
  const form = screen.getByRole("form");
  fireEvent.submit(form);
  fireEvent.submit(form);
  await screen.findByText(/Chưa xác định/);
  expect(request.mock.calls.filter(([, o]) => o.method)).toHaveLength(1);
  expect(request.mock.calls.at(-1)[1].method).toBeUndefined();
});
it("retains duplicate room input", async () => {
  mount(
    rooms + "/new",
    vi
      .fn()
      .mockResolvedValueOnce(cinema)
      .mockRejectedValue({ status: 409, code: "CONFLICT" }),
  );
  change(await screen.findByLabelText(/Tên phòng chiếu/), "IMAX");
  fireEvent.submit(screen.getByRole("form"));
  await screen.findByText(/đã tồn tại/);
  expect(screen.getByDisplayValue("IMAX")).toHaveFocus();
});
it.each([409, 500, 200])("confirms archive and handles %s", async (status) => {
  let saved = cinema;
  const request = vi.fn(async (url, options) => {
    if (options.method) {
      if (status !== 200)
        throw {
          status,
          code: status === 409 ? "CATALOG_IN_USE" : "INTERNAL_ERROR",
        };
      saved = { ...saved, ...options.body };
    }
    return saved;
  });
  mount(edit, request);
  await click("Lưu trữ");
  await click("Ở lại");
  expect(request).toHaveBeenCalledTimes(1);
  await click("Lưu trữ");
  await click("Xác nhận");
  await screen.findByText(
    status === 200 ? "Khôi phục" : status === 409 ? /suất chiếu/ : /Không thể/,
  );
  expect(request.mock.calls[1][1].body).toEqual({ status: "archived" });
  if (status === 200) {
    await click("Khôi phục");
    await click("Xác nhận");
    await screen.findByText("Lưu trữ");
  }
});

it.each(["?page=0", "?q=" + "a".repeat(101), "?status=bad"])(
  "rejects query %s",
  async (search) => {
    const { request } = mount(search);
    await screen.findByRole("alert");
    expect(request).not.toHaveBeenCalled();
  },
);
it("preserves both list contexts", async () => {
  const { router } = mount("?q=River");
  await click("Phòng chiếu");
  change(await screen.findByLabelText("Tìm kiếm phòng chiếu"), "IMAX");
  await click("Tìm");
  await click("Sửa");
  await click("Hủy");
  expect(router.state.location.search).toContain("q=IMAX");
  await click("← Quay lại cụm rạp");
  expect(router.state.location.search).toContain("q=River");
});
it.each([
  room,
  { ...room, status: "archived", currentLayoutVersion: 3 },
  { ...room, currentLayoutVersion: 1, schedulable: true },
])(
  "distinguishes layout and scheduling $status $currentLayoutVersion",
  async (record) => {
    mount(
      roomEdit,
      vi.fn(async (url) => (url.includes("/rooms/") ? record : cinema)),
    );
    await screen.findByText(
      record.currentLayoutVersion ? /Đã cấu hình/ : /Chưa có sơ đồ/,
    );
    expect(
      screen.getByText(
        record.schedulable ? "Có thể xếp lịch" : "Chưa thể xếp lịch",
      ),
    ).toBeVisible();
    expect(screen.getByText(/Mở trình/).closest("a")).toHaveAttribute(
      "href",
      "/admin/rooms/" + room.id + "/seat-map",
    );
  },
);
it("pending create disables repeat and omits dependent links", async () => {
  const request = vi.fn().mockReturnValue(new Promise(() => {}));
  mount("/new", request);
  change(await screen.findByLabelText(/Tên cụm rạp/), "New");
  change(screen.getByLabelText(/Địa điểm/), "Q1");
  fireEvent.submit(screen.getByRole("form"));
  expect(screen.queryByText(/Quản lý phòng/)).toBeNull();
  expect(screen.getByRole("button", { name: /Đang lưu/ })).toBeDisabled();
});

it("retains editor after missing reconciliation read", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(cinema)
    .mockRejectedValueOnce({ status: 0 })
    .mockRejectedValueOnce({ status: 500 })
    .mockResolvedValue(cinema);
  mount(edit, request);
  change(await screen.findByDisplayValue("Riverside"), "Draft");
  fireEvent.submit(screen.getByRole("form"));
  await click("Kiểm tra lại");
  expect(screen.getByDisplayValue("Draft")).toBeVisible();
  await screen.findByText(/Chưa xác định/);
});
it("offers safe exit when create loses its parent", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(cinema)
    .mockRejectedValueOnce({ status: 404 })
    .mockResolvedValue(cinema);
  mount(rooms + "/new", request);
  change(await screen.findByLabelText(/Tên phòng chiếu/), "New");
  fireEvent.submit(screen.getByRole("form"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Không tìm thấy");
  expect(screen.queryByRole("form")).toBeNull();
});
it("keeps a pending write on screen until the server replies", async () => {
  const request = vi.fn().mockReturnValue(new Promise(() => {}));
  mount("/new", request);
  change(await screen.findByLabelText(/Tên cụm rạp/), "New");
  change(screen.getByLabelText(/Địa điểm/), "Q1");
  fireEvent.submit(screen.getByRole("form"));
  await click("Hủy");
  expect(screen.queryByText("Bỏ thay đổi")).toBeNull();
  expect(await screen.findByText(/Vui lòng chờ/)).toBeVisible();
});

it("returns focus after cancelling archive", async () => {
  mount(edit);
  const trigger = await screen.findByText("Lưu trữ");
  trigger.focus();
  fireEvent.click(trigger);
  const cancel = await screen.findByText("Ở lại");
  cancel.focus();
  fireEvent.click(cancel);
  expect(trigger).toHaveFocus();
});
