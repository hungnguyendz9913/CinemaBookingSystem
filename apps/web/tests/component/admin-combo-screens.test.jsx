import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { ApiError } from "../../src/features/auth/api.js";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { createAppRoutes } from "../../src/routes/router.jsx";

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

const ADMIN_STATE = {
  status: /** @type {const} */ ("authenticated"),
  accessToken: "admin-jwt",
  expiresAt: Date.now() + 900_000,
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

const COMBO_ACTIVE = "cccc1111-1111-4111-8111-111111111111";
const COMBO_ARCHIVED = "cccc5555-5555-4555-8555-555555555555";

function renderComboRoute({ initialEntries, requestAuthorized }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(createAppRoutes(), { initialEntries });
  const mockApi = {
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
        authApi={mockApi}
        skipBootstrap={true}
      >
        <RouterProvider router={router} />
      </AuthSessionProvider>
    </QueryClientProvider>,
  );

  return { ...view, router, requestAuthorized };
}

describe("SCR-ADM-11 (/admin/combos) — Concession combo list", () => {
  it("lists combos with VND prices, search, active/archived filter, pagination, Sửa links for both active and archived, and exposes NO Lưu trữ, Khôi phục, archive dialog, or Delete button (zero PATCH from list)", async () => {
    const user = userEvent.setup();
    const combos = [
      {
        id: COMBO_ACTIVE,
        name: "Combo Solo",
        description: "1 Bắp vừa + 1 Nước vừa",
        unitPriceVnd: 65000,
        status: "active",
      },
      {
        id: COMBO_ARCHIVED,
        name: "Combo Mùa Hè",
        description: null,
        unitPriceVnd: 49000,
        status: "archived",
      },
    ];

    const requestAuthorized = vi.fn(async (path, options) => {
      if (options?.method && options.method !== "GET") {
        throw new Error(`SCR-ADM-11 must not send ${options.method} ${path}`);
      }
      if (path.startsWith("/admin/concession-combos")) {
        const url = new URL(`http://local${path}`);
        const statusFilter = url.searchParams.get("status");
        const qFilter = (url.searchParams.get("q") ?? "").toLowerCase();
        const filtered = combos.filter((item) => {
          if (statusFilter && item.status !== statusFilter) return false;
          if (qFilter && !item.name.toLowerCase().includes(qFilter)) return false;
          return true;
        });
        return {
          items: filtered,
          page: 1,
          pageSize: 20,
          totalItems: filtered.length,
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    renderComboRoute({
      initialEntries: ["/admin/combos"],
      requestAuthorized,
    });

    expect(
      await screen.findByRole("heading", { name: /quản lý combo bắp nước/i }),
    ).toBeInTheDocument();

    expect(await screen.findByText("Combo Solo")).toBeInTheDocument();
    expect(screen.getByText("1 Bắp vừa + 1 Nước vừa")).toBeInTheDocument();
    expect(screen.getByText(/65\.000/)).toBeInTheDocument();
    expect(screen.getByText("Combo Mùa Hè")).toBeInTheDocument();
    expect(screen.getByText(/hiển thị/i)).toHaveTextContent("1–2");

    // Per Figma & doc/screen-specification.md SCR-ADM-11: Sửa only (no Lưu trữ, Khôi phục, archive dialog, or Delete)
    expect(screen.queryByRole("button", { name: /lưu trữ/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /khôi phục/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^xóa( combo)?$/i })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();

    const editLinks = screen.getAllByRole("link", { name: /^sửa$/i });
    expect(editLinks).toHaveLength(2);
    expect(editLinks[0]).toHaveAttribute("href", `/admin/combos/${COMBO_ACTIVE}/edit`);
    expect(editLinks[1]).toHaveAttribute("href", `/admin/combos/${COMBO_ARCHIVED}/edit`);

    const actionHeader = screen.getByRole("columnheader", { name: "Thao tác" });
    expect(actionHeader).not.toHaveClass("sticky");

    // Search by keyword
    await user.type(screen.getByLabelText(/tìm kiếm combo/i), "Solo");
    await user.click(screen.getByRole("button", { name: /^tìm$/i }));
    await waitFor(() => {
      expect(
        requestAuthorized.mock.calls.some(([p]) => p.includes("q=Solo")),
      ).toBe(true);
    });
    expect(screen.getByText("Combo Solo")).toBeInTheDocument();
    expect(screen.queryByText("Combo Mùa Hè")).toBeNull();

    // Reset filters, then filter by archived status
    await user.click(screen.getByRole("button", { name: /xóa bộ lọc/i }));
    await user.selectOptions(screen.getByLabelText(/trạng thái/i), "archived");
    await waitFor(() => {
      expect(
        requestAuthorized.mock.calls.some(([p]) => p.includes("status=archived")),
      ).toBe(true);
    });
    expect(await screen.findByText("Combo Mùa Hè")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /lưu trữ|khôi phục/i })).toBeNull();
    expect(
      screen.getByRole("link", { name: /^sửa$/i }),
    ).toHaveAttribute("href", `/admin/combos/${COMBO_ARCHIVED}/edit`);

    // Zero PATCH requests sent from SCR-ADM-11
    expect(
      requestAuthorized.mock.calls.some(([, opts]) => opts?.method === "PATCH"),
    ).toBe(false);
  });

  it("preserves status, search, and page query params when entering edit and returning (SCR-ADM-11)", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn(async (path) => {
      if (path === `/admin/concession-combos/${COMBO_ARCHIVED}`) {
        return {
          id: COMBO_ARCHIVED,
          name: "Popcorn Vintage",
          description: null,
          unitPriceVnd: 49000,
          status: "archived",
        };
      }
      if (path.startsWith("/admin/concession-combos")) {
        return {
          items: [
            {
              id: COMBO_ARCHIVED,
              name: "Popcorn Vintage",
              description: null,
              unitPriceVnd: 49000,
              status: "archived",
            },
          ],
          page: 2,
          pageSize: 20,
          totalItems: 25,
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    const { router } = renderComboRoute({
      initialEntries: ["/admin/combos?status=archived&q=Popcorn&page=2"],
      requestAuthorized,
    });

    expect(await screen.findByText("Popcorn Vintage")).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: /^sửa$/i }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(
        `/admin/combos/${COMBO_ARCHIVED}/edit`,
      );
    });
    expect(await screen.findByLabelText(/tên combo/i)).toHaveValue(
      "Popcorn Vintage",
    );

    await user.click(screen.getByRole("link", { name: /quay lại danh sách/i }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/admin/combos");
      expect(router.state.location.search).toBe(
        "?status=archived&q=Popcorn&page=2",
      );
    });
  });

  it("sends the refreshed Bearer token on first mount after hard reload bootstrap without kicking Admin back to /sign-in", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const router = createMemoryRouter(createAppRoutes(), {
      initialEntries: ["/admin/combos"],
    });
    const requestAuthorized = vi.fn(async (path, _options, accessToken) => {
      if (accessToken !== "refreshed-admin-jwt") {
        throw new ApiError({
          status: 401,
          code: ERROR_CODES.AUTH_UNAUTHORIZED,
          message: "Missing bearer token",
        });
      }
      if (path.startsWith("/admin/concession-combos")) {
        return {
          items: [
            {
              id: COMBO_ACTIVE,
              name: "Combo Reload Safe",
              description: null,
              unitPriceVnd: 65000,
              status: "active",
            },
          ],
          page: 1,
          pageSize: 20,
          totalItems: 1,
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });
    const mockApi = {
      login: vi.fn(),
      register: vi.fn(),
      resendVerification: vi.fn(),
      verifyEmail: vi.fn(),
      refresh: vi.fn(async () => {
        // Real browser loads cached route chunk before network /auth/refresh finishes,
        // so AdminCombosPage mounts on the exact same commit as status -> authenticated.
        await new Promise((resolve) => setTimeout(resolve, 40));
        return {
          accessToken: "refreshed-admin-jwt",
          expiresInSeconds: 900,
          user: ADMIN_STATE.user,
        };
      }),
      logout: vi.fn().mockResolvedValue(undefined),
      requestAuthorized,
    };

    render(
      <QueryClientProvider client={queryClient}>
        <AuthSessionProvider authApi={mockApi} skipBootstrap={false}>
          <RouterProvider router={router} />
        </AuthSessionProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Combo Reload Safe")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/admin/combos");
    expect(requestAuthorized).toHaveBeenCalledWith(
      expect.stringContaining("/admin/concession-combos"),
      {},
      "refreshed-admin-jwt",
    );
  });

  it("renders SCR-ADM-11 as readable cards below 768px with ONLY Sửa link (no Lưu trữ, Khôi phục, or Delete controls)", async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches: query === "(max-width: 767px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const requestAuthorized = vi.fn(async (path) => {
      if (path.startsWith("/admin/concession-combos")) {
        return {
          items: [
            {
              id: COMBO_ACTIVE,
              name: "Combo Solo",
              description: "1 Bắp vừa + 1 Nước vừa",
              unitPriceVnd: 65000,
              status: "active",
            },
            {
              id: COMBO_ARCHIVED,
              name: "Combo Cũ",
              description: null,
              unitPriceVnd: 49000,
              status: "archived",
            },
          ],
          page: 1,
          pageSize: 20,
          totalItems: 2,
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    try {
      renderComboRoute({
        initialEntries: ["/admin/combos"],
        requestAuthorized,
      });

      const list = await screen.findByRole("list", {
        name: /danh sách combo bắp nước/i,
      });
      expect(screen.queryByRole("table")).toBeNull();
      expect(within(list).getByText("Combo Solo")).toBeInTheDocument();
      expect(within(list).getByText(/65\.000/)).toBeInTheDocument();
      expect(
        within(list).getAllByRole("link", { name: /^sửa$/i }),
      ).toHaveLength(2);
      expect(
        within(list).queryByRole("button", { name: /lưu trữ/i }),
      ).toBeNull();
      expect(
        within(list).queryByRole("button", { name: /khôi phục/i }),
      ).toBeNull();
      expect(
        within(list).queryByRole("button", { name: /^xóa( combo)?$/i }),
      ).toBeNull();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("distinguishes API failure with retry from empty list state", async () => {
    const user = userEvent.setup();
    let failFirst = true;
    const requestAuthorized = vi.fn(async () => {
      if (failFirst) {
        failFirst = false;
        throw new ApiError({
          status: 500,
          code: ERROR_CODES.INTERNAL_ERROR,
          message: "Down",
        });
      }
      return { items: [], page: 1, pageSize: 20, totalItems: 0 };
    });

    renderComboRoute({
      initialEntries: ["/admin/combos"],
      requestAuthorized,
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /tải dữ liệu thất bại/i,
    );
    await user.click(screen.getByRole("button", { name: /thử lại/i }));
    expect(await screen.findByText(/chưa có combo nào/i)).toBeInTheDocument();
  });

  it("announces filtered empty results", async () => {
    renderComboRoute({
      initialEntries: ["/admin/combos?q=zzzz"],
      requestAuthorized: vi.fn().mockResolvedValue({
        items: [],
        page: 1,
        pageSize: 20,
        totalItems: 0,
      }),
    });
    await screen.findByRole("heading", { name: /không tìm thấy combo/i });
    expect(screen.getByRole("status")).toHaveTextContent(
      /không tìm thấy combo/i,
    );
  });
});

describe("SCR-ADM-12 (/admin/combos/new & /:id/edit) — Create/Edit combo", () => {
  it("validates name/VND price, omits archive/restore and edit-only copy on create, creates active combo sending null for blank description, and redirects to /edit so second save sends PATCH (no duplicate POST)", async () => {
    const user = userEvent.setup();
    let postCount = 0;
    let patchCount = 0;
    let storedCombo = null;

    const requestAuthorized = vi.fn(async (path, options) => {
      if (path === "/admin/concession-combos" && options?.method === "POST") {
        postCount += 1;
        storedCombo = {
          id: COMBO_ACTIVE,
          ...options.body,
          status: "active",
        };
        return storedCombo;
      }
      if (path === `/admin/concession-combos/${COMBO_ACTIVE}` && !options?.method) {
        return storedCombo;
      }
      if (
        path === `/admin/concession-combos/${COMBO_ACTIVE}` &&
        options?.method === "PATCH"
      ) {
        patchCount += 1;
        storedCombo = { ...storedCombo, ...options.body };
        return storedCombo;
      }
      return { items: [], page: 1, pageSize: 20, totalItems: 0 };
    });

    const { router } = renderComboRoute({
      initialEntries: ["/admin/combos/new"],
      requestAuthorized,
    });

    expect(
      await screen.findByRole("heading", { name: /thông tin combo bắp nước/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/không làm thay đổi giá đã lưu trên các đơn đặt vé/i),
    ).toBeInTheDocument();

    // Create mode: no archive/restore controls, no stock-scope copy, no edit-only clear-description hint
    expect(screen.queryByRole("button", { name: /lưu trữ combo/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /khôi phục combo/i })).toBeNull();
    expect(
      screen.queryByText(/không quản lý tồn kho trong phạm vi hệ thống/i),
    ).toBeNull();
    expect(screen.queryByText(/để trống để xóa mô tả/i)).toBeNull();

    for (const label of [/tên combo/i, /đơn giá/i]) {
      expect(screen.getByLabelText(label)).toHaveAttribute(
        "aria-required",
        "true",
      );
    }
    // Empty name -> validation error
    await user.click(screen.getByRole("button", { name: /lưu combo/i }));
    expect(await screen.findByText(/vui lòng nhập tên combo/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/tên combo/i), "Bắp Rang Bơ");
    const priceInput = screen.getByLabelText(/đơn giá/i);
    await user.clear(priceInput);
    await user.type(priceInput, "55000");

    await user.click(screen.getByRole("button", { name: /lưu combo/i }));

    await waitFor(() => {
      expect(postCount).toBe(1);
      expect(router.state.location.pathname).toBe(
        `/admin/combos/${COMBO_ACTIVE}/edit`,
      );
      expect(requestAuthorized).toHaveBeenCalledWith(
        "/admin/concession-combos",
        expect.objectContaining({
          method: "POST",
          body: {
            name: "Bắp Rang Bơ",
            description: null,
            unitPriceVnd: 55000,
          },
        }),
        "admin-jwt",
      );
    });

    expect(await screen.findByText(/đã tạo combo mới/i)).toBeInTheDocument();
    // Edit mode shows edit-only clear-description hint and still omits stock-scope copy
    expect(screen.getByText(/để trống để xóa mô tả/i)).toBeInTheDocument();
    expect(
      screen.queryByText(/không quản lý tồn kho trong phạm vi hệ thống/i),
    ).toBeNull();

    // Edit price and save again -> MUST send PATCH, NEVER a second POST
    const priceAfterCreate = screen.getByLabelText(/đơn giá/i);
    await user.clear(priceAfterCreate);
    await user.type(priceAfterCreate, "60000");
    await user.click(screen.getByRole("button", { name: /lưu combo/i }));

    await waitFor(() => {
      expect(patchCount).toBe(1);
    });
    expect(postCount).toBe(1);
    expect(await screen.findByText(/đã cập nhật combo/i)).toBeInTheDocument();
  });

  it("restores save focus after a pending PATCH unless focus moved elsewhere", async () => {
    const user = userEvent.setup();
    const combo = {
      id: COMBO_ACTIVE,
      name: "Combo Solo",
      description: null,
      unitPriceVnd: 65000,
      status: "active",
    };
    const finish = vi.fn();
    renderComboRoute({
      initialEntries: [`/admin/combos/${COMBO_ACTIVE}/edit`],
      requestAuthorized: vi.fn(async (_path, options) => {
        if (options?.method === "PATCH") {
          return new Promise((resolve) => {
            finish.mockImplementationOnce(() =>
              resolve(Object.assign(combo, options.body)),
            );
          });
        }
        return combo;
      }),
    });
    const name = await screen.findByLabelText(/tên combo/i);
    const save = screen.getByRole("button", { name: /lưu combo/i });
    for (const moveFocus of [false, true]) {
      await user.type(name, "A");
      await user.click(save);
      await waitFor(() => expect(save).toBeDisabled());
      // jsdom does not blur a disabled button like Chrome does.
      save.blur();
      if (moveFocus) name.focus();
      finish();
      await waitFor(() => expect(save).toBeEnabled());
      expect(moveFocus ? name : save).toHaveFocus();
    }
  });

  it("edits saved combo, cancels archive dialog without mutation, archives and restores via SCR-ADM-12 reflecting updated status on SCR-ADM-11, guards unsaved navigation, and renders 404 safely", async () => {
    const user = userEvent.setup();
    let patchCount = 0;
    let comboState = {
      id: COMBO_ACTIVE,
      name: "Combo Solo",
      description: "1 Bắp + 1 Nước",
      unitPriceVnd: 65000,
      status: "active",
    };

    const requestAuthorized = vi.fn(async (path, options) => {
      if (path === `/admin/concession-combos/${COMBO_ACTIVE}` && !options?.method) {
        return comboState;
      }
      if (
        path === `/admin/concession-combos/${COMBO_ACTIVE}` &&
        options?.method === "PATCH"
      ) {
        patchCount += 1;
        comboState = { ...comboState, ...options.body };
        return comboState;
      }
      if (path.startsWith("/admin/concession-combos?")) {
        return {
          items: [comboState],
          page: 1,
          pageSize: 20,
          totalItems: 1,
        };
      }
      throw new ApiError({
        status: 404,
        code: ERROR_CODES.RESOURCE_NOT_FOUND,
        message: "Not found",
      });
    });

    const { router, unmount } = renderComboRoute({
      initialEntries: [`/admin/combos/${COMBO_ACTIVE}/edit`],
      requestAuthorized,
    });

    const nameInput = await screen.findByLabelText(/tên combo/i);
    await waitFor(() => {
      expect(nameInput).toHaveValue("Combo Solo");
    });

    // Cancelling archive confirmation dialog MUST NOT send PATCH
    await user.click(screen.getByRole("button", { name: /lưu trữ combo/i }));
    const cancelledDialog = await screen.findByRole("dialog");
    expect(cancelledDialog).toHaveTextContent(/đơn đã khóa|xác nhận/i);
    await user.click(
      within(cancelledDialog).getByRole("button", { name: /^hủy$/i }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(patchCount).toBe(0);

    // Confirming archive from editor sends PATCH and switches control to Khôi phục combo
    await user.click(screen.getByRole("button", { name: /lưu trữ combo/i }));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: /xác nhận lưu trữ/i }),
    );

    await waitFor(() => {
      expect(patchCount).toBe(1);
      expect(
        screen.getByRole("button", { name: /khôi phục combo/i }),
      ).toBeInTheDocument();
    });

    // Returning to SCR-ADM-11 reflects archived status from server
    await user.click(screen.getByRole("link", { name: /quay lại danh sách/i }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/admin/combos");
    });
    expect(await screen.findByText("Combo Solo")).toBeInTheDocument();
    expect(
      within(screen.getByRole("table")).getByText("Đã lưu trữ"),
    ).toBeInTheDocument();

    // Open edit again and restore from editor
    await user.click(screen.getByRole("link", { name: /^sửa$/i }));
    const restoreBtn = await screen.findByRole("button", {
      name: /khôi phục combo/i,
    });
    await user.click(restoreBtn);
    await waitFor(() => {
      expect(patchCount).toBe(2);
      expect(
        screen.getByRole("button", { name: /lưu trữ combo/i }),
      ).toBeInTheDocument();
    });

    // Dirty navigation via "Quay lại danh sách" triggers ConfirmDialog (COMMON-09)
    const editNameInput = screen.getByLabelText(/tên combo/i);
    await user.type(editNameInput, " v2");
    await user.click(screen.getByRole("link", { name: /quay lại danh sách/i }));
    const dirtyDialog = await screen.findByRole("dialog");
    expect(dirtyDialog).toHaveTextContent(/thay đổi chưa lưu/i);
    await user.click(
      within(dirtyDialog).getByRole("button", { name: /tiếp tục chỉnh sửa/i }),
    );
    expect(router.state.location.pathname).toBe(
      `/admin/combos/${COMBO_ACTIVE}/edit`,
    );

    unmount();

    // 404 recovery on missing combo ID
    renderComboRoute({
      initialEntries: [`/admin/combos/${COMBO_ARCHIVED}/edit`],
      requestAuthorized,
    });
    expect(await screen.findByText(/không tìm thấy combo/i)).toBeInTheDocument();
  });

  it("blocks repeat archive PATCH on SCR-ADM-12 after lost response and failed verification GET until ADM-23 confirms status (COMMON-08 / COMMON-13)", async () => {
    const user = userEvent.setup();
    let reads = 0;
    let writes = 0;
    let serverOnline = false;

    const requestAuthorized = vi.fn(async (path, options) => {
      if (
        path === `/admin/concession-combos/${COMBO_ACTIVE}` &&
        options?.method === "PATCH"
      ) {
        writes += 1;
        throw new ApiError({
          status: 0,
          code: "NETWORK_ERROR",
          message: "Lost archive PATCH response",
        });
      }
      if (
        path === `/admin/concession-combos/${COMBO_ACTIVE}` &&
        !options?.method
      ) {
        reads += 1;
        if (reads === 1) {
          return {
            id: COMBO_ACTIVE,
            name: "Combo Solo",
            description: "1 Bắp + 1 Nước",
            unitPriceVnd: 65000,
            status: "active",
          };
        }
        if (!serverOnline) {
          throw new ApiError({
            status: 0,
            code: "NETWORK_ERROR",
            message: "Offline during ADM-23 verification",
          });
        }
        return {
          id: COMBO_ACTIVE,
          name: "Combo Solo",
          description: "1 Bắp + 1 Nước",
          unitPriceVnd: 65000,
          status: "archived",
        };
      }
      return {
        items: [
          {
            id: COMBO_ACTIVE,
            name: "Combo Solo",
            description: "1 Bắp + 1 Nước",
            unitPriceVnd: 65000,
            status: serverOnline ? "archived" : "active",
          },
        ],
        page: 1,
        pageSize: 20,
        totalItems: 1,
      };
    });

    renderComboRoute({
      initialEntries: [`/admin/combos/${COMBO_ACTIVE}/edit`],
      requestAuthorized,
    });

    const archiveBtn = await screen.findByRole("button", {
      name: /lưu trữ combo/i,
    });
    const saveBtn = screen.getByRole("button", { name: /lưu combo/i });
    await user.click(archiveBtn);
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: /xác nhận lưu trữ/i }),
    );

    expect(
      await screen.findByText(/chưa xác định được kết quả lưu/i),
    ).toBeInTheDocument();
    expect(writes).toBe(1);
    expect(archiveBtn).toBeDisabled();
    expect(saveBtn).toBeDisabled();

    // Clicking disabled archive button MUST NOT reopen dialog or send duplicate PATCH
    await user.click(archiveBtn);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(writes).toBe(1);

    // Verification while offline MUST fail closed and never claim success from stale cache
    const verifyBtn = screen.getByRole("button", {
      name: /kiểm tra trạng thái trên máy chủ/i,
    });
    await user.click(verifyBtn);
    await waitFor(() => {
      expect(screen.queryByText(/đang đối soát/i)).toBeNull();
    });
    expect(screen.queryByText(/đã tải lại dữ liệu mới nhất/i)).toBeNull();
    expect(archiveBtn).toBeDisabled();
    expect(saveBtn).toBeDisabled();
    expect(writes).toBe(1);

    // Once ADM-23 confirms archived status, editor unlocks and switches to Khôi phục combo
    serverOnline = true;
    await user.click(verifyBtn);
    expect(
      await screen.findByText(/đã tải lại dữ liệu mới nhất/i),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: /khôi phục combo/i }),
    ).toBeEnabled();
    expect(saveBtn).toBeEnabled();
    expect(writes).toBe(1);
  });

  it("blocks repeat restore PATCH on SCR-ADM-12 after lost response and failed verification GET until ADM-23 confirms active status (COMMON-08 / COMMON-13)", async () => {
    const user = userEvent.setup();
    let reads = 0;
    let writes = 0;
    let serverOnline = false;

    const requestAuthorized = vi.fn(async (path, options) => {
      if (
        path === `/admin/concession-combos/${COMBO_ARCHIVED}` &&
        options?.method === "PATCH"
      ) {
        writes += 1;
        throw new ApiError({
          status: 0,
          code: "NETWORK_ERROR",
          message: "Lost restore PATCH response",
        });
      }
      if (
        path === `/admin/concession-combos/${COMBO_ARCHIVED}` &&
        !options?.method
      ) {
        reads += 1;
        if (reads === 1) {
          return {
            id: COMBO_ARCHIVED,
            name: "Combo Mùa Hè",
            description: null,
            unitPriceVnd: 49000,
            status: "archived",
          };
        }
        if (!serverOnline) {
          throw new ApiError({
            status: 0,
            code: "NETWORK_ERROR",
            message: "Offline during ADM-23 verification",
          });
        }
        return {
          id: COMBO_ARCHIVED,
          name: "Combo Mùa Hè",
          description: null,
          unitPriceVnd: 49000,
          status: "active",
        };
      }
      return { items: [], page: 1, pageSize: 20, totalItems: 0 };
    });

    renderComboRoute({
      initialEntries: [`/admin/combos/${COMBO_ARCHIVED}/edit`],
      requestAuthorized,
    });

    const restoreBtn = await screen.findByRole("button", {
      name: /khôi phục combo/i,
    });
    const saveBtn = screen.getByRole("button", { name: /lưu combo/i });
    await user.click(restoreBtn);

    expect(
      await screen.findByText(/chưa xác định được kết quả lưu/i),
    ).toBeInTheDocument();
    expect(writes).toBe(1);
    expect(restoreBtn).toBeDisabled();
    expect(saveBtn).toBeDisabled();

    // Clicking disabled restore button MUST NOT send duplicate PATCH
    await user.click(restoreBtn);
    expect(writes).toBe(1);

    // Offline verification stays fail-closed
    const verifyBtn = screen.getByRole("button", {
      name: /kiểm tra trạng thái trên máy chủ/i,
    });
    await user.click(verifyBtn);
    await waitFor(() => {
      expect(screen.queryByText(/đang đối soát/i)).toBeNull();
    });
    expect(screen.queryByText(/đã tải lại dữ liệu mới nhất/i)).toBeNull();
    expect(restoreBtn).toBeDisabled();
    expect(writes).toBe(1);

    // Server confirms active -> unlocks and shows Lưu trữ combo
    serverOnline = true;
    await user.click(verifyBtn);
    expect(
      await screen.findByText(/đã tải lại dữ liệu mới nhất/i),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: /lưu trữ combo/i }),
    ).toBeEnabled();
    expect(saveBtn).toBeEnabled();
    expect(writes).toBe(1);
  });

  it("displays fresh server combo price on reload even when stale history state contains older createdCombo (COMMON-08)", async () => {
    const requestAuthorized = vi.fn(async (path) => {
      if (path === `/admin/concession-combos/${COMBO_ACTIVE}`) {
        return {
          id: COMBO_ACTIVE,
          name: "Bắp Rang Bơ",
          description: null,
          unitPriceVnd: 75000,
          status: "active",
        };
      }
      return { items: [], page: 1, pageSize: 20, totalItems: 0 };
    });

    renderComboRoute({
      initialEntries: [
        {
          pathname: `/admin/combos/${COMBO_ACTIVE}/edit`,
          state: {
            justCreated: true,
            createdCombo: {
              id: COMBO_ACTIVE,
              name: "Bắp Rang Bơ",
              description: null,
              unitPriceVnd: 55000,
              status: "active",
            },
          },
        },
      ],
      requestAuthorized,
    });

    const priceInput = await screen.findByLabelText(/đơn giá/i);
    await waitFor(() => {
      expect(priceInput).toHaveValue(75000);
    });
  });

  it("blocks duplicate POST on uncertain network error until verified against the server (COMMON-13)", async () => {
    const user = userEvent.setup();
    let postCount = 0;

    const requestAuthorized = vi.fn(async (path, options) => {
      if (path === "/admin/concession-combos" && options?.method === "POST") {
        postCount += 1;
        if (postCount === 1) {
          throw new ApiError({
            status: 0,
            code: "NETWORK_ERROR",
            message: "Connection dropped before response",
          });
        }
        return {
          id: COMBO_ACTIVE,
          ...options.body,
          status: "active",
        };
      }
      if (path.startsWith("/admin/concession-combos?")) {
        return { items: [], page: 1, pageSize: 20, totalItems: 0 };
      }
      if (path === `/admin/concession-combos/${COMBO_ACTIVE}`) {
        return {
          id: COMBO_ACTIVE,
          name: "Combo Mạng Lỗi",
          description: null,
          unitPriceVnd: 55000,
          status: "active",
        };
      }
      return { items: [], page: 1, pageSize: 20, totalItems: 0 };
    });

    renderComboRoute({
      initialEntries: ["/admin/combos/new"],
      requestAuthorized,
    });

    await user.type(await screen.findByLabelText(/tên combo/i), "Combo Mạng Lỗi");
    const priceInput = screen.getByLabelText(/đơn giá/i);
    await user.clear(priceInput);
    await user.type(priceInput, "55000");

    const submitBtn = screen.getByRole("button", { name: /lưu combo/i });
    await user.click(submitBtn);

    expect(
      await screen.findByText(/chưa xác định được kết quả lưu/i),
    ).toBeInTheDocument();
    expect(postCount).toBe(1);
    expect(submitBtn).toBeDisabled();

    // Attempting to submit again while uncertain MUST NOT send a second POST
    await user.click(submitBtn);
    expect(postCount).toBe(1);

    // An empty read can race a delayed commit.
    await user.click(
      screen.getByRole("button", { name: /kiểm tra trạng thái trên máy chủ/i }),
    );
    expect(await screen.findByText(/chưa tìm thấy/i)).toBeInTheDocument();
    expect(submitBtn).toBeDisabled();
    await user.click(submitBtn);
    expect(postCount).toBe(1);
  });

  it("scans subsequent pages during create reconciliation when matching combo is past page 1 and keeps Lưu combo locked (COMMON-13)", async () => {
    const user = userEvent.setup();
    /** @type {string[]} */
    const listUrls = [];

    const requestAuthorized = vi.fn(async (path, options) => {
      if (path === "/admin/concession-combos" && options?.method === "POST") {
        throw new ApiError({
          status: 0,
          code: "NETWORK_ERROR",
          message: "Lost response",
        });
      }
      if (path.startsWith("/admin/concession-combos?")) {
        listUrls.push(path);
        const searchParams = new URL(`http://local${path}`).searchParams;
        const page = Number(searchParams.get("page") ?? "1");
        const allItems = Array.from({ length: 21 }, (_, idx) => ({
          id: idx === 20 ? COMBO_ACTIVE : `cccc0000-0000-4000-8000-${String(idx).padStart(12, "0")}`,
          name: idx === 20 ? "Combo" : `A ${idx} Combo`,
          description: null,
          unitPriceVnd: 55000,
          status: "active",
        }));
        return {
          items: allItems.slice((page - 1) * 20, page * 20),
          page,
          pageSize: 20,
          totalItems: 21,
        };
      }
      return { items: [], page: 1, pageSize: 20, totalItems: 0 };
    });

    renderComboRoute({
      initialEntries: ["/admin/combos/new"],
      requestAuthorized,
    });

    await user.type(await screen.findByLabelText(/tên combo/i), "Combo");
    const priceInput = screen.getByLabelText(/đơn giá/i);
    await user.clear(priceInput);
    await user.type(priceInput, "55000");

    const submitBtn = screen.getByRole("button", { name: /lưu combo/i });
    await user.click(submitBtn);
    await user.click(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái trên máy chủ/i,
      }),
    );

    expect(
      await screen.findByRole("link", { name: /mở bản ghi đã tồn tại/i }),
    ).toHaveAttribute("href", `/admin/combos/${COMBO_ACTIVE}/edit`);
    expect(submitBtn).toBeDisabled();
    expect(listUrls.length).toBeGreaterThanOrEqual(2);
  });

  it("clamps reconciliation query q to <= 100 chars for valid 110-char combo names and matches full attributes (api-design.md §2)", async () => {
    const user = userEvent.setup();
    const longName = "A".repeat(110);
    /** @type {string[]} */
    const listUrls = [];

    const requestAuthorized = vi.fn(async (path, options) => {
      if (path === "/admin/concession-combos" && options?.method === "POST") {
        throw new ApiError({
          status: 0,
          code: "NETWORK_ERROR",
          message: "Lost response",
        });
      }
      if (path.startsWith("/admin/concession-combos?")) {
        listUrls.push(path);
        const searchParams = new URL(`http://local${path}`).searchParams;
        const page = Number(searchParams.get("page") ?? "1");
        const allItems = Array.from({ length: 21 }, (_, idx) => ({
          id: idx === 20 ? COMBO_ACTIVE : `cccc0000-0000-4000-8000-${String(idx).padStart(12, "0")}`,
          name: idx === 20 ? longName : `${"A".repeat(100)} khác ${idx}`,
          description: null,
          unitPriceVnd: 55000,
          status: "active",
        }));
        return {
          items: allItems.slice((page - 1) * 20, page * 20),
          page,
          pageSize: 20,
          totalItems: 21,
        };
      }
      return { items: [], page: 1, pageSize: 20, totalItems: 0 };
    });

    renderComboRoute({
      initialEntries: ["/admin/combos/new"],
      requestAuthorized,
    });

    await user.type(await screen.findByLabelText(/tên combo/i), longName);
    const priceInput = screen.getByLabelText(/đơn giá/i);
    await user.clear(priceInput);
    await user.type(priceInput, "55000");

    const submitBtn = screen.getByRole("button", { name: /lưu combo/i });
    await user.click(submitBtn);
    await user.click(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái trên máy chủ/i,
      }),
    );

    expect(
      await screen.findByRole("link", { name: /mở bản ghi đã tồn tại/i }),
    ).toHaveAttribute("href", `/admin/combos/${COMBO_ACTIVE}/edit`);
    expect(submitBtn).toBeDisabled();
    expect(listUrls.length).toBeGreaterThanOrEqual(2);
    for (const reqUrl of listUrls) {
      const qVal = new URL(`http://local${reqUrl}`).searchParams.get("q") ?? "";
      expect(qVal.length).toBeGreaterThan(0);
      expect(qVal.length).toBeLessThanOrEqual(100);
    }
  }, 15_000);

  it("never claims success from stale cached detail data when edit-mode reconciliation GET also fails (COMMON-08 / COMMON-13)", async () => {
    const user = userEvent.setup();
    let reads = 0;

    const requestAuthorized = vi.fn(async (path, options) => {
      if (options?.method === "PATCH") {
        throw new ApiError({
          status: 0,
          code: "NETWORK_ERROR",
          message: "Lost PATCH response",
        });
      }
      if (path === `/admin/concession-combos/${COMBO_ACTIVE}`) {
        reads += 1;
        // Initial GET and preflight succeed. Reconciliation fails after PATCH.
        if (reads > 2) {
          throw new ApiError({
            status: 0,
            code: "NETWORK_ERROR",
            message: "Offline during refetch",
          });
        }
        return {
          id: COMBO_ACTIVE,
          name: "Combo Solo",
          description: null,
          unitPriceVnd: 55000,
          status: "active",
        };
      }
      return { items: [], page: 1, pageSize: 20, totalItems: 0 };
    });

    renderComboRoute({
      initialEntries: [`/admin/combos/${COMBO_ACTIVE}/edit`],
      requestAuthorized,
    });

    const priceInput = await screen.findByLabelText(/đơn giá/i);
    await waitFor(() => {
      expect(priceInput).toHaveValue(55000);
    });
    await user.clear(priceInput);
    await user.type(priceInput, "75000");

    const submitBtn = screen.getByRole("button", { name: /lưu combo/i });
    await user.click(submitBtn);
    await user.click(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái trên máy chủ/i,
      }),
    );

    await waitFor(() => {
      expect(screen.queryByText(/đang đối soát/i)).toBeNull();
    });
    expect(screen.queryByText(/đã tải lại dữ liệu mới nhất/i)).toBeNull();
    expect(
      screen.getByText(/vẫn chưa thể kết nối tới máy chủ để đối soát/i),
    ).toBeInTheDocument();
    expect(submitBtn).toBeDisabled();
  });

  it("keeps Lưu combo locked when create reconciliation hits scan cap on very large result sets (COMMON-13 fail-closed)", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn(async (path, options) => {
      if (path === "/admin/concession-combos" && options?.method === "POST") {
        throw new ApiError({
          status: 0,
          code: "NETWORK_ERROR",
          message: "Lost response",
        });
      }
      if (path.startsWith("/admin/concession-combos?")) {
        const page = Number(
          new URL(`http://local${path}`).searchParams.get("page") ?? "1",
        );
        return {
          items: Array.from({ length: 100 }, (_, idx) => ({
            id: `cccc0000-0000-4000-8000-${String(page * 100 + idx).padStart(12, "0")}`,
            name: `Other Combo ${page}-${idx}`,
            description: null,
            unitPriceVnd: 55000,
            status: "active",
          })),
          page,
          pageSize: 100,
          totalItems: 2500,
        };
      }
      return { items: [], page: 1, pageSize: 20, totalItems: 0 };
    });

    renderComboRoute({
      initialEntries: ["/admin/combos/new"],
      requestAuthorized,
    });

    await user.type(await screen.findByLabelText(/tên combo/i), "Combo");
    const submitBtn = screen.getByRole("button", { name: /lưu combo/i });
    await user.click(submitBtn);
    await user.click(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái trên máy chủ/i,
      }),
    );

    expect(
      await screen.findByText(/chưa thể xác minh đầy đủ/i),
    ).toBeInTheDocument();
    expect(submitBtn).toBeDisabled();
  });
});

