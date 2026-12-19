import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { Toast } from "../../src/components/ui/toast.jsx";
import { ApiError } from "../../src/features/auth/api.js";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { createAppRoutes } from "../../src/routes/router.jsx";

const ADMIN_STATE = {
  status: /** @type {const} */ ("authenticated"),
  accessToken: "admin-access-token",
  expiresAt: Date.now() + 600_000,
  user: {
    id: "aaaa4444-4444-4444-8444-444444444444",
    email: "admin@cinema.local",
    fullName: "Phạm Quản Trị",
    role: ROLES.ADMIN,
    cinemaClusterId: null,
  },
  lastReason: null,
  refreshBlocked: false,
};

function renderGenresRoute({
  initialEntries = ["/admin/genres"],
  requestAuthorized,
}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(createAppRoutes(), { initialEntries });
  const mockAuthApi = {
    login: vi.fn(),
    register: vi.fn(),
    resendVerification: vi.fn(),
    verifyEmail: vi.fn(),
    refresh: vi.fn(),
    logout: vi.fn().mockResolvedValue(undefined),
    requestAuthorized,
  };

  const view = render(
    <QueryClientProvider client={queryClient}>
      <AuthSessionProvider
        initialState={ADMIN_STATE}
        authApi={mockAuthApi}
        skipBootstrap={true}
      >
        <RouterProvider router={router} />
      </AuthSessionProvider>
    </QueryClientProvider>,
  );

  return { ...view, router };
}

