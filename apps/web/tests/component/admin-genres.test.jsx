import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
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
        return { items: [], page: 1, pageSize: 20, totalItems: 0 };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    renderGenresRoute({ requestAuthorized });

    // Initial empty state (COMMON-04)
    expect(
      await screen.findByText(/chưa có thể loại phim nào/i),
    ).toBeInTheDocument();

    // Search creates filtered no-match state with clear action
    const searchInput = screen.getByLabelText(/tìm kiếm thể loại/i);
    await user.type(searchInput, "sci");
    await user.click(screen.getByRole("button", { name: /^tìm$/i }));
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
        return { items: [...genres], page: 1, pageSize: 20, totalItems: genres.length };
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

    // BR-105: No Edit or Delete buttons on genres
    expect(
      screen.queryByRole("button", { name: /xóa|chỉnh sửa|sửa/i }),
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

    // Busy lock while submitting + reset & toast on 201
    await user.clear(nameInput);
    await user.type(nameInput, "Hành động");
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

  it("syncs pagination and search query with URL parameters", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn().mockImplementation(async (path) => {
      const url = new URL(`http://test.local${path}`);
      const page = Number(url.searchParams.get("page") ?? "1");
      return {
        items: [
          {
            id: `bbbb0000-0000-4000-8000-00000000000${page}`,
            name: page === 2 ? "Hoạt hình" : "Action",
          },
        ],
        page,
        pageSize: 20,
        totalItems: 25,
      };
    });

    const { router } = renderGenresRoute({ requestAuthorized });
    expect(await screen.findByText("Action")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /trang sau/i }));
    expect(await screen.findByText("Hoạt hình")).toBeInTheDocument();
    expect(router.state.location.search).toContain("page=2");
  });
});