it.each([
  ["active", "archived", true],
  ["archived", "active", true],
  ["active", "archived", false],
  ["archived", "active", false],
])(
  "keeps dirty fields and refreshes clean fields on %s to %s (lost response %s)",
  async (before, after, lost) => {
    const user = userEvent.setup();
    const original = {
      id: COMBO_ACTIVE,
      name: "Combo One",
      unitPriceVnd: 90000,
      description: "Original",
      status: before,
    };
    const fresh = {
      ...original,
      description: "Updated elsewhere",
      status: after,
    };
    const writes = [];
    let checks = 0;
    renderComboRoute({
      initialEntries: [`/admin/combos/${COMBO_ACTIVE}/edit`],
      requestAuthorized: async (path, options) => {
        if (options?.method === "PATCH") {
          writes.push(options.body);
          if (!lost) return fresh;
          throw new ApiError({
            status: 500,
            code: "INTERNAL_ERROR",
            message: "response lost",
          });
        }
        if (!writes.length) return original;
        if (++checks === 1) return { id: COMBO_ACTIVE };
        return fresh;
      },
    });
    const name = await screen.findByLabelText(/tên combo/i);
    const amount = screen.getByLabelText(/đơn giá/i);
    const description = screen.getByLabelText(/mô tả thành phần/i);
    await user.type(name, " draft");
    await user.clear(amount);
    await user.type(amount, "95000");
    await user.click(
      screen.getByRole("button", {
        name: before === "active" ? /lưu trữ combo/i : /khôi phục combo/i,
      }),
    );
    if (before === "active")
      await user.click(
        within(await screen.findByRole("dialog")).getByRole("button", {
          name: /xác nhận lưu trữ/i,
        }),
      );
    if (lost) {
      await user.click(await screen.findByRole("button", { name: /kiểm tra danh sách trước khi gửi lại/i }));
      const discard = await screen.findByRole("dialog");
      await user.click(within(discard).getByRole("button", { name: /tiếp tục chỉnh sửa/i }));
      expect(name).toHaveValue("Combo One draft");
      expect(amount).toHaveValue(95000);
      const verify = await screen.findByRole("button", {
        name: /kiểm tra trạng thái trên máy chủ/i,
      });
      await user.click(verify);
      await screen.findByText(/vẫn chưa thể kết nối/i);
      expect(name).toHaveValue("Combo One draft");
      await user.click(verify);
      await screen.findByText(/đã tải lại dữ liệu mới nhất/i);
    }
    await screen.findByRole("button", {
      name: after === "active" ? /lưu trữ combo/i : /khôi phục combo/i,
    });
    expect(writes).toEqual([{ status: after }]);
    expect(name).toHaveValue("Combo One draft");
    expect(amount).toHaveValue(95000);
    expect(description).toHaveValue("Updated elsewhere");
    await user.click(screen.getByRole("button", { name: /^hủy$/i }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/thay đổi chưa lưu/i);
    await user.click(
      within(dialog).getByRole("button", { name: /tiếp tục chỉnh sửa/i }),
    );
    expect(name).toHaveValue("Combo One draft");
  },
);

describe("Pricing consistency (#57)", () => {
  const current = {
    id: COMBO_ACTIVE,
    name: "Combo Solo",
    description: null,
    unitPriceVnd: 65000,
    status: "active",
  };
  const path = "/admin/combos/" + COMBO_ACTIVE + "/edit";
  /** @param {object & {value: object, write?: Function}} server @param {import("react-router").InitialEntry[]} [entries] */
  function mount(server, entries = [path]) {
    return renderComboRoute({
      initialEntries: entries,
      requestAuthorized: vi.fn(async (url, options) => {
        if (
          url.startsWith("/admin/cinema-clusters") ||
          url.startsWith("/operations/")
        )
          return { items: [], totalItems: 0 };
        if (options?.method === "PATCH") return server.write(options.body);
        return server.value;
      }),
    });
  }
  it("R1 submits only the changed name when a peer changes the price", async () => {
    const user = userEvent.setup();
    const server = {
      value: current,
      write: vi.fn((body) => ({ ...server.value, ...body })),
    };
    mount(server);
    const input = await screen.findByLabelText(/tên combo/i);
    await user.type(input, "A");
    server.value = { ...current, unitPriceVnd: 123000 };
    await user.click(screen.getByRole("button", { name: /lưu combo/i }));
    await waitFor(() => expect(server.write).toHaveBeenCalled());
    expect(server.write).toHaveBeenCalledWith({ name: current.name + "A" });
  });
  it("R1 blocks a conflicting rename", async () => {
    const server = { value: current, write: vi.fn(() => server.value) };
    mount(server);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/tên combo/i), "A");
    server.value = { ...current, name: "Peer" };
    await user.click(screen.getByRole("button", { name: /lưu combo/i }));
    expect(await screen.findByText(/dữ liệu đã thay đổi/i)).toBeVisible();
    expect(server.write).not.toHaveBeenCalled();
  });
  it("R2 ignores old bypass flags on history entries", async () => {
    const { router } = mount({ value: current }, [
      { pathname: "/admin/combos", state: { bypassUnsavedGuard: true } },
      path,
    ]);
    await userEvent.type(await screen.findByLabelText(/tên combo/i), "A");
    await router.navigate(-1);
    expect(await screen.findByRole("dialog")).toBeVisible();
  });
  it("R2 protects drafts when moving forward to a saved entry", async () => {
    const { router } = mount({ value: current });
    await screen.findByLabelText(/tên combo/i);
    await router.navigate("/admin/combos/new", {
      state: { bypassUnsavedGuard: true },
    });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/admin/combos/new"),
    );
    await waitFor(() =>
      expect(screen.getByLabelText(/tên combo/i)).toHaveValue(""),
    );
    await router.navigate(-1);
    const input = await screen.findByDisplayValue(current.name);
    await userEvent.type(input, "A");
    expect(input).toHaveValue(current.name + "A");
    await router.navigate(1);
    expect(await screen.findByRole("dialog")).toBeVisible();
  });
  it("R5 replaces a vanished last page and preserves filters", async () => {
    const { router } = renderComboRoute({
      initialEntries: ["/admin/combos?q=demo&status=active&page=3"],
      requestAuthorized: vi.fn(async (url) => ({
        items: [],
        totalItems: url.includes("cinema-clusters") ? 0 : 21,
        page: 3,
        pageSize: 20,
        resolution: null,
      })),
    });
    await waitFor(() =>
      expect(
        new URLSearchParams(router.state.location.search).get("page"),
      ).toBe("2"),
    );
    expect(router.state.location.search).toContain("q=demo");
    expect(router.state.location.search).toContain("status=active");
  });
  it.each(["price", "name"])(
    "R6 preserves this tab's draft while checking a peer's %s PATCH",
    async (field) => {
      const user = userEvent.setup();
      const server = {
        value: current,
        write: vi.fn((body) => ({ ...server.value, ...body })),
      };
      const { router } = mount(server);
      const input = await screen.findByLabelText(/tên combo/i);
      const save = screen.getByRole("button", { name: /lưu combo/i });
      await user.type(input, " draft");
      const patch =
        field === "name" ? { name: "Peer" } : { unitPriceVnd: 105000 };
      localStorage.setItem(
        `pricing:pending-combo:${ADMIN_STATE.user.id}:patch:${current.id}`,
        JSON.stringify({ token: "peer", patch }),
      );
      server.value = { ...current, ...patch };
      await user.click(save);
      expect(server.write).not.toHaveBeenCalled();
      await user.click(
        await screen.findByRole("button", {
          name: /kiểm tra danh sách trước khi gửi lại/i,
        }),
      );
      const dialog = await screen.findByRole("dialog");
      await user.click(
        within(dialog).getByRole("button", { name: /tiếp tục chỉnh sửa/i }),
      );
      expect(router.state.location.pathname).toBe(path);
      expect(input).toHaveValue(current.name + " draft");
      await user.click(
        screen.getByRole("button", {
          name: /kiểm tra trạng thái trên máy chủ/i,
        }),
      );
      await screen.findByText(/đã tải lại dữ liệu mới nhất/i);
      expect(input).toHaveValue(current.name + " draft");
      expect(
        screen.getByText(/các thay đổi chưa lưu vẫn được giữ/i),
      ).toBeVisible();
      await user.click(save);
      if (field === "name") {
        expect(await screen.findByText(/dữ liệu đã thay đổi/i)).toBeVisible();
        expect(server.write).not.toHaveBeenCalled();
      } else {
        await waitFor(() =>
          expect(server.write).toHaveBeenCalledWith({
            name: current.name + " draft",
          }),
        );
      }
    },
  );

  it("R6 closes archive confirmation when a different tab owns the pending write", async () => {
    const user = userEvent.setup();
    const server = { value: current, write: vi.fn() };
    mount(server);
    const input = await screen.findByLabelText(/tên combo/i);
    await user.type(input, " draft");
    await user.click(screen.getByRole("button", { name: /lưu trữ combo/i }));
    const dialog = await screen.findByRole("dialog");
    const patch = { unitPriceVnd: 105000 };
    localStorage.setItem(
      `pricing:pending-combo:${ADMIN_STATE.user.id}:patch:${current.id}`,
      JSON.stringify({ token: "peer", patch }),
    );
    server.value = { ...current, ...patch };
    await user.click(
      within(dialog).getByRole("button", { name: /xác nhận lưu trữ/i }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái trên máy chủ/i,
      }),
    );
    await screen.findByText(/đã tải lại dữ liệu mới nhất/i);
    expect(input).toHaveValue(current.name + " draft");
    expect(server.write).not.toHaveBeenCalled();
  });

  it("R6 keeps a draft while reconciling another tab without leaving", async () => {
    const user = userEvent.setup();
    const server = { value: current, write: vi.fn() };
    mount(server);
    const input = await screen.findByLabelText(/tên combo/i);
    await user.type(input, " draft");
    const patch = { unitPriceVnd: 105000 };
    localStorage.setItem(
      `pricing:pending-combo:${ADMIN_STATE.user.id}:patch:${current.id}`,
      JSON.stringify({ token: "peer", patch }),
    );
    server.value = { ...current, ...patch };
    await user.click(screen.getByRole("button", { name: /lưu combo/i }));
    await user.click(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái trên máy chủ/i,
      }),
    );
    await screen.findByText(/đã tải lại dữ liệu mới nhất/i);
    expect(input).toHaveValue(current.name + " draft");
    expect(server.write).not.toHaveBeenCalled();
  });

  it("R6 locks a lost PATCH across remount", async () => {
    const server = {
      value: current,
      write: vi.fn(() => {
        throw new ApiError({
          status: 500,
          code: "INTERNAL_ERROR",
          message: "Lost PATCH",
        });
      }),
    };
    const view = mount(server);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/tên combo/i), "A");
    await user.click(screen.getByRole("button", { name: /lưu combo/i }));
    await waitFor(() => expect(server.write).toHaveBeenCalled());
    view.unmount();
    sessionStorage.clear();
    mount(server);
    await screen.findByLabelText(/tên combo/i);
    expect(screen.getByRole("button", { name: /lưu combo/i })).toBeDisabled();
    const verify = () =>
      user.click(
        screen.getByRole("button", {
          name: /kiểm tra trạng thái trên máy chủ/i,
        }),
      );
    await verify();
    expect(await screen.findByText(/chưa khớp với yêu cầu/i)).toBeVisible();
    expect(screen.getByRole("button", { name: /lưu combo/i })).toBeDisabled();
    server.value = { ...current, name: current.name + "A" };
    await verify();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /lưu combo/i })).toBeEnabled(),
    );
    expect(server.write).toHaveBeenCalledTimes(1);
  });

  it.each(["archived", "active"])(
    "R6 ignores late status-%s errors after another tab starts a newer attempt",
    async (targetStatus) => {
      const user = userEvent.setup();
      const rejectWrite = vi.fn();
      const startStatus = targetStatus === "archived" ? "active" : "archived";
      const server = {
        value: { ...current, status: startStatus },
        write: vi.fn(
          () =>
            new Promise((_resolve, reject) => {
              rejectWrite.mockImplementationOnce(reject);
            }),
        ),
      };
      mount(server);
      await screen.findByLabelText(/tên combo/i);
      if (targetStatus === "archived") {
        await user.click(screen.getByRole("button", { name: /lưu trữ combo/i }));
        const dialog = await screen.findByRole("dialog");
        await user.click(
          within(dialog).getByRole("button", { name: /xác nhận lưu trữ/i }),
        );
      } else {
        await user.click(
          screen.getByRole("button", { name: /khôi phục combo/i }),
        );
      }
      await waitFor(() => expect(server.write).toHaveBeenCalledTimes(1));

      const patchKey = `pricing:pending-combo:${ADMIN_STATE.user.id}:patch:${current.id}`;
      localStorage.setItem(
        patchKey,
        JSON.stringify({ token: "newer-peer", patch: { unitPriceVnd: 99000 } }),
      );
      rejectWrite(
        new ApiError({
          status: 500,
          code: "INTERNAL_ERROR",
          message: "Late status error",
        }),
      );
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).toBeNull(),
      );
      expect(
        screen.queryByText(/chưa xác định được kết quả lưu/i),
      ).toBeNull();
      expect(JSON.parse(localStorage.getItem(patchKey))).toEqual({
        token: "newer-peer",
        patch: { unitPriceVnd: 99000 },
      });
    },
  );

  it("R6 ignores rapid double-click on restore without leaking pendingPayload", async () => {
    const finishRestore = vi.fn();
    let reads = 0;
    const server = {
      value: { ...current, status: "archived" },
      write: vi.fn(
        (body) =>
          new Promise((resolve) => {
            finishRestore.mockImplementationOnce(() =>
              resolve({ ...server.value, ...body }),
            );
          }),
      ),
    };
    renderComboRoute({
      initialEntries: [path],
      requestAuthorized: vi.fn(async (url, options) => {
        if (options?.method === "PATCH") return server.write(options.body);
        reads += 1;
        if (reads === 2) {
          // Hold preflight open so a leaked pendingPayload becomes visible.
          return new Promise(() => {});
        }
        return server.value;
      }),
    });
    const restore = await screen.findByRole("button", {
      name: /khôi phục combo/i,
    });
    // Two clicks in the same turn before React disables the button.
    restore.click();
    restore.click();
    await waitFor(() => expect(server.write).toHaveBeenCalledTimes(1));
    finishRestore();
    await screen.findByText(/đã khôi phục combo/i);
    await userEvent.type(screen.getByLabelText(/tên combo/i), "X");
    await userEvent.click(screen.getByRole("button", { name: /lưu combo/i }));
    await waitFor(() => expect(reads).toBe(2));
    expect(screen.queryByText(/chưa xác định được kết quả lưu/i)).toBeNull();
  });
});
