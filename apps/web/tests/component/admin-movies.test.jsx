import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { PosterPreview } from "../../src/components/admin-catalog/poster-preview.jsx";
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

const GENRE_DRAMA = {
  id: "bbbb1111-1111-4111-8111-111111111111",
  name: "Drama",
};
const GENRE_ACTION = {
  id: "bbbb2222-2222-4222-8222-222222222222",
  name: "Action",
};
const MOVIE_ID = "cccc1111-1111-4111-8111-111111111111";
const VALID_POSTER =
  "https://res.cloudinary.com/local-dev-cinema/image/upload/v1734567890/posters/river.jpg";

function renderAdminMoviesRoute({
  initialEntries = ["/admin/movies"],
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

describe("SCR-ADM-07 & SCR-ADM-08 Movie management UI (RTL)", () => {
  it("PosterPreview renders 2:3 lazy image with alt and switches to fallback placeholder on empty or onError", () => {
    const { rerender } = render(
      <PosterPreview posterUrl={null} title="River" />,
    );
    expect(screen.getByText(/chưa có poster/i)).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();

    rerender(<PosterPreview posterUrl={VALID_POSTER} title="River" />);
    const img = screen.getByRole("img", { name: /poster phim river/i });
    expect(img).toHaveAttribute("loading", "lazy");
    expect(img.closest("div")).toHaveClass("aspect-[2/3]");

    fireEvent.error(img);
    expect(screen.getByText(/không tải được poster/i)).toBeInTheDocument();
  });

  it("SCR-ADM-07 renders CatalogStatus copy (M-09), status/genre filters (M-08), zero Delete buttons, and empty/error states", async () => {
    const user = userEvent.setup();
    let mode = "populated";
    const requestAuthorized = vi.fn().mockImplementation(async (path) => {
      if (path.startsWith("/admin/genres")) {
        return {
          items: [GENRE_DRAMA, GENRE_ACTION],
          page: 1,
          pageSize: 50,
          totalItems: 2,
        };
      }
      if (path.startsWith("/admin/movies")) {
        if (mode === "error") {
          throw new ApiError({
            status: 500,
            code: ERROR_CODES.INTERNAL_ERROR,
            message: "Server error",
          });
        }
        if (mode === "empty") {
          return { items: [], page: 1, pageSize: 10, totalItems: 0 };
        }
        const url = new URL(`http://test.local${path}`);
        const status = url.searchParams.get("status");
        const items =
          status === "archived"
            ? [
                {
                  id: MOVIE_ID,
                  title: "Archived Film",
                  posterUrl: null,
                  genres: [GENRE_DRAMA],
                  description: "Old film",
                  durationMinutes: 95,
                  status: "archived",
                },
              ]
            : [
                {
                  id: MOVIE_ID,
                  title: "River",
                  posterUrl: VALID_POSTER,
                  genres: [GENRE_DRAMA],
                  description: "A journey",
                  durationMinutes: 105,
                  status: "active",
                },
              ];
        return { items, page: 1, pageSize: 10, totalItems: items.length };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    const { router } = renderAdminMoviesRoute({ requestAuthorized });

    // M-09 fixed copy, clean header without internal code eyebrow, + Thêm phim CTA
    expect(
      await screen.findByText(
        /danh sách phim đang hoạt động và đã lưu trữ trong kho phim/i,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/scr-adm-07/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/đang chiếu, sắp chiếu/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /thêm phim/i }),
    ).toHaveAttribute("href", "/admin/movies/new");

    const table = await screen.findByRole("table");
    expect(requestAuthorized).toHaveBeenCalledWith(
      expect.stringContaining("pageSize=10"),
      expect.anything(),
      expect.anything(),
    );
    const searchBtn = screen.getByRole("button", { name: /^tìm kiếm$/i });
    expect(searchBtn.querySelector(":scope > svg")).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: /^tìm$/i }),
    ).not.toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Tên phim" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Thể loại" })).toBeInTheDocument();
    expect(within(table).getByText("River")).toBeInTheDocument();
    expect(within(table).getByText("Drama")).toBeInTheDocument();
    expect(within(table).getByText("Đang hoạt động")).toBeInTheDocument();
    expect(
      within(table).getByRole("link", { name: "Chỉnh sửa phim River" }),
    ).toHaveTextContent("Sửa");
    expect(
      screen.queryByRole("button", { name: /xóa phim/i }),
    ).not.toBeInTheDocument();

    // Debounced 3-item movie suggestions -> updates URL only when selected
    const searchInput = screen.getByLabelText(/tìm theo tên phim/i);
    await user.type(searchInput, "ri");
    const listbox = await screen.findByRole("listbox", { name: /gợi ý phim/i });
    expect(within(listbox).getAllByRole("option")).toHaveLength(1);
    expect(router.state.location.search).toBe("");
    await user.click(within(listbox).getByRole("option"));
    expect(router.state.location.search).toContain("q=River");
    await user.click(screen.getByRole("button", { name: /xóa lọc/i }));

    // Filter by status=archived (M-08) -> updates URL
    const statusSelect = screen.getByLabelText(/trạng thái/i);
    await user.selectOptions(statusSelect, "archived");
    expect(await screen.findByText("Archived Film")).toBeInTheDocument();
    expect(router.state.location.search).toContain("status=archived");

    // Filtered no-match vs error retry
    mode = "empty";
    await user.selectOptions(statusSelect, "active");
    expect(
      await screen.findByText(/không tìm thấy phim phù hợp/i),
    ).toBeInTheDocument();

    mode = "error";
    await user.click(screen.getByRole("button", { name: /xóa bộ lọc/i }));
    expect(
      await screen.findByText(/không thể tải danh sách phim/i),
    ).toBeInTheDocument();

    mode = "populated";
    await user.click(screen.getByRole("button", { name: /thử lại/i }));
    expect(await screen.findByText("River")).toBeInTheDocument();
  });

  it("SCR-ADM-08 MovieForm validates empty description (M-04), duration <= 0, and poster transformation segment (M-07), maps 422 details, and handles timeout (COMMON-13)", async () => {
    const user = userEvent.setup();
    let submitBehavior = "validation422";
    const requestAuthorized = vi.fn().mockImplementation(async (path, opts) => {
      if (path.startsWith("/admin/genres")) {
        return {
          items: [GENRE_DRAMA, GENRE_ACTION],
          page: 1,
          pageSize: 50,
          totalItems: 2,
        };
      }
      if (path === "/admin/movies" && opts?.method === "POST") {
        if (submitBehavior === "validation422") {
          throw new ApiError({
            status: 422,
            code: ERROR_CODES.VALIDATION_ERROR,
            message: "Validation failed",
            details: [{ field: "title", message: "Tên phim không hợp lệ" }],
          });
        }
        if (submitBehavior === "networkError") {
          throw new ApiError({
            status: 0,
            code: "NETWORK_ERROR",
            message: "Network timeout",
          });
        }
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    renderAdminMoviesRoute({
      initialEntries: ["/admin/movies/new"],
      requestAuthorized,
    });

    expect(await screen.findByText(/hỗ trợ jpg, png, webp/i)).toBeInTheDocument();
    expect(screen.queryByText(/scr-adm-08/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/br-107/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/cinema\/posters/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/cloudinary media library/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/suất chiếu đã xếp lịch/i)).not.toBeInTheDocument();
    const breadcrumb = screen.getByRole("navigation", { name: /đường dẫn/i });
    expect(within(breadcrumb).getByRole("button", { name: "Phim" })).toBeInTheDocument();
    expect(within(breadcrumb).getByText("Thêm phim mới")).toBeInTheDocument();
    const topBackBtn = screen.getByRole("button", { name: /quay lại danh sách/i });
    expect(topBackBtn).toBeInTheDocument();
    expect(
      screen.getByText(/^thể loại$/i, { selector: "label" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^hủy$/i })).toBeInTheDocument();

    const titleInput = screen.getByLabelText(/tên phim/i);
    const descInput = screen.getByLabelText(/mô tả phim/i);
    const durationInput = screen.getByLabelText(/thời lượng/i);
    expect(screen.queryByLabelText(/url poster cloudinary/i)).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /nhập url poster thủ công/i }),
    );
    const posterInput = screen.getByLabelText(/url poster cloudinary/i);
    const submitBtn = screen.getByRole("button", { name: /tạo phim/i });

    // M-04 empty/whitespace description, duration <= 0, M-07 transformation segment rejected locally
    await user.type(titleInput, "Dòng Sông");
    await user.type(descInput, "   ");
    await user.clear(durationInput);
    await user.type(durationInput, "0");
    await user.click(posterInput);
    await user.paste(
      "https://res.cloudinary.com/local-dev-cinema/image/upload/c_fill,w_300/v1734567890/posters/river.jpg",
    );
    await user.click(submitBtn);

    expect(
      await screen.findByText(/vui lòng nhập mô tả phim/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/thời lượng phim phải là số nguyên dương/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/không chứa transformation/i),
    ).toBeInTheDocument();
    expect(
      requestAuthorized.mock.calls.filter(([, o]) => o?.method === "POST"),
    ).toHaveLength(0);

    // Dirty form guard (COMMON-09) via header back button & footer Hủy
    await user.click(screen.getByRole("button", { name: /^hủy$/i }));
    const leaveDialog = await screen.findByRole("dialog", {
      name: /rời khỏi biểu mẫu/i,
    });
    expect(leaveDialog).toBeInTheDocument();
    await user.click(
      within(leaveDialog).getByRole("button", { name: /ở lại chỉnh sửa/i }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Fix client values -> server 422 maps to title field while preserving inputs (COMMON-06)
    await user.clear(descInput);
    await user.type(descInput, "Câu chuyện miền Tây");
    await user.clear(durationInput);
    await user.type(durationInput, "105");
    await user.clear(posterInput);
    await user.click(posterInput);
    await user.paste(VALID_POSTER);
    await user.click(submitBtn);

    expect(
      await screen.findByText(/vui lòng nhập tên phim/i),
    ).toBeInTheDocument();
    expect(descInput).toHaveValue("Câu chuyện miền Tây");

    // Timeout / network failure enters COMMON-13 without claiming success
    submitBehavior = "networkError";
    await user.click(submitBtn);
    expect(
      await screen.findByText(/chưa xác nhận được kết quả lưu/i),
    ).toBeInTheDocument();
  });

  it("SCR-ADM-08 edit mode prefills genres.map(id) (M-05), sends only changed fields on PATCH, handles Archive dialog + 409 CATALOG_IN_USE (M-08/M-10) + restore", async () => {
    const user = userEvent.setup();
    let currentMovie = {
      id: MOVIE_ID,
      title: "River",
      posterUrl: VALID_POSTER,
      genres: [GENRE_DRAMA],
      description: "A return to the river",
      durationMinutes: 105,
      status: "active",
    };
    let archiveMode = "conflict";
    const patchCalls = [];

    const requestAuthorized = vi.fn().mockImplementation(async (path, opts) => {
      if (path.startsWith("/admin/genres")) {
        return {
          items: [GENRE_DRAMA, GENRE_ACTION],
          page: 1,
          pageSize: 50,
          totalItems: 2,
        };
      }
      if (path === `/admin/movies/${MOVIE_ID}` && (!opts?.method || opts.method === "GET")) {
        return { ...currentMovie };
      }
      if (path === `/admin/movies/${MOVIE_ID}` && opts?.method === "PATCH") {
        patchCalls.push(opts.body);
        if (opts.body.status === "archived" && archiveMode === "conflict") {
          throw new ApiError({
            status: 409,
            code: ERROR_CODES.CATALOG_IN_USE,
            message: "Phim đang có suất chiếu mở bán hoặc đang chiếu.",
          });
        }
        currentMovie = {
          ...currentMovie,
          ...opts.body,
          genres:
            opts.body.genreIds !== undefined
              ? [GENRE_DRAMA, GENRE_ACTION].filter((g) =>
                  opts.body.genreIds.includes(g.id),
                )
              : currentMovie.genres,
        };
        return { ...currentMovie };
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    renderAdminMoviesRoute({
      initialEntries: [`/admin/movies/${MOVIE_ID}/edit`],
      requestAuthorized,
    });

    // Wait for prefill (M-05), edit-mode duration guidance without BR-107 prefix, and genre count
    expect(await screen.findByDisplayValue("River")).toBeInTheDocument();
    expect(
      screen.getByText(/thay đổi thời lượng chỉ áp dụng cho các suất chiếu tạo mới/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/br-107/i)).not.toBeInTheDocument();
    expect(screen.getByText(/đã chọn:\s*1/i)).toBeInTheDocument();
    const dramaCheckbox = await screen.findByRole("checkbox", {
      name: "Drama",
    });
    const actionCheckbox = screen.getByRole("checkbox", { name: "Action" });
    expect(dramaCheckbox).toBeChecked();
    expect(dramaCheckbox.closest("label")?.className).toContain("border-[var(--primary)]");
    expect(actionCheckbox).not.toBeChecked();
    expect(actionCheckbox.closest("label")?.className).not.toContain("border-[var(--primary)]");

    // Update only title -> PATCH sends only { title }
    const titleInput = screen.getByLabelText(/tên phim/i);
    await user.clear(titleInput);
    await user.type(titleInput, "River Extended");
    await user.click(screen.getByRole("button", { name: /lưu thay đổi/i }));

    await waitFor(() => {
      expect(patchCalls).toContainEqual({ title: "River Extended" });
    });

    // Archive dialog cancel makes zero API calls
    await user.click(screen.getByRole("button", { name: /lưu trữ phim/i }));
    const archiveDialog = await screen.findByRole("dialog");
    expect(archiveDialog).toBeInTheDocument();
    await user.click(within(archiveDialog).getByRole("button", { name: /^hủy$/i }));
    expect(patchCalls).toHaveLength(1);

    // Archive confirm -> 409 CATALOG_IN_USE displays OPERATIONS-03 alert and keeps active
    await user.click(screen.getByRole("button", { name: /lưu trữ phim/i }));
    await user.click(screen.getByRole("button", { name: /xác nhận lưu trữ/i }));
    expect(
      await screen.findByText(/không thể lưu trữ phim vì đang có suất chiếu mở bán/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Đang hoạt động")).toBeInTheDocument();

    // Archive confirm succeeds when allowed -> badge changes to Đã lưu trữ, then restore succeeds
    archiveMode = "allow";
    await user.click(screen.getByRole("button", { name: /lưu trữ phim/i }));
    await user.click(screen.getByRole("button", { name: /xác nhận lưu trữ/i }));
    expect(await screen.findByText("Đã lưu trữ")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /khôi phục phim/i }));
    await user.click(screen.getByRole("button", { name: /xác nhận khôi phục/i }));
    expect(await screen.findByText("Đang hoạt động")).toBeInTheDocument();
  });

  it("SCR-ADM-08 renders safe COMMON-12 not-found state when movieId does not exist", async () => {
    const requestAuthorized = vi.fn().mockImplementation(async (path) => {
      if (path.startsWith("/admin/genres")) {
        return { items: [], page: 1, pageSize: 50, totalItems: 0 };
      }
      if (path.startsWith("/admin/movies/")) {
        throw new ApiError({
          status: 404,
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: "Không tìm thấy phim.",
        });
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    renderAdminMoviesRoute({
      initialEntries: [`/admin/movies/${MOVIE_ID}/edit`],
      requestAuthorized,
    });

    expect(
      await screen.findByText(/không tìm thấy phim yêu cầu/i),
    ).toBeInTheDocument();
  });

  it("preserves SCR-ADM-07 search, genre, status, and page context when returning from SCR-ADM-08 via Back/Cancel and confirmed leave", async () => {
    const user = userEvent.setup();
    const initialSearch = `?q=River&genreId=${GENRE_DRAMA.id}&status=active&page=2`;
    const movieRecord = {
      id: MOVIE_ID,
      title: "River",
      posterUrl: VALID_POSTER,
      genres: [GENRE_DRAMA],
      description: "A journey",
      durationMinutes: 105,
      status: "active",
    };

    const requestAuthorized = vi.fn().mockImplementation(async (path, opts) => {
      if (path.startsWith("/admin/genres")) {
        return {
          items: [GENRE_DRAMA, GENRE_ACTION],
          page: 1,
          pageSize: 50,
          totalItems: 2,
        };
      }
      if (path.startsWith("/admin/movies?")) {
        return {
          items: [movieRecord],
          page: 2,
          pageSize: 10,
          totalItems: 11,
        };
      }
      if (
        (path === `/admin/movies/${MOVIE_ID}` ||
          path === "/admin/movies/cccc2222-2222-4222-8222-222222222222") &&
        (!opts?.method || opts.method === "GET")
      ) {
        return {
          ...movieRecord,
          id: path.split("/").pop(),
        };
      }
      if (path === "/admin/movies" && opts?.method === "POST") {
        return { ...movieRecord, id: "cccc2222-2222-4222-8222-222222222222" };
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    const { router } = renderAdminMoviesRoute({
      initialEntries: [`/admin/movies${initialSearch}`],
      requestAuthorized,
    });

    // 1. Open edit from filtered/paginated list -> dirty form -> confirm "Rời trang"
    await user.click(
      await screen.findByRole("link", { name: "Chỉnh sửa phim River" }),
    );
    const titleInput = await screen.findByRole("textbox", { name: /^tên phim$/i });
    expect(titleInput).toHaveValue("River");
    await user.type(titleInput, " Edited");
    expect(titleInput).toHaveValue("River Edited");

    await user.click(
      screen.getByRole("button", { name: /quay lại danh sách/i }),
    );
    const leaveDialog = await screen.findByRole(
      "dialog",
      { name: /rời khỏi biểu mẫu/i },
      { timeout: 3000 },
    );
    await user.click(
      within(leaveDialog).getByRole("button", { name: /rời trang/i }),
    );

    expect(router.state.location.pathname).toBe("/admin/movies");
    const returnedParams = new URLSearchParams(router.state.location.search);
    expect(returnedParams.get("q")).toBe("River");
    expect(returnedParams.get("genreId")).toBe(GENRE_DRAMA.id);
    expect(returnedParams.get("status")).toBe("active");
    expect(returnedParams.get("page")).toBe("2");

    // 2. Open create from filtered/paginated list -> clean Cancel preserves context
    await user.click(screen.getByRole("link", { name: /thêm phim/i }));
    await screen.findByRole("heading", { name: /thêm phim mới/i });
    await user.click(screen.getByRole("button", { name: /^hủy$/i }));

    expect(router.state.location.pathname).toBe("/admin/movies");
    const afterCancelParams = new URLSearchParams(router.state.location.search);
    expect(afterCancelParams.get("q")).toBe("River");
    expect(afterCancelParams.get("genreId")).toBe(GENRE_DRAMA.id);
    expect(afterCancelParams.get("status")).toBe("active");
    expect(afterCancelParams.get("page")).toBe("2");

    // 3. Create -> replace redirect to edit -> Back preserves list context
    await user.click(screen.getByRole("link", { name: /thêm phim/i }));
    await screen.findByRole("heading", { name: /thêm phim mới/i });
    await user.type(screen.getByLabelText(/tên phim/i), "New Film");
    await user.type(screen.getByLabelText(/mô tả phim/i), "Created from list");
    await user.click(screen.getByRole("button", { name: /tạo phim/i }));
    await screen.findByRole(
      "heading",
      { name: /chỉnh sửa: river/i },
      { timeout: 3000 },
    );

    await user.click(
      screen.getByRole("button", { name: /quay lại danh sách/i }),
    );
    expect(router.state.location.pathname).toBe("/admin/movies");
    const afterCreateParams = new URLSearchParams(router.state.location.search);
    expect(afterCreateParams.get("q")).toBe("River");
    expect(afterCreateParams.get("genreId")).toBe(GENRE_DRAMA.id);
    expect(afterCreateParams.get("status")).toBe("active");
    expect(afterCreateParams.get("page")).toBe("2");
  });

  it("SCR-ADM-08 create & edit: uploads poster via ADM-16B signed XHR with progress, auto-populates preview, and submits posterUrl (#83)", async () => {
    const user = userEvent.setup();
    const UPLOADED_POSTER_1 =
      "https://res.cloudinary.com/local-dev-cinema/image/upload/v1734567900/cinema/posters/new-poster.png";
    const UPLOADED_POSTER_2 =
      "https://res.cloudinary.com/local-dev-cinema/image/upload/v1734567999/cinema/posters/edited-poster.webp";
    const SIGNATURE = {
      uploadUrl: "https://api.cloudinary.com/v1_1/local-dev-cinema/image/upload",
      cloudName: "local-dev-cinema",
      apiKey: "123456789012345",
      timestamp: 1734567900,
      signature: "b".repeat(40),
      uploadPreset: "cinema_posters",
      folder: "cinema/posters",
      allowedFormats: ["jpg", "png", "webp"],
    };

    /** @type {Array<{ upload: { onprogress: any }, onload: any, onerror: any, onabort: any, status: number, responseText: string, open: any, send: any, abort: any }>} */
    const xhrInstances = [];
    class MockXhr {
      constructor() {
        this.status = 0;
        this.responseText = "";
        this.upload = { onprogress: null };
        this.onload = null;
        this.onerror = null;
        this.onabort = null;
        this.open = vi.fn();
        this.send = vi.fn();
        this.abort = vi.fn(() => {
          this.onabort?.();
        });
        xhrInstances.push(this);
      }
    }
    vi.stubGlobal("XMLHttpRequest", MockXhr);

    let createdPayload = null;
    let patchedPayload = null;
    let movieRecord = {
      id: MOVIE_ID,
      title: "Uploaded Film",
      description: "Uploaded synopsis",
      durationMinutes: 110,
      posterUrl: UPLOADED_POSTER_1,
      genres: [],
      status: "active",
    };

    const requestAuthorized = vi.fn().mockImplementation(async (path, opts) => {
      if (path.startsWith("/admin/genres")) {
        return { items: [GENRE_DRAMA], page: 1, pageSize: 50, totalItems: 1 };
      }
      if (
        path === "/admin/movies/poster-upload-signature" &&
        opts?.method === "POST"
      ) {
        return SIGNATURE;
      }
      if (path === "/admin/movies" && opts?.method === "POST") {
        createdPayload = opts.body;
        movieRecord = { ...movieRecord, ...opts.body, id: MOVIE_ID };
        return movieRecord;
      }
      if (path === `/admin/movies/${MOVIE_ID}` && (!opts?.method || opts.method === "GET")) {
        return movieRecord;
      }
      if (path === `/admin/movies/${MOVIE_ID}` && opts?.method === "PATCH") {
        patchedPayload = opts.body;
        movieRecord = { ...movieRecord, ...opts.body };
        return movieRecord;
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    try {
      renderAdminMoviesRoute({
        initialEntries: ["/admin/movies/new"],
        requestAuthorized,
      });

      await screen.findByRole("heading", { name: /thêm phim mới/i });
      await user.type(screen.getByLabelText(/tên phim/i), "Uploaded Film");
      await user.type(screen.getByLabelText(/mô tả phim/i), "Uploaded synopsis");

      const fileInput = screen.getByLabelText(/chọn tệp ảnh poster/i);
      const pngFile = new File(["png-bytes"], "poster.png", {
        type: "image/png",
      });
      fireEvent.change(fileInput, { target: { files: [pngFile] } });

      await waitFor(() => expect(xhrInstances.length).toBe(1));
      const firstXhr = xhrInstances[0];
      firstXhr.upload.onprogress?.({
        lengthComputable: true,
        loaded: 50,
        total: 100,
      });

      const progressBar = await screen.findByRole("progressbar");
      expect(progressBar).toHaveAttribute("aria-valuenow", "50");
      expect(screen.getByRole("button", { name: /tạo phim/i })).toBeDisabled();

      // Programmatic submit while upload is active must be ignored
      const formEl = /** @type {HTMLFormElement} */ (
        screen.getByLabelText(/tên phim/i).closest("form")
      );
      fireEvent.submit(formEl);
      await Promise.resolve();
      expect(createdPayload).toBeNull();
      expect(requestAuthorized).not.toHaveBeenCalledWith(
        "/admin/movies",
        expect.anything(),
      );

      firstXhr.status = 200;
      firstXhr.responseText = JSON.stringify({ secure_url: UPLOADED_POSTER_1 });
      firstXhr.onload?.();

      await waitFor(() =>
        expect(
          screen.getByRole("img", { name: /poster phim uploaded film/i }),
        ).toHaveAttribute("src", UPLOADED_POSTER_1),
      );
      expect(
        screen.getByText(/đã tải ảnh poster lên cloudinary và tự động điền url/i),
      ).toBeInTheDocument();
      await user.click(
        screen.getByRole("button", { name: /nhập url poster thủ công/i }),
      );
      const posterInput = screen.getByLabelText(/url poster cloudinary/i);
      expect(posterInput).toHaveValue(UPLOADED_POSTER_1);

      await user.click(screen.getByRole("button", { name: /tạo phim/i }));
      await screen.findByRole("heading", { name: /chỉnh sửa: uploaded film/i });
      expect(createdPayload).toMatchObject({ posterUrl: UPLOADED_POSTER_1 });

      // Edit mode: upload replacement WebP poster and save PATCH
      const editFileInput = screen.getByLabelText(/chọn tệp ảnh poster/i);
      const webpFile = new File(["webp-bytes"], "poster-2.webp", {
        type: "image/webp",
      });
      fireEvent.change(editFileInput, { target: { files: [webpFile] } });

      await waitFor(() => expect(xhrInstances.length).toBe(2));
      const secondXhr = xhrInstances[1];
      secondXhr.status = 200;
      secondXhr.responseText = JSON.stringify({ secure_url: UPLOADED_POSTER_2 });
      secondXhr.onload?.();

      await waitFor(() =>
        expect(
          screen.getByRole("img", { name: /poster phim uploaded film/i }),
        ).toHaveAttribute("src", UPLOADED_POSTER_2),
      );
      await user.click(
        screen.getByRole("button", { name: /nhập url poster thủ công/i }),
      );
      const editPosterInput = screen.getByLabelText(/url poster cloudinary/i);
      await waitFor(() => expect(editPosterInput).toHaveValue(UPLOADED_POSTER_2));
      await waitFor(() => expect(editPosterInput).toBeEnabled());
      expect(
        screen.getByText(/đã tải ảnh poster lên cloudinary và tự động điền url/i),
      ).toBeInTheDocument();

      // Manual edit/clear hides stale upload success banner; re-entering URL keeps it hidden
      await user.clear(editPosterInput);
      await waitFor(() =>
        expect(
          screen.queryByText(
            /đã tải ảnh poster lên cloudinary và tự động điền url/i,
          ),
        ).not.toBeInTheDocument(),
      );
      await user.type(editPosterInput, UPLOADED_POSTER_2);

      // 1-click "Xóa poster" clears posterUrl and shows placeholder, then re-enter to test PATCH
      await user.click(screen.getByRole("button", { name: /xóa poster/i }));
      expect(editPosterInput).toHaveValue("");
      expect(screen.getByText(/chưa có poster/i)).toBeInTheDocument();
      await user.type(editPosterInput, UPLOADED_POSTER_2);

      await user.click(screen.getByRole("button", { name: /lưu thay đổi/i }));
      await waitFor(() =>
        expect(patchedPayload).toEqual({ posterUrl: UPLOADED_POSTER_2 }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("SCR-ADM-08 poster upload rejects invalid files locally, handles 503 failure, and supports cancel without losing existing posterUrl (#83)", async () => {
    const user = userEvent.setup();
    let failSignature = false;
    const xhrInstances = [];
    class MockXhr {
      constructor() {
        this.status = 0;
        this.responseText = "";
        this.upload = { onprogress: null };
        this.onload = null;
        this.onerror = null;
        this.onabort = null;
        this.open = vi.fn();
        this.send = vi.fn();
        this.abort = vi.fn(() => {
          this.onabort?.();
        });
        xhrInstances.push(this);
      }
    }
    vi.stubGlobal("XMLHttpRequest", MockXhr);

    const requestAuthorized = vi.fn().mockImplementation(async (path, opts) => {
      if (path.startsWith("/admin/genres")) {
        return { items: [GENRE_DRAMA], page: 1, pageSize: 50, totalItems: 1 };
      }
      if (path === `/admin/movies/${MOVIE_ID}`) {
        return {
          id: MOVIE_ID,
          title: "River",
          description: "A journey",
          durationMinutes: 105,
          posterUrl: VALID_POSTER,
          genres: [GENRE_DRAMA],
          status: "active",
        };
      }
      if (
        path === "/admin/movies/poster-upload-signature" &&
        opts?.method === "POST"
      ) {
        if (failSignature) {
          throw new ApiError({
            status: 503,
            code: ERROR_CODES.INTERNAL_ERROR,
            message: "Poster upload service is not configured",
          });
        }
        return {
          uploadUrl: "https://api.cloudinary.com/v1_1/local-dev-cinema/image/upload",
          cloudName: "local-dev-cinema",
          apiKey: "123456789012345",
          timestamp: 1734567900,
          signature: "c".repeat(40),
          uploadPreset: "cinema_posters",
          folder: "cinema/posters",
          allowedFormats: ["jpg", "png", "webp"],
        };
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    try {
      renderAdminMoviesRoute({
        initialEntries: [`/admin/movies/${MOVIE_ID}/edit`],
        requestAuthorized,
      });

      await user.click(
        await screen.findByRole("button", { name: /nhập url poster thủ công/i }),
      );
      const posterInput = screen.getByLabelText(/url poster cloudinary/i);
      expect(posterInput).toHaveValue(VALID_POSTER);

      // 1. Invalid GIF file -> inline alert, zero signature calls, posterUrl preserved
      const fileInput = screen.getByLabelText(/chọn tệp ảnh poster/i);
      const gifFile = new File(["gif-bytes"], "bad.gif", { type: "image/gif" });
      fireEvent.change(fileInput, { target: { files: [gifFile] } });

      expect(
        await screen.findByText(/định dạng tệp không hợp lệ/i),
      ).toBeInTheDocument();
      expect(requestAuthorized).not.toHaveBeenCalledWith(
        "/admin/movies/poster-upload-signature",
        expect.anything(),
      );
      expect(posterInput).toHaveValue(VALID_POSTER);

      // 2. Signature 503 failure -> Vietnamese alert, posterUrl preserved
      failSignature = true;
      const validJpg = new File(["jpg-bytes"], "ok.jpg", {
        type: "image/jpeg",
      });
      fireEvent.change(fileInput, { target: { files: [validJpg] } });

      expect(
        await screen.findByText(/dịch vụ tải ảnh poster chưa được cấu hình/i),
      ).toBeInTheDocument();
      expect(posterInput).toHaveValue(VALID_POSTER);

      // 3. Cancel active upload -> aborts XHR, restores idle state, preserves posterUrl
      failSignature = false;
      fireEvent.change(fileInput, { target: { files: [validJpg] } });
      await waitFor(() => expect(xhrInstances.length).toBe(1));

      const cancelBtn = await screen.findByRole("button", {
        name: /hủy tải lên/i,
      });
      await user.click(cancelBtn);

      expect(xhrInstances[0].abort).toHaveBeenCalledTimes(1);
      expect(posterInput).toHaveValue(VALID_POSTER);
      expect(
        screen.getByRole("button", { name: /lưu thay đổi/i }),
      ).not.toBeDisabled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("SCR-ADM-08 cancel-and-retry: keeps replacement upload busy and Save disabled when a cancelled upload settles late (#83)", async () => {
    const user = userEvent.setup();
    const REPLACEMENT_POSTER =
      "https://res.cloudinary.com/local-dev-cinema/image/upload/v1734567950/cinema/posters/replacement.webp";

    /** @type {Array<{ resolve: (v: any) => void, reject: (e: any) => void }>} */
    const signatureDeferreds = [];
    const xhrInstances = [];
    class MockXhr {
      constructor() {
        this.status = 0;
        this.responseText = "";
        this.upload = { onprogress: null };
        this.onload = null;
        this.onerror = null;
        this.onabort = null;
        this.open = vi.fn();
        this.send = vi.fn();
        this.abort = vi.fn(() => {
          this.onabort?.();
        });
        xhrInstances.push(this);
      }
    }
    vi.stubGlobal("XMLHttpRequest", MockXhr);

    let patchedPayload = null;
    const requestAuthorized = vi.fn().mockImplementation(async (path, opts) => {
      if (path.startsWith("/admin/genres")) {
        return { items: [GENRE_DRAMA], page: 1, pageSize: 50, totalItems: 1 };
      }
      if (
        path === `/admin/movies/${MOVIE_ID}` &&
        (!opts?.method || opts.method === "GET")
      ) {
        return {
          id: MOVIE_ID,
          title: "River",
          description: "A journey",
          durationMinutes: 105,
          posterUrl: VALID_POSTER,
          genres: [GENRE_DRAMA],
          status: "active",
        };
      }
      if (
        path === "/admin/movies/poster-upload-signature" &&
        opts?.method === "POST"
      ) {
        return new Promise((resolve, reject) => {
          signatureDeferreds.push({ resolve, reject });
        });
      }
      if (path === `/admin/movies/${MOVIE_ID}` && opts?.method === "PATCH") {
        patchedPayload = opts.body;
        return {
          id: MOVIE_ID,
          title: "River",
          description: "A journey",
          durationMinutes: 105,
          posterUrl: opts.body.posterUrl,
          genres: [GENRE_DRAMA],
          status: "active",
        };
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    try {
      renderAdminMoviesRoute({
        initialEntries: [`/admin/movies/${MOVIE_ID}/edit`],
        requestAuthorized,
      });

      const fileInput = await screen.findByLabelText(/chọn tệp ảnh poster/i);

      // 1. Start upload A whose ADM-16B signature request stays pending (e.g. awaiting token refresh)
      const fileA = new File(["bytes-a"], "poster-a.png", {
        type: "image/png",
      });
      fireEvent.change(fileInput, { target: { files: [fileA] } });

      await waitFor(() => expect(signatureDeferreds.length).toBe(1));
      expect(
        await screen.findByRole("button", { name: /hủy tải lên/i }),
      ).toBeInTheDocument();

      // 2. Cancel A while its signature promise is still pending
      await user.click(screen.getByRole("button", { name: /hủy tải lên/i }));

      // 3. Start replacement upload B immediately
      const fileB = new File(["bytes-b"], "poster-b.webp", {
        type: "image/webp",
      });
      fireEvent.change(fileInput, { target: { files: [fileB] } });

      await waitFor(() => expect(signatureDeferreds.length).toBe(2));
      const saveBtn = screen.getByRole("button", { name: /lưu thay đổi/i });
      expect(saveBtn).toBeDisabled();

      // 4. Now settle cancelled upload A's pending signature request while B is still uploading
      signatureDeferreds[0].resolve({
        uploadUrl: "https://api.cloudinary.com/v1_1/local-dev-cinema/image/upload",
        cloudName: "local-dev-cinema",
        apiKey: "123456789012345",
        timestamp: 1734567900,
        signature: "d".repeat(40),
        uploadPreset: "cinema_posters",
        folder: "cinema/posters",
        allowedFormats: ["jpg", "png", "webp"],
      });
      await new Promise((resolve) => setTimeout(resolve, 20));

      // 5. Verify B remains uploading with progress/cancel visible and Save still disabled
      expect(screen.getByRole("progressbar")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /hủy tải lên/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /lưu thay đổi/i }),
      ).toBeDisabled();
      expect(screen.getByText("poster-b.webp")).toBeInTheDocument();
      expect(patchedPayload).toBeNull();

      // 6. Settle B's signature and XHR -> replacement poster populates and saves cleanly
      signatureDeferreds[1].resolve({
        uploadUrl: "https://api.cloudinary.com/v1_1/local-dev-cinema/image/upload",
        cloudName: "local-dev-cinema",
        apiKey: "123456789012345",
        timestamp: 1734567950,
        signature: "e".repeat(40),
        uploadPreset: "cinema_posters",
        folder: "cinema/posters",
        allowedFormats: ["jpg", "png", "webp"],
      });

      await waitFor(() => expect(xhrInstances.length).toBe(1));
      xhrInstances[0].status = 200;
      xhrInstances[0].responseText = JSON.stringify({
        secure_url: REPLACEMENT_POSTER,
      });
      xhrInstances[0].onload?.();

      const previewImg = screen.getByRole("img", { name: /poster phim river/i });
      await waitFor(() =>
        expect(previewImg).toHaveAttribute("src", REPLACEMENT_POSTER),
      );
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: /lưu thay đổi/i }),
        ).toBeEnabled(),
      );

      await user.click(screen.getByRole("button", { name: /lưu thay đổi/i }));
      await waitFor(() =>
        expect(patchedPayload).toEqual({ posterUrl: REPLACEMENT_POSTER }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