describe("SCR-ADM-06 Genre list and entry (RTL)", () => {
  it("shows loading skeleton, then distinguishes initial empty state vs filtered no-match and retryable error", async () => {
    const user = userEvent.setup();
    let mode = "empty";
    const requestAuthorized = vi.fn().mockImplementation(async (path) => {
      if (path.startsWith("/admin/genres")) {
        if (mode === "error") {
          throw new ApiError({
            status: 500,
            code: ERROR_CODES.INTERNAL_ERROR,
            message: "Database error",
          });
        }
        return { items: [], page: 1, pageSize: 10, totalItems: 0 };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    renderGenresRoute({ requestAuthorized });

    // Prototype-aligned clean heading without internal SCR/BR codes
    expect(
      await screen.findByRole("heading", { name: /^thể loại phim$/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/SCR-ADM-06/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/BR-105/i)).not.toBeInTheDocument();

    // Mobile-first order: creation form precedes list/search in DOM, positioned right on desktop
    const formAside = screen.getByRole("complementary", {
      name: /biểu mẫu thêm thể loại/i,
    });
    const searchRegion = screen.getByRole("search");
    expect(
      Boolean(
        formAside.compareDocumentPosition(searchRegion) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(formAside.className).toMatch(/lg:col-start-2/);

    // Initial empty state (COMMON-04)
    expect(
      await screen.findByText(/chưa có thể loại phim nào/i),
    ).toBeInTheDocument();

    // Icon-only search button with accessible name
    const searchInput = screen.getByLabelText(/tìm kiếm thể loại/i);
    await user.type(searchInput, "sci");
    const searchButton = screen.getByRole("button", {
      name: /^tìm kiếm$/i,
    });
    expect(searchButton.textContent?.trim()).toBe("");
    await user.click(searchButton);
    expect(
      await screen.findByText(/không tìm thấy thể loại phù hợp/i),
    ).toBeInTheDocument();

    mode = "error";
    await user.click(screen.getByRole("button", { name: /xóa bộ lọc/i }));
    expect(await screen.findByText(/tải dữ liệu thất bại/i)).toBeInTheDocument();

    mode = "empty";
    await user.click(screen.getByRole("button", { name: /thử lại/i }));
    expect(
      await screen.findByText(/chưa có thể loại phim nào/i),
    ).toBeInTheDocument();
  });

  it("GenreForm validates locally, maps 409 CONFLICT to name field, prevents duplicate submits, and resets on 201 without Edit/Delete actions", async () => {
    const user = userEvent.setup();
    const genres = [
      { id: "bbbb1111-1111-4111-8111-111111111111", name: "Drama" },
    ];
    let resolveCreate = /** @type {(() => void) | undefined} */ (undefined);
    const requestAuthorized = vi.fn().mockImplementation(async (path, opts) => {
      if (path.startsWith("/admin/genres") && (!opts?.method || opts.method === "GET")) {
        return { items: [...genres], page: 1, pageSize: 10, totalItems: genres.length };
      }
      if (path === "/admin/genres" && opts?.method === "POST") {
        if (opts.body.name.toLowerCase() === "drama") {
          throw new ApiError({
            status: 409,
            code: ERROR_CODES.CONFLICT,
            message: "Thể loại phim đã tồn tại.",
            details: [{ field: "name", message: "Tên thể loại này đã tồn tại." }],
          });
        }
        return new Promise((resolve) => {
          resolveCreate = () => {
            const created = {
              id: "bbbb2222-2222-4222-8222-222222222222",
              name: opts.body.name.trim(),
            };
            genres.push(created);
            resolve(created);
          };
        });
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    renderGenresRoute({ requestAuthorized });
    expect(await screen.findByText("Drama")).toBeInTheDocument();

    // Table shows STT, Tên thể loại, and shortened Mã định danh with copy action
    const table = screen.getByRole("table");
    expect(table).toHaveTextContent("STT");
    expect(table).toHaveTextContent("Tên thể loại");
    expect(table).toHaveTextContent("Mã định danh");
    expect(table).toHaveTextContent("1");
    expect(table).toHaveTextContent("bbbb1111…");
    expect(
      screen.getByRole("button", {
        name: /sao chép mã định danh drama: bbbb1111-1111-4111-8111-111111111111/i,
      }),
    ).toBeInTheDocument();

    // BR-105: Rename button exists, zero Delete buttons on genres
    expect(
      screen.getByRole("button", { name: /chỉnh sửa thể loại drama/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /xóa thể loại|^xóa$/i }),
    ).not.toBeInTheDocument();

    const nameInput = screen.getByLabelText(/tên thể loại/i);
    const submitBtn = screen.getByRole("button", { name: /thêm thể loại/i });

    // Empty client validation
    await user.click(submitBtn);
    expect(
      await screen.findByText(/vui lòng nhập tên thể loại/i),
    ).toBeInTheDocument();
    expect(
      requestAuthorized.mock.calls.filter(([, o]) => o?.method === "POST"),
    ).toHaveLength(0);

    // > 100 chars client validation
    await user.type(nameInput, "a".repeat(101));
    await user.click(submitBtn);
    expect(
      await screen.findByText(/tối đa 100 ký tự/i),
    ).toBeInTheDocument();

    // 409 duplicate feedback mapped to field
    await user.clear(nameInput);
    await user.type(nameInput, "drama");
    await user.click(submitBtn);
    expect(
      await screen.findByText(/tên thể loại này đã tồn tại/i),
    ).toBeInTheDocument();
    expect(nameInput).toHaveAttribute("aria-invalid", "true");

    // Symbols-only input rejected locally
    await user.clear(nameInput);
    await user.type(nameInput, "!@#");
    await user.click(submitBtn);
    expect(
      await screen.findByText(/phải chứa ít nhất một chữ cái hoặc chữ số/i),
    ).toBeInTheDocument();

    // Busy lock while submitting + live preview + normalized output + reset & toast on 201
    await user.clear(nameInput);
    await user.type(nameInput, "  hành   động  ");
    expect(
      await screen.findByText(/tên sẽ lưu:\s*"Hành động"/i),
    ).toBeInTheDocument();
    await user.click(submitBtn);

    await waitFor(() => {
      expect(submitBtn).toBeDisabled();
    });
    resolveCreate?.();

    expect(
      await screen.findByText(/đã thêm thể loại "Hành động"/i),
    ).toBeInTheDocument();
    expect(nameInput).toHaveValue("");
    expect(await screen.findByText("Hành động")).toBeInTheDocument();
  });

  it("requests 10 items per page and syncs pagination and search query with URL parameters", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn().mockImplementation(async (path) => {
      const url = new URL(`http://test.local${path}`);
      const page = Number(url.searchParams.get("page") ?? "1");
      const pageSize = Number(url.searchParams.get("pageSize") ?? "10");
      return {
        items: [
          {
            id: `bbbb0000-0000-4000-8000-00000000000${page}`,
            name: page === 2 ? "Hoạt hình" : "Action",
          },
        ],
        page,
        pageSize,
        totalItems: 15,
      };
    });

    const { router } = renderGenresRoute({ requestAuthorized });
    expect(await screen.findByText("Action")).toBeInTheDocument();
    expect(requestAuthorized).toHaveBeenCalledWith(
      expect.stringContaining("pageSize=10"),
      expect.anything(),
      expect.anything(),
    );
    expect(
      screen.getByText(/hiển thị 1–1 trên 15 thể loại/i),
    ).toBeInTheDocument();

    const prevButton = screen.getByRole("button", { name: /trang trước/i });
    const nextButton = screen.getByRole("button", { name: /trang sau/i });
    // Icon <svg> must be a direct child of <button> (not wrapped in an inline <span>) so icon + text stay on 1 row
    expect(prevButton.querySelector(":scope > svg")).not.toBeNull();
    expect(nextButton.querySelector(":scope > svg")).not.toBeNull();
    expect(nextButton.className).toMatch(/whitespace-nowrap/);

    await user.click(nextButton);
    expect(await screen.findByText("Hoạt hình")).toBeInTheDocument();
    expect(router.state.location.search).toContain("page=2");
    expect(
      screen.getByText(/hiển thị 11–11 trên 15 thể loại/i),
    ).toBeInTheDocument();
  });

  it("shows up to 3 debounced search suggestions without mutating table URL until a suggestion is chosen", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn().mockImplementation(async (path) => {
      const url = new URL(`http://test.local${path}`);
      const q = url.searchParams.get("q") ?? "";
      const pageSize = Number(url.searchParams.get("pageSize") ?? "10");
      if (pageSize === 3 && q === "hanh") {
        return {
          items: [
            { id: "bbbb1111-1111-4111-8111-111111111111", name: "Hành động" },
            { id: "bbbb2222-2222-4222-8222-222222222222", name: "Hành trình" },
            { id: "bbbb3333-3333-4333-8333-333333333333", name: "Phim hành động" },
          ],
          page: 1,
          pageSize: 3,
          totalItems: 3,
        };
      }
      if (q === "Hành động") {
        return {
          items: [
            { id: "bbbb1111-1111-4111-8111-111111111111", name: "Hành động" },
          ],
          page: 1,
          pageSize: 10,
          totalItems: 1,
        };
      }
      return {
        items: [
          { id: "bbbb4444-4444-4444-8444-444444444444", name: "Tâm lý" },
        ],
        page: 1,
        pageSize: 10,
        totalItems: 1,
      };
    });

    const { router } = renderGenresRoute({ requestAuthorized });
    expect(await screen.findByText("Tâm lý")).toBeInTheDocument();

    const searchInput = screen.getByLabelText(/tìm kiếm thể loại/i);
    await user.type(searchInput, "hanh");

    const listbox = await screen.findByRole("listbox", {
      name: /gợi ý thể loại/i,
    });
    const options = within(listbox).getAllByRole("option");
    expect(options).toHaveLength(3);
    expect(options.map((o) => o.textContent?.trim())).toEqual([
      "Hành động",
      "Hành trình",
      "Phim hành động",
    ]);
    // Table URL has not changed while only typing suggestions
    expect(router.state.location.search).toBe("");

    await user.click(options[0]);
    expect(await screen.findByText("Hành động")).toBeInTheDocument();
    expect(router.state.location.search).toContain("q=H%C3%A0nh");
    expect(
      screen.queryByRole("listbox", { name: /gợi ý thể loại/i }),
    ).not.toBeInTheDocument();
  });

  it("Toast auto-dismisses after 5000ms by default", () => {
    vi.useFakeTimers();
    try {
      const onDismiss = vi.fn();
      render(<Toast message='Đã thêm thể loại "Hành động".' onDismiss={onDismiss} />);

      act(() => {
        vi.advanceTimersByTime(4999);
      });
      expect(onDismiss).not.toHaveBeenCalled();

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(onDismiss).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("EditGenreDialog validates locally, previews normalized output, handles cancel/409/404, and renames on 200 without Delete buttons", async () => {
    const user = userEvent.setup();
    let genres = [
      { id: "bbbb1111-1111-4111-8111-111111111111", name: "Hành động" },
      { id: "bbbb2222-2222-4222-8222-222222222222", name: "Tâm lý" },
    ];
    let patchBehavior = "normal";
    const patchCalls = [];

    const requestAuthorized = vi.fn().mockImplementation(async (path, opts) => {
      if (path.startsWith("/admin/genres") && (!opts?.method || opts.method === "GET")) {
        return {
          items: [...genres],
          page: 1,
          pageSize: 10,
          totalItems: genres.length,
        };
      }
      if (
        path === "/admin/genres/bbbb1111-1111-4111-8111-111111111111" &&
        opts?.method === "PATCH"
      ) {
        patchCalls.push(opts.body);
        if (patchBehavior === "not_found") {
          throw new ApiError({
            status: 404,
            code: ERROR_CODES.RESOURCE_NOT_FOUND,
            message: "Không tìm thấy thể loại.",
          });
        }
        if (opts.body.name.toLowerCase() === "tâm lý") {
          throw new ApiError({
            status: 409,
            code: ERROR_CODES.CONFLICT,
            message: "Thể loại phim đã tồn tại.",
            details: [{ field: "name", message: "Tên thể loại này đã tồn tại." }],
          });
        }
        genres = genres.map((g) =>
          g.id === "bbbb1111-1111-4111-8111-111111111111"
            ? { ...g, name: opts.body.name }
            : g,
        );
        return {
          id: "bbbb1111-1111-4111-8111-111111111111",
          name: opts.body.name,
        };
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    renderGenresRoute({ requestAuthorized });
    const editBtn = await screen.findByRole("button", {
      name: /chỉnh sửa thể loại hành động/i,
    });

    // Open dialog & cancel -> 0 PATCH calls and focus restored to trigger
    await user.click(editBtn);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByDisplayValue("Hành động")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /^hủy$/i }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(patchCalls).toHaveLength(0);
    expect(editBtn).toHaveFocus();

    // Open again -> 409 duplicate mapped to dialog field -> 404 alert -> 200 success
    await user.click(editBtn);
    const openDialog = screen.getByRole("dialog");
    const editInput = within(openDialog).getByLabelText(/tên thể loại/i);
    const saveBtn = within(openDialog).getByRole("button", {
      name: /lưu thay đổi/i,
    });

    await user.clear(editInput);
    await user.type(editInput, "tâm lý");
    await user.click(saveBtn);
    expect(
      await within(openDialog).findByText(/tên thể loại này đã tồn tại/i),
    ).toBeInTheDocument();

    patchBehavior = "not_found";
    await user.clear(editInput);
    await user.type(editInput, "Kinh dị");
    await user.click(saveBtn);
    expect(
      await within(openDialog).findByText(/không tìm thấy dữ liệu/i),
    ).toBeInTheDocument();

    patchBehavior = "normal";
    await user.clear(editInput);
    await user.type(editInput, "  hành   động 3D  ");
    expect(
      within(openDialog).getByText(/tên sẽ lưu:\s*"Hành động 3D"/i),
    ).toBeInTheDocument();
    await user.click(saveBtn);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(
      await screen.findByText(/đã cập nhật thể loại thành "Hành động 3D"/i),
    ).toBeInTheDocument();
    expect(await screen.findByText("Hành động 3D")).toBeInTheDocument();
  });
});
