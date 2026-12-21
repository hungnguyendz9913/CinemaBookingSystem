import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { Button } from "../../src/components/ui/button.jsx";
import { ConfirmDialog } from "../../src/features/pricing/confirm-dialog.jsx";
import { PricingTable } from "../../src/features/pricing/pricing-table.jsx";
import { ApiError, createAuthApi } from "../../src/features/auth/api.js";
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

const CLUSTER_Q1 = "11111111-1111-4111-8111-111111111111";
const CLUSTER_Q7 = "22222222-2222-4222-8222-222222222222";
const TABLE_1 = "00000000-0000-4000-8000-000000000010";
const TABLE_2 = "00000000-0000-4000-8000-000000000011";
const SHOWTIME_1 = "00000000-0000-4000-8000-000000000005";
const MISSING_SHOWTIME = "99999999-9999-4999-8999-999999999999";

function renderAdminRoute({ initialEntries, requestAuthorized }) {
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

describe("PricingTable & ConfirmDialog (QA-03)", () => {
  it("distinguishes loading skeleton, empty state, error state with retry, and populated rows", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const columns = [
      { key: "name", header: "Tên", render: (row) => row.name },
      {
        key: "price",
        header: "Giá",
        render: (row) => `${row.price} ₫`,
      },
    ];

    const { rerender } = render(
      <PricingTable
        caption="Bảng dữ liệu thử nghiệm"
        columns={columns}
        items={[]}
        getRowKey={(row) => row.id}
        isLoading={true}
        page={1}
        pageSize={20}
        totalItems={0}
        onPageChange={() => {}}
      />,
    );
    expect(
      screen.getByRole("status", { name: "Đang tải dữ liệu" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("status", { name: "Kết quả tìm kiếm" }),
    ).toBeEmptyDOMElement();

    rerender(
      <PricingTable
        caption="Bảng dữ liệu thử nghiệm"
        columns={columns}
        items={[]}
        getRowKey={(row) => row.id}
        emptyTitle="Chưa có dữ liệu"
        emptyDescription="Hãy tạo mục đầu tiên."
        page={1}
        pageSize={20}
        totalItems={0}
        onPageChange={() => {}}
      />,
    );
    expect(screen.getByText("Chưa có dữ liệu")).toBeInTheDocument();

    rerender(
      <PricingTable
        caption="Bảng dữ liệu thử nghiệm"
        columns={columns}
        items={[]}
        getRowKey={(row) => row.id}
        isError={true}
        errorMessage="Không thể tải dữ liệu"
        onRetry={onRetry}
        page={1}
        pageSize={20}
        totalItems={0}
        onPageChange={() => {}}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Không thể tải dữ liệu",
    );
    await user.click(screen.getByRole("button", { name: /thử lại/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(
      <PricingTable
        caption="Bảng dữ liệu thử nghiệm"
        columns={columns}
        items={[{ id: "1", name: "Chuẩn 2D", price: "75.000" }]}
        getRowKey={(row) => row.id}
        page={1}
        pageSize={20}
        totalItems={1}
        onPageChange={() => {}}
      />,
    );
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByText("Chuẩn 2D")).toBeInTheDocument();

    expect(screen.getByRole("columnheader", { name: "Giá" })).not.toHaveClass(
      "sticky",
    );
  });

  it("Button keeps icon and label inline on a single row", () => {
    render(
      <Button type="button" variant="outline" size="compact">
        <svg aria-hidden="true" data-testid="btn-icon" />
        Tìm
      </Button>,
    );
    const btn = screen.getByRole("button", { name: "Tìm" });
    expect(btn.className).toContain("inline-flex");
    expect(btn.className).toContain("items-center");
  });

  it("keeps retry and pagination accessible on pricing cards below 768px", async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    const onRetry = vi.fn();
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

    try {
      const props = {
        caption: "Bảng thử nghiệm di động",
        columns: [{ key: "name", header: "Tên", render: (row) => row.name }],
        items: [{ id: "1", name: "Bảng giá di động" }],
        getRowKey: (row) => row.id,
        renderMobileCard: (row) => (
          <div data-testid="mobile-card">{row.name}</div>
        ),
        page: 1,
        pageSize: 20,
        totalItems: 21,
        onPageChange,
      };
      const { rerender } = render(
        <PricingTable
          {...props}
          isError
          errorMessage="Không thể cập nhật giá"
          onRetry={onRetry}
        />,
      );
      expect(screen.queryByRole("table")).toBeNull();
      expect(
        screen.getByRole("list", { name: "Bảng thử nghiệm di động" }),
      ).toBeInTheDocument();
      expect(screen.getByTestId("mobile-card")).toHaveTextContent(
        "Bảng giá di động",
      );
      expect(screen.getByText("Không thể cập nhật giá")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Thử lại" }));
      expect(onRetry).toHaveBeenCalledOnce();
      await user.click(screen.getByRole("button", { name: /Trang sau/ }));
      expect(onPageChange).toHaveBeenCalledWith(2);
      rerender(<PricingTable {...props} isFetching />);
      expect(screen.getByRole("status", { name: "" })).toHaveTextContent(
        /Đang làm mới/,
      );
      expect(screen.getByRole("button", { name: /Trang sau/ })).toBeDisabled();
      rerender(<PricingTable {...props} page={2} />);
      expect(screen.getByRole("button", { name: /Trang trước/ })).toHaveFocus();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("ConfirmDialog traps Tab / Shift+Tab focus, marks background inert, and restores trigger focus on Escape (design-system.md §9)", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();

    function DialogHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Mở hộp thoại
          </button>
          <button type="button">Nút nền phía sau</button>
          <ConfirmDialog
            open={open}
            title="Xác nhận hành động"
            description="Nội dung cảnh báo chi tiết."
            confirmLabel="Đồng ý"
            cancelLabel="Hủy bỏ"
            onConfirm={onConfirm}
            onCancel={() => setOpen(false)}
          />
        </div>
      );
    }

    render(<DialogHarness />);

    const trigger = screen.getByRole("button", { name: "Mở hộp thoại" });
    await user.click(trigger);

    const dialog = await screen.findByRole("dialog");
    const cancelBtn = within(dialog).getByRole("button", { name: "Hủy bỏ" });
    const confirmBtn = within(dialog).getByRole("button", { name: "Đồng ý" });

    expect(cancelBtn).toHaveFocus();
    const bgBtn = screen.getByText("Nút nền phía sau");
    const bgContainer = bgBtn.closest("[aria-hidden='true']");
    expect(bgContainer).not.toBeNull();
    expect(/** @type {any} */ (bgContainer)?.inert).toBe(true);

    await user.tab();
    expect(confirmBtn).toHaveFocus();
    await user.tab();
    expect(cancelBtn).toHaveFocus();

    await user.tab({ shift: true });
    expect(confirmBtn).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();
    expect(bgBtn.closest("[aria-hidden='true']")).toBeNull();
  });
});

describe("SCR-ADM-09 (/admin/prices) — Price-table list, conflicts, preview & list context", () => {
  it("loads price tables, paginates ADM-01 clusters, displays conflict warnings, and runs OPS-01 resolution preview", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn(async (path) => {
      if (path.startsWith("/admin/cinema-clusters?page=1")) {
        return {
          items: [
            {
              id: CLUSTER_Q1,
              name: "Cinema Quận 1",
              location: "Q1",
              status: "active",
            },
          ],
          page: 1,
          pageSize: 100,
          totalItems: 101,
        };
      }
      if (path.startsWith("/admin/cinema-clusters?page=2")) {
        return {
          items: [
            {
              id: CLUSTER_Q7,
              name: "Cinema Quận 7",
              location: "Q7",
              status: "active",
            },
          ],
          page: 2,
          pageSize: 100,
          totalItems: 101,
        };
      }
      if (path.startsWith("/operations/showtimes")) {
        return {
          items: [
            {
              id: SHOWTIME_1,
              movie: { id: "m-1", title: "Dòng Sông" },
              cinema: { id: CLUSTER_Q1, name: "Cinema Quận 1" },
              room: { id: "r-1", name: "Phòng 1" },
              scheduledStart: "2026-12-20T12:00:00Z",
              scheduledEnd: "2026-12-20T13:45:00Z",
              format: "2d",
              status: "on_sale",
            },
          ],
          page: 1,
          pageSize: 50,
          totalItems: 1,
        };
      }
      if (path.startsWith("/admin/price-tables")) {
        const hasPreview = path.includes(`previewShowtimeId=${SHOWTIME_1}`);
        return {
          items: [
            {
              id: TABLE_1,
              name: "Cuối tuần tối",
              criteria: {
                cinemaClusterId: CLUSTER_Q7,
                format: "2d",
                dayType: "weekend",
                timeSlot: "evening",
                validFrom: null,
                validTo: null,
              },
              priority: 10,
              regularPriceVnd: 90000,
              vipPriceVnd: 120000,
              couplePriceVnd: 170000,
              active: true,
              conflictingTableIds: [TABLE_2],
            },
          ],
          page: 1,
          pageSize: 20,
          totalItems: 1,
          resolution: hasPreview
            ? { status: "ambiguous", tableIds: [TABLE_1, TABLE_2] }
            : null,
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    renderAdminRoute({
      initialEntries: ["/admin/prices"],
      requestAuthorized,
    });

    expect(
      await screen.findByRole("heading", { name: /cấu hình bảng giá vé/i }),
    ).toBeInTheDocument();

    // Populated VND row, paginated cluster name from page 2, and conflict warning (OPERATIONS-03)
    expect(await screen.findByText("Cuối tuần tối")).toBeInTheDocument();
    expect(
      await within(screen.getByRole("table")).findByText(/Cinema Quận 7/),
    ).toBeInTheDocument();
    expect(screen.getByText(/90\.000/)).toBeInTheDocument();
    expect(screen.getByText(/170\.000/)).toBeInTheDocument();
    expect(
      screen.getByText(/cảnh báo cấu hình: xung đột bảng giá cùng độ ưu tiên/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/xung đột \(1\)/i)).toBeInTheDocument();
    expect(screen.getByText(/hiển thị/i)).toHaveTextContent("1–1");
    expect(screen.queryByRole("button", { name: /xóa bảng giá/i })).toBeNull();
    // SCR-ADM-09 must not paint a sticky action cell on top of the Trạng thái / Xung đột badge at 768px
    const priceActionHeader = screen.getByRole("columnheader", {
      name: "Thao tác",
    });
    expect(priceActionHeader.className).not.toContain("sticky");

    // Expand collapsed advanced criteria filters and verify paginated ADM-01 cluster option
    expect(screen.queryByLabelText(/cụm rạp/i)).toBeNull();
    await user.click(screen.getByRole("button", { name: /^bộ lọc/i }));
    const clusterSelect = await screen.findByLabelText(/cụm rạp/i);
    expect(
      within(clusterSelect).getByRole("option", { name: "Cinema Quận 7" }),
    ).toBeInTheDocument();

    // Select showtime from OPS-01 dropdown to trigger decoupled ADM-17 previewShowtimeId
    const showtimeSelect = await screen.findByLabelText(
      /chọn suất chiếu xem trước/i,
    );
    await user.selectOptions(showtimeSelect, SHOWTIME_1);

    await waitFor(() => {
      expect(screen.getByText(/^xung đột bảng giá$/i)).toBeInTheDocument();
    });
  });

  it("keeps price-table list visible even when previewShowtimeId returns 404 on cold load", async () => {
    const requestAuthorized = vi.fn(async (path) => {
      if (
        path.startsWith("/admin/cinema-clusters") ||
        path.startsWith("/operations/showtimes")
      ) {
        throw new ApiError({
          status: 404,
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: "Not implemented",
        });
      }
      if (path.includes(`previewShowtimeId=${MISSING_SHOWTIME}`)) {
        throw new ApiError({
          status: 404,
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: "Showtime not found",
        });
      }
      if (path.startsWith("/admin/price-tables")) {
        return {
          items: [
            {
              id: TABLE_1,
              name: "Giá chuẩn 2D",
              criteria: {
                cinemaClusterId: null,
                format: "2d",
                dayType: null,
                timeSlot: null,
                validFrom: null,
                validTo: null,
              },
              priority: 0,
              regularPriceVnd: 75000,
              vipPriceVnd: 100000,
              couplePriceVnd: 180000,
              active: true,
              conflictingTableIds: [],
            },
          ],
          page: 1,
          pageSize: 20,
          totalItems: 1,
          resolution: null,
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    renderAdminRoute({
      initialEntries: [`/admin/prices?previewShowtimeId=${MISSING_SHOWTIME}`],
      requestAuthorized,
    });

    // List rows MUST still render even though previewShowtimeId returned 404
    expect(await screen.findByText("Giá chuẩn 2D")).toBeInTheDocument();
    expect(
      await screen.findByText(/không tìm thấy suất chiếu xem trước/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/chưa có bảng giá nào/i)).toBeNull();
  });

  it("preserves list search, filter, and page query params when entering edit and returning (SCR-ADM-09)", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn(async (path) => {
      if (
        path.startsWith("/admin/cinema-clusters") ||
        path.startsWith("/operations/showtimes")
      ) {
        return { items: [], page: 1, pageSize: 50, totalItems: 0 };
      }
      if (path === `/admin/price-tables/${TABLE_1}`) {
        return {
          id: TABLE_1,
          name: "Cuối tuần tối",
          criteria: {
            cinemaClusterId: null,
            format: "2d",
            dayType: "weekend",
            timeSlot: "evening",
            validFrom: null,
            validTo: null,
          },
          priority: 10,
          regularPriceVnd: 90000,
          vipPriceVnd: 120000,
          couplePriceVnd: 170000,
          active: true,
          conflictingTableIds: [],
        };
      }
      if (path.startsWith("/admin/price-tables")) {
        return {
          items: [
            {
              id: TABLE_1,
              name: "Cuối tuần tối",
              criteria: {
                cinemaClusterId: null,
                format: "2d",
                dayType: "weekend",
                timeSlot: "evening",
                validFrom: null,
                validTo: null,
              },
              priority: 10,
              regularPriceVnd: 90000,
              vipPriceVnd: 120000,
              couplePriceVnd: 170000,
              active: true,
              conflictingTableIds: [],
            },
          ],
          page: 2,
          pageSize: 20,
          totalItems: 25,
          resolution: null,
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    const { router } = renderAdminRoute({
      initialEntries: ["/admin/prices?q=Cuoi&dayType=weekend&page=2"],
      requestAuthorized,
    });

    expect(await screen.findByText("Cuối tuần tối")).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: /^sửa$/i }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(
        `/admin/prices/${TABLE_1}/edit`,
      );
    });
    expect(await screen.findByText(/chỉnh sửa bảng giá/i)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /cấu hình bảng giá vé/i }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByLabelText(/tên bảng giá/i)).toHaveValue(
        "Cuối tuần tối",
      );
    });

    await user.click(screen.getByRole("link", { name: /quay lại danh sách/i }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/admin/prices");
      expect(router.state.location.search).toBe(
        "?q=Cuoi&dayType=weekend&page=2",
      );
    });
  });

  it("renders SCR-ADM-09 as readable cards below 768px with prices and direct Sửa link", async () => {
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
      if (
        path.startsWith("/admin/cinema-clusters") ||
        path.startsWith("/operations/showtimes")
      ) {
        return { items: [], page: 1, pageSize: 50, totalItems: 0 };
      }
      if (path.startsWith("/admin/price-tables")) {
        return {
          items: [
            {
              id: TABLE_1,
              name: "Giá chuẩn 2D",
              criteria: {
                cinemaClusterId: null,
                format: "2d",
                dayType: "weekday",
                timeSlot: null,
                validFrom: null,
                validTo: null,
              },
              priority: 5,
              regularPriceVnd: 80000,
              vipPriceVnd: 100000,
              couplePriceVnd: 150000,
              active: true,
              conflictingTableIds: [],
            },
          ],
          page: 1,
          pageSize: 20,
          totalItems: 1,
          resolution: null,
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    try {
      renderAdminRoute({
        initialEntries: ["/admin/prices"],
        requestAuthorized,
      });

      const list = await screen.findByRole("list", {
        name: /danh sách bảng giá vé/i,
      });
      expect(screen.queryByRole("table")).toBeNull();
      expect(within(list).getByText("Giá chuẩn 2D")).toBeInTheDocument();
      expect(within(list).getByText(/80\.000/)).toBeInTheDocument();
      expect(within(list).getByText(/100\.000/)).toBeInTheDocument();
      expect(within(list).getByText(/150\.000/)).toBeInTheDocument();
      expect(
        within(list).getByRole("link", { name: /^sửa$/i }),
      ).toHaveAttribute("href", `/admin/prices/${TABLE_1}/edit`);
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("distinguishes read failure from empty state and supports retry", async () => {
    const user = userEvent.setup();
    let failFirst = true;
    const requestAuthorized = vi.fn(async (path) => {
      if (
        path.startsWith("/admin/cinema-clusters") ||
        path.startsWith("/operations/showtimes")
      ) {
        throw new ApiError({
          status: 404,
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: "Not implemented yet",
        });
      }
      if (failFirst) {
        failFirst = false;
        throw new ApiError({
          status: 500,
          code: ERROR_CODES.INTERNAL_ERROR,
          message: "Server down",
        });
      }
      return {
        items: [],
        page: 1,
        pageSize: 20,
        totalItems: 0,
        resolution: null,
      };
    });

    renderAdminRoute({
      initialEntries: ["/admin/prices"],
      requestAuthorized,
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /tải dữ liệu thất bại/i,
    );
    await user.click(screen.getByRole("button", { name: /thử lại/i }));
    expect(
      await screen.findByText(/chưa có bảng giá nào/i),
    ).toBeInTheDocument();
  });
});

describe("SCR-ADM-10 (/admin/prices/new & /:id/edit) — Create/Edit price table", () => {
  it("validates client-side, redirects to /edit after POST so second save sends PATCH (no duplicate POST), and surfaces conflict warnings", async () => {
    const user = userEvent.setup();
    let postCount = 0;
    let patchCount = 0;
    let storedTable = null;

    const requestAuthorized = vi.fn(async (path, options) => {
      if (path.startsWith("/admin/cinema-clusters")) {
        return {
          items: [
            {
              id: CLUSTER_Q1,
              name: "Cinema Quận 1",
              location: "Q1",
              status: "active",
            },
          ],
          page: 1,
          pageSize: 100,
          totalItems: 1,
        };
      }
      if (path.startsWith("/operations/showtimes")) {
        return { items: [], page: 1, pageSize: 50, totalItems: 0 };
      }
      if (path === "/admin/price-tables" && options?.method === "POST") {
        postCount += 1;
        storedTable = {
          id: TABLE_1,
          ...options.body,
          conflictingTableIds: [TABLE_2],
        };
        return storedTable;
      }
      if (path === `/admin/price-tables/${TABLE_1}` && !options?.method) {
        return storedTable;
      }
      if (
        path === `/admin/price-tables/${TABLE_1}` &&
        options?.method === "PATCH"
      ) {
        patchCount += 1;
        storedTable = {
          ...storedTable,
          ...options.body,
          conflictingTableIds: [],
        };
        return storedTable;
      }
      return {
        items: [],
        page: 1,
        pageSize: 20,
        totalItems: 0,
        resolution: null,
      };
    });

    const { router } = renderAdminRoute({
      initialEntries: ["/admin/prices/new"],
      requestAuthorized,
    });

    expect(
      await screen.findByRole("heading", { name: /cấu hình bảng giá vé/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/không sửa hồi tố các đặt chỗ đã khóa/i),
    ).toBeInTheDocument();

    for (const label of [
      /tên bảng giá/i,
      /độ ưu tiên/i,
      /giá ghế thường/i,
      /giá ghế vip/i,
      /giá ghế đôi/i,
    ]) {
      expect(screen.getByLabelText(label)).toHaveAttribute(
        "aria-required",
        "true",
      );
    }
    // Submit empty name -> client validation error without calling POST
    await user.click(screen.getByRole("button", { name: /lưu bảng giá/i }));
    expect(
      await screen.findByText(/vui lòng nhập tên bảng giá/i),
    ).toBeInTheDocument();
    expect(postCount).toBe(0);

    // Enter reversed validity dates -> client error
    await user.type(screen.getByLabelText(/tên bảng giá/i), "Giá lễ đặc biệt");
    await user.type(screen.getByLabelText(/hiệu lực từ ngày/i), "2026-12-31");
    await user.type(screen.getByLabelText(/hiệu lực đến ngày/i), "2026-12-01");
    await user.click(screen.getByRole("button", { name: /lưu bảng giá/i }));
    expect(await screen.findByText(/ngày kết thúc/i)).toBeInTheDocument();

    // Fix date bounds and submit valid payload
    const validToInput = screen.getByLabelText(/hiệu lực đến ngày/i);
    await user.clear(validToInput);
    await user.type(validToInput, "2026-12-31");

    const regularInput = screen.getByLabelText(/giá ghế thường/i);
    await user.clear(regularInput);
    await user.type(regularInput, "90000");

    const vipInput = screen.getByLabelText(/giá ghế vip/i);
    await user.clear(vipInput);
    await user.type(vipInput, "120000");

    const coupleInput = screen.getByLabelText(/giá ghế đôi/i);
    await user.clear(coupleInput);
    await user.type(coupleInput, "170000");

    await user.click(screen.getByRole("button", { name: /lưu bảng giá/i }));

    // Redirected to /admin/prices/:id/edit automatically (prevents duplicate POST)
    await waitFor(() => {
      expect(postCount).toBe(1);
      expect(router.state.location.pathname).toBe(
        `/admin/prices/${TABLE_1}/edit`,
      );
    });

    // Conflict warning from server 201 response is surfaced immediately
    expect(
      await screen.findByText(/cảnh báo trùng tiêu chí cùng độ ưu tiên/i),
    ).toBeInTheDocument();

    // Modify VIP price and save a SECOND time -> MUST send PATCH, NOT a second POST!
    const vipAfterCreate = screen.getByLabelText(/giá ghế vip/i);
    await user.clear(vipAfterCreate);
    await user.type(vipAfterCreate, "135000");
    await user.click(screen.getByRole("button", { name: /lưu bảng giá/i }));

    await waitFor(() => {
      expect(patchCount).toBe(1);
    });
    expect(postCount).toBe(1);
    expect(
      await screen.findByText(/đã cập nhật bảng giá/i),
    ).toBeInTheDocument();
  }, 15_000);

  it("blocks navigation via sidebar, back link, and cancel button when form is dirty (COMMON-09 / OPERATIONS-04) and warns on uncertain network failure (COMMON-13)", async () => {
    const user = userEvent.setup();
    let patchCount = 0;

    const requestAuthorized = vi.fn(async (path, options) => {
      if (path.startsWith("/admin/cinema-clusters")) {
        return { items: [], page: 1, pageSize: 100, totalItems: 0 };
      }
      if (path.startsWith("/operations/showtimes")) {
        return { items: [], page: 1, pageSize: 50, totalItems: 0 };
      }
      if (path === `/admin/price-tables/${TABLE_1}` && !options?.method) {
        return {
          id: TABLE_1,
          name: "Weekend evenings",
          criteria: {
            cinemaClusterId: null,
            format: null,
            dayType: "weekend",
            timeSlot: "evening",
            validFrom: null,
            validTo: null,
          },
          priority: 10,
          regularPriceVnd: 90000,
          vipPriceVnd: 120000,
          couplePriceVnd: 170000,
          active: true,
          conflictingTableIds: [],
        };
      }
      if (
        path === `/admin/price-tables/${TABLE_1}` &&
        options?.method === "PATCH"
      ) {
        patchCount += 1;
        if (patchCount === 1) {
          throw new ApiError({
            status: 422,
            code: ERROR_CODES.VALIDATION_ERROR,
            message: "Validation failed",
            details: [
              { field: "priority", message: "Priority must be an integer" },
            ],
          });
        }
        throw new ApiError({
          status: 0,
          code: "NETWORK_ERROR",
          message: "Connection dropped",
        });
      }
      return {
        items: [],
        page: 1,
        pageSize: 20,
        totalItems: 0,
        resolution: null,
      };
    });

    const { router } = renderAdminRoute({
      initialEntries: [`/admin/prices/${TABLE_1}/edit`],
      requestAuthorized,
    });

    const nameInput = await screen.findByLabelText(/tên bảng giá/i);
    await waitFor(() => {
      expect(nameInput).toHaveValue("Weekend evenings");
    });

    await user.clear(nameInput);
    await user.type(nameInput, "Weekend Updated");
    await user.click(screen.getByRole("button", { name: /lưu bảng giá/i }));

    await waitFor(() => {
      expect(patchCount).toBe(1);
    });
    expect(nameInput).toHaveValue("Weekend Updated");

    // Second save hits NETWORK_ERROR -> COMMON-13 uncertain outcome warning with list verification CTA
    await user.click(screen.getByRole("button", { name: /lưu bảng giá/i }));
    expect(
      await screen.findByText(/chưa xác định được kết quả lưu/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /kiểm tra danh sách trước khi gửi lại/i,
      }),
    ).toBeInTheDocument();

    // Clicking sidebar link ("Combo") while dirty MUST trigger unsaved-changes ConfirmDialog!
    const sidebar = screen.getByRole("navigation", {
      name: /điều hướng vận hành/i,
    });
    await user.click(
      within(sidebar).getByRole("link", { name: /combo bắp nước/i }),
    );
    const sidebarDialog = await screen.findByRole("dialog");
    expect(sidebarDialog).toHaveTextContent(/thay đổi chưa lưu/i);
    await user.click(
      within(sidebarDialog).getByRole("button", {
        name: /tiếp tục chỉnh sửa/i,
      }),
    );
    expect(router.state.location.pathname).toBe(
      `/admin/prices/${TABLE_1}/edit`,
    );

    // Clicking "Quay lại danh sách" while dirty also triggers ConfirmDialog, and confirming leaves!
    await user.click(screen.getByRole("link", { name: /quay lại danh sách/i }));
    const backDialog = await screen.findByRole("dialog");
    await user.click(
      within(backDialog).getByRole("button", { name: /rời khỏi trang/i }),
    );
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/admin/prices");
    });
  });

  it("renders safe COMMON-12 not-found feedback when editing a nonexistent price table", async () => {
    const requestAuthorized = vi.fn(async (path) => {
      if (path === `/admin/price-tables/${TABLE_1}`) {
        throw new ApiError({
          status: 404,
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: "Not found",
        });
      }
      return { items: [], page: 1, pageSize: 20, totalItems: 0 };
    });

    renderAdminRoute({
      initialEntries: [`/admin/prices/${TABLE_1}/edit`],
      requestAuthorized,
    });

    // 404 recovery
    expect(
      await screen.findByText(/không tìm thấy bảng giá/i),
    ).toBeInTheDocument();
  });

  it("displays fresh server price-table values on reload even when stale history state contains older createdTable (COMMON-08)", async () => {
    const requestAuthorized = vi.fn(async (path) => {
      if (path.startsWith("/admin/cinema-clusters")) {
        return { items: [], page: 1, pageSize: 100, totalItems: 0 };
      }
      if (path.startsWith("/operations/showtimes")) {
        return { items: [], page: 1, pageSize: 50, totalItems: 0 };
      }
      if (path === `/admin/price-tables/${TABLE_1}`) {
        return {
          id: TABLE_1,
          name: "Giá chuẩn 2D",
          criteria: {
            cinemaClusterId: null,
            format: "2d",
            dayType: "weekday",
            timeSlot: null,
            validFrom: null,
            validTo: null,
          },
          priority: 15,
          regularPriceVnd: 95000,
          vipPriceVnd: 135000,
          couplePriceVnd: 195000,
          active: true,
          conflictingTableIds: [],
        };
      }
      return {
        items: [],
        page: 1,
        pageSize: 20,
        totalItems: 0,
        resolution: null,
      };
    });

    renderAdminRoute({
      initialEntries: [
        {
          pathname: `/admin/prices/${TABLE_1}/edit`,
          state: {
            justCreated: true,
            createdTable: {
              id: TABLE_1,
              name: "Giá chuẩn 2D",
              criteria: {
                cinemaClusterId: null,
                format: "2d",
                dayType: "weekday",
                timeSlot: null,
                validFrom: null,
                validTo: null,
              },
              priority: 5,
              regularPriceVnd: 55000,
              vipPriceVnd: 75000,
              couplePriceVnd: 120000,
              active: true,
              conflictingTableIds: [],
            },
          },
        },
      ],
      requestAuthorized,
    });

    const regularInput = await screen.findByLabelText(/giá ghế thường/i);
    await waitFor(() => {
      expect(regularInput).toHaveValue(95000);
    });
  });

  it.each([
    ["/admin/prices/new", /tên bảng giá/i, /lưu bảng giá/i],
    ["/admin/combos/new", /tên combo/i, /lưu combo/i],
  ])(
    "blocks duplicate POST after a truncated 201, remount and a delayed commit on %s",
    async (path, label, action) => {
      const user = userEvent.setup();
      const transport = createAuthApi(
        async () =>
          new Response('{"id":', {
            status: 201,
            headers: { "Content-Type": "application/json" },
          }),
      );
      let posts = 0;
      let visible = false;
      let saved;
      const props = {
        initialEntries: [path],
        requestAuthorized: async (url, options) => {
          if (options?.method === "POST") {
            posts++;
            saved = {
              ...options.body,
              id: TABLE_1,
              status: "active",
              conflictingTableIds: [],
            };
            return transport.requestAuthorized(url, options, "token");
          }
          const items =
            visible && !url.includes("cinema-clusters") ? [saved] : [];
          return { items, page: 1, pageSize: 100, totalItems: items.length };
        },
      };
      renderAdminRoute(props);
      await user.type(await screen.findByLabelText(label), "Pending test");
      const save = () => screen.getByRole("button", { name: action });
      const verify = () =>
        user.click(
          screen.getByRole("button", {
            name: /kiểm tra trạng thái trên máy chủ/i,
          }),
        );
      await user.click(save());
      await waitFor(() => expect(posts).toBe(1));
      await user.click(save());
      expect(posts).toBe(1);
      visible = true;
      await verify();
      await user.click(await screen.findByRole("link", { name: /mở bản ghi đã tồn tại/i }));
      const dialog = await screen.findByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: /tiếp tục chỉnh sửa/i }));
      expect(screen.getByLabelText(label)).toHaveValue("Pending test");
      visible = false;
      cleanup();
      renderAdminRoute(props);
      expect(await screen.findByLabelText(label)).toHaveValue("Pending test");
      await verify();
      expect(await screen.findByText(/chưa tìm thấy/i)).toBeInTheDocument();
      expect(save()).toBeDisabled();
      visible = true;
      await user.click(save());
      await verify();
      expect(
        await screen.findByRole("link", { name: /mở bản ghi đã tồn tại/i }),
      ).toHaveAttribute("href", path.replace("new", TABLE_1 + "/edit"));
      expect(save()).toBeDisabled();
      cleanup();
      renderAdminRoute(props);
      expect(await screen.findByLabelText(label)).toHaveValue("Pending test");
      expect(save()).toBeDisabled();
      expect(posts).toBe(1);
    },
  );

  it.each([
    [
      "/admin/prices/new",
      /tên bảng giá/i,
      /lưu bảng giá/i,
      /tạo bảng giá khác/i,
    ],
    ["/admin/combos/new", /tên combo/i, /lưu combo/i, /tạo combo khác/i],
  ])(
    "allows a separate create without forgetting earlier unresolved attempts on %s",
    async (path, label, action, startOther) => {
      const user = userEvent.setup();
      const posts = [];
      const props = {
        initialEntries: [path],
        requestAuthorized: async (url, options) => {
          if (options?.method === "POST") {
            posts.push(options.body.name);
            throw new ApiError({
              status: 500,
              code: "INTERNAL_ERROR",
              message: "unknown",
            });
          }
          return { items: [], page: 1, pageSize: 100, totalItems: 0 };
        },
      };
      const submit = async (name) => {
        await user.type(await screen.findByLabelText(label), name);
        await user.click(screen.getByRole("button", { name: action }));
      };
      const start = async () => {
        await user.click(
          await screen.findByRole("button", { name: startOther }),
        );
        expect(screen.getByLabelText(label)).toHaveValue("");
      };
      renderAdminRoute(props);
      await submit("First");
      await user.click(
        await screen.findByRole("button", {
          name: /kiểm tra trạng thái trên máy chủ/i,
        }),
      );
      expect(await screen.findByText(/chưa tìm thấy/i)).toBeInTheDocument();
      await start();
      await submit("Second");
      expect(posts).toEqual(["First", "Second"]);
      cleanup();
      renderAdminRoute(props);
      expect(await screen.findByLabelText(label)).toHaveValue("Second");
      await start();
      await submit("  first  ");
      expect(posts).toEqual(["First", "Second"]);
      expect(screen.getByRole("button", { name: action })).toBeDisabled();
      await start();
      await submit("Second");
      expect(posts).toHaveLength(2);
      expect(screen.getByRole("button", { name: action })).toBeDisabled();
    },
  );

  it.each(["incomplete", "otherID"])(
    "retains the edited price after an uncertain PATCH and %s detail GET",
    async (kind) => {
      const user = userEvent.setup();
      let failed = false;
      const row = {
        id: TABLE_1,
        name: "Standard",
        criteria: {
          cinemaClusterId: null,
          format: "2d",
          dayType: "weekday",
          timeSlot: null,
          validFrom: null,
          validTo: null,
        },
        priority: 10,
        regularPriceVnd: 80000,
        vipPriceVnd: 100000,
        couplePriceVnd: 150000,
        active: true,
        conflictingTableIds: [],
      };
      const requestAuthorized = async (path, options) => {
        if (options?.method === "PATCH") {
          failed = true;
          throw new ApiError({
            status: 500,
            code: "INTERNAL_ERROR",
            message: "lost",
          });
        }
        if (path === "/admin/price-tables/" + TABLE_1) {
          if (!failed) return row;
          return kind === "otherID"
            ? { ...row, id: TABLE_2, regularPriceVnd: 12345 }
            : { id: TABLE_1 };
        }
        return { items: [], page: 1, pageSize: 20, totalItems: 0 };
      };
      renderAdminRoute({
        initialEntries: ["/admin/prices/" + TABLE_1 + "/edit"],
        requestAuthorized,
      });
      const price = await screen.findByLabelText(/giá ghế thường/i);
      await waitFor(() => expect(price).toHaveValue(80000));
      await user.clear(price);
      await user.type(price, "95000");
      const save = screen.getByRole("button", { name: /lưu bảng giá/i });
      await user.click(save);
      await user.click(
        await screen.findByRole("button", {
          name: /kiểm tra trạng thái trên máy chủ/i,
        }),
      );
      await waitFor(() =>
        expect(screen.queryByText(/đang đối soát/i)).toBeNull(),
      );
      expect(price).toHaveValue(95000);
      expect(save).toBeDisabled();
      expect(screen.queryByText(/đã tải lại dữ liệu mới nhất/i)).toBeNull();
    },
  );

  it("retains an uncertain create across remount and a failed verification", async () => {
    const user = userEvent.setup();
    let posts = 0;
    const requestAuthorized = vi.fn(async (path, options) => {
      if (options?.method === "POST") {
        posts++;
        throw new ApiError({
          status: 500,
          code: "INTERNAL_ERROR",
          message: "Response lost",
        });
      }
      if (path.startsWith("/admin/price-tables?"))
        throw new Error("Verification unavailable");
      return { items: [], page: 1, pageSize: 20, totalItems: 0 };
    });
    const props = { initialEntries: ["/admin/prices/new"], requestAuthorized };
    renderAdminRoute(props);
    await user.type(
      await screen.findByLabelText(/tên bảng giá/i),
      "Pending price",
    );
    await user.click(screen.getByRole("button", { name: /lưu bảng giá/i }));
    await waitFor(() => expect(posts).toBe(1));
    cleanup();
    sessionStorage.clear();
    renderAdminRoute(props);
    expect(await screen.findByLabelText(/tên bảng giá/i)).toHaveValue(
      "Pending price",
    );
    await user.click(
      screen.getByRole("button", { name: /kiểm tra trạng thái trên máy chủ/i }),
    );
    expect(
      await screen.findByText(/vẫn chưa thể kết nối/i),
    ).toBeInTheDocument();
    const save = screen.getByRole("button", { name: /lưu bảng giá/i });
    expect(save).toBeDisabled();
    await user.click(save);
    expect(posts).toBe(1);
  });
  it.each([0, 500, 501, 503])("blocks duplicate POST on uncertain status %i until verified against the server (COMMON-13) and never sends q to OPS-01", async (status) => {
    const user = userEvent.setup();
    let postCount = 0;
    /** @type {string[]} */
    const showtimeRequests = [];

    const requestAuthorized = vi.fn(async (path, options) => {
      if (path.startsWith("/admin/cinema-clusters")) {
        return { items: [], page: 1, pageSize: 100, totalItems: 0 };
      }
      if (path.startsWith("/operations/showtimes")) {
        showtimeRequests.push(path);
        return {
          items: [
            {
              id: SHOWTIME_1,
              movie: { id: "m-1", title: "River Story" },
              cinema: { id: CLUSTER_Q1, name: "Cinema Quận 1" },
              room: { id: "r-1", name: "Phòng 1" },
              scheduledStart: "2026-12-20T12:00:00Z",
              scheduledEnd: "2026-12-20T13:45:00Z",
              format: "2d",
              status: "on_sale",
            },
          ],
          page: 1,
          pageSize: 50,
          totalItems: 60,
        };
      }
      if (path === "/admin/price-tables" && options?.method === "POST") {
        postCount += 1;
        throw new ApiError({
          status: status,
          code: status ? "INTERNAL_ERROR" : "NETWORK_ERROR",
          message: "Timed out waiting for response",
        });
      }
      if (path.startsWith("/admin/price-tables?")) {
        return {
          items: [
            {
              id: TABLE_1,
              name: "Bảng giá mất mạng",
              criteria: {
                cinemaClusterId: null,
                format: null,
                dayType: null,
                timeSlot: null,
                validFrom: null,
                validTo: null,
              },
              priority: 0,
              regularPriceVnd: 75000,
              vipPriceVnd: 100000,
              couplePriceVnd: 180000,
              active: true,
              conflictingTableIds: [],
            },
          ],
          page: 1,
          pageSize: 20,
          totalItems: 1,
          resolution: null,
        };
      }
      return {
        items: [],
        page: 1,
        pageSize: 20,
        totalItems: 0,
        resolution: null,
      };
    });

    renderAdminRoute({
      initialEntries: ["/admin/prices/new"],
      requestAuthorized,
    });

    await user.type(
      await screen.findByLabelText(/tên bảng giá/i),
      "Bảng giá mất mạng",
    );
    const submitBtn = screen.getByRole("button", { name: /lưu bảng giá/i });
    await user.click(submitBtn);

    expect(
      await screen.findByText(/chưa xác định được kết quả lưu/i),
    ).toBeInTheDocument();
    expect(postCount).toBe(1);
    expect(submitBtn).toBeDisabled();

    // Clicking disabled submit MUST NOT send a second POST
    await user.click(submitBtn);
    expect(postCount).toBe(1);

    // Reconcile against server -> finds existing record -> links directly to edit without unlocking duplicate POST
    await user.click(
      screen.getByRole("button", { name: /kiểm tra trạng thái trên máy chủ/i }),
    );
    expect(
      await screen.findByRole("link", { name: /mở bản ghi đã tồn tại/i }),
    ).toHaveAttribute("href", `/admin/prices/${TABLE_1}/edit`);
    expect(submitBtn).toBeDisabled();

    // Filter preview showtimes -> MUST filter client-side and NEVER send unapproved q= to OPS-01
    const showtimeFilter = await screen.findByLabelText(
      /lọc suất chiếu trong trang hiện tại/i,
    );
    await user.type(showtimeFilter, "River");
    expect(showtimeRequests.length).toBeGreaterThan(0);
    for (const reqPath of showtimeRequests) {
      expect(new URL(`http://local${reqPath}`).searchParams.has("q")).toBe(
        false,
      );
    }
  });

  it("scans subsequent pages during create reconciliation and clamps 110-char name q <= 100 without unlocking duplicate POST (COMMON-13)", async () => {
    const user = userEvent.setup();
    const longName = "P".repeat(110);
    /** @type {string[]} */
    const listUrls = [];

    const requestAuthorized = vi.fn(async (path, options) => {
      if (
        path.startsWith("/admin/cinema-clusters") ||
        path.startsWith("/operations/showtimes")
      ) {
        return { items: [], page: 1, pageSize: 50, totalItems: 0 };
      }
      if (path === "/admin/price-tables" && options?.method === "POST") {
        throw new ApiError({
          status: 0,
          code: "NETWORK_ERROR",
          message: "Lost response",
        });
      }
      if (path.startsWith("/admin/price-tables?")) {
        listUrls.push(path);
        const searchParams = new URL(`http://local${path}`).searchParams;
        const page = Number(searchParams.get("page") ?? "1");
        const allItems = Array.from({ length: 21 }, (_, idx) => ({
          id:
            idx === 20
              ? TABLE_1
              : `00000000-0000-4000-8000-${String(idx + 100).padStart(12, "0")}`,
          name: idx === 20 ? longName : `${"P".repeat(100)} khác ${idx}`,
          criteria: {
            cinemaClusterId: null,
            format: null,
            dayType: null,
            timeSlot: null,
            validFrom: null,
            validTo: null,
          },
          priority: 0,
          regularPriceVnd: 75000,
          vipPriceVnd: 100000,
          couplePriceVnd: 180000,
          active: true,
          conflictingTableIds: [],
        }));
        return {
          items: allItems.slice((page - 1) * 20, page * 20),
          page,
          pageSize: 20,
          totalItems: 21,
          resolution: null,
        };
      }
      return {
        items: [],
        page: 1,
        pageSize: 20,
        totalItems: 0,
        resolution: null,
      };
    });

    renderAdminRoute({
      initialEntries: ["/admin/prices/new"],
      requestAuthorized,
    });

    await user.type(await screen.findByLabelText(/tên bảng giá/i), longName);
    const submitBtn = screen.getByRole("button", { name: /lưu bảng giá/i });
    await user.click(submitBtn);
    await user.click(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái trên máy chủ/i,
      }),
    );

    expect(
      await screen.findByRole("link", { name: /mở bản ghi đã tồn tại/i }),
    ).toHaveAttribute("href", `/admin/prices/${TABLE_1}/edit`);
    expect(submitBtn).toBeDisabled();
    expect(listUrls.length).toBeGreaterThanOrEqual(2);
    for (const reqUrl of listUrls) {
      const qVal = new URL(`http://local${reqUrl}`).searchParams.get("q") ?? "";
      expect(qVal.length).toBeGreaterThan(0);
      expect(qVal.length).toBeLessThanOrEqual(100);
    }
  }, 15_000);

  it("never claims success from stale cached price-table data when edit-mode reconciliation GET also fails (COMMON-08 / COMMON-13)", async () => {
    const user = userEvent.setup();
    let reads = 0;

    const requestAuthorized = vi.fn(async (path, options) => {
      if (
        path.startsWith("/admin/cinema-clusters") ||
        path.startsWith("/operations/showtimes")
      ) {
        return { items: [], page: 1, pageSize: 50, totalItems: 0 };
      }
      if (options?.method === "PATCH") {
        throw new ApiError({
          status: 0,
          code: "NETWORK_ERROR",
          message: "Lost PATCH response",
        });
      }
      if (path === `/admin/price-tables/${TABLE_1}`) {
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
          id: TABLE_1,
          name: "Giá chuẩn 2D",
          criteria: {
            cinemaClusterId: null,
            format: "2d",
            dayType: "weekday",
            timeSlot: null,
            validFrom: null,
            validTo: null,
          },
          priority: 10,
          regularPriceVnd: 80000,
          vipPriceVnd: 100000,
          couplePriceVnd: 150000,
          active: true,
          conflictingTableIds: [],
        };
      }
      return {
        items: [],
        page: 1,
        pageSize: 20,
        totalItems: 0,
        resolution: null,
      };
    });

    renderAdminRoute({
      initialEntries: [`/admin/prices/${TABLE_1}/edit`],
      requestAuthorized,
    });

    const regularInput = await screen.findByLabelText(/giá ghế thường/i);
    await waitFor(() => {
      expect(regularInput).toHaveValue(80000);
    });
    await user.clear(regularInput);
    await user.type(regularInput, "95000");

    const submitBtn = screen.getByRole("button", { name: /lưu bảng giá/i });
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
});

describe("Admin editor identity and pending changes", () => {
  const id = "abcdefab-1111-4111-8111-111111111111";
  it("blocks replay across cluster UUID casing after reload and reconciles the stored row", async () => {
    const user = userEvent.setup(),
      posts = [];
    const props = {
      initialEntries: ["/admin/prices/new"],
      requestAuthorized: async (path, options) => {
        if (options?.method === "POST") {
          posts.push(options.body);
          throw new ApiError({
            status: 500,
            code: "INTERNAL_ERROR",
            message: "lost",
          });
        }
        if (path.startsWith("/admin/price-tables?") && posts.length)
          return {
            items: [
              {
                ...posts[0],
                id: TABLE_1,
                criteria: { ...posts[0].criteria, cinemaClusterId: id },
                conflictingTableIds: [],
              },
            ],
            page: 1,
            pageSize: 100,
            totalItems: 1,
          };
        return { items: [], page: 1, pageSize: 20, totalItems: 0 };
      },
    };
    async function submit(uuid) {
      await user.type(
        await screen.findByLabelText(/tên bảng giá/i),
        "Test UUID",
      );
      await user.type(screen.getByLabelText(/cụm rạp áp dụng/i), uuid);
      await user.click(screen.getByRole("button", { name: /lưu bảng giá/i }));
      await screen.findByRole("button", { name: /tạo bảng giá khác/i });
    }
    renderAdminRoute(props);
    await submit(id.toUpperCase());
    cleanup();
    renderAdminRoute(props);
    await user.click(
      await screen.findByRole("button", { name: /tạo bảng giá khác/i }),
    );
    await submit(id);
    expect(posts).toHaveLength(1);
    await user.click(
      screen.getByRole("button", { name: /kiểm tra trạng thái trên máy chủ/i }),
    );
    expect(
      await screen.findByRole("link", { name: /mở bản ghi đã tồn tại/i }),
    ).toHaveAttribute("href", "/admin/prices/" + TABLE_1 + "/edit");
  });
  it.each([
    ["combos", /tên combo/i, /lưu combo/i, /tạo combo khác/i],
    ["prices", /tên bảng giá/i, /lưu bảng giá/i, /tạo bảng giá khác/i],
  ])(
    "protects %s fields during submission and recovery",
    async (kind, label, save, other) => {
      const user = userEvent.setup();
      const rejectRequest = vi.fn();
      const request = new Promise((_, reject) => {
        rejectRequest.mockImplementationOnce(reject);
      });
      renderAdminRoute({
        initialEntries: ["/admin/" + kind + "/new"],
        requestAuthorized: async (path, options) => {
          if (options?.method === "POST") return request;
          return { items: [], page: 1, pageSize: 20, totalItems: 0 };
        },
      });
      const name = await screen.findByLabelText(label);
      await user.type(name, "First");
      await user.click(screen.getByRole("button", { name: save }));
      const fields = Array.from(
        name.closest("form").querySelectorAll("input,select,textarea"),
      );
      const isLocked = (field) =>
        field.matches(":disabled") ||
        (field.type !== "checkbox" && field.readOnly === true);
      const lockedWhileSaving = fields.every(isLocked);
      rejectRequest(
        new ApiError({ status: 500, code: "INTERNAL_ERROR", message: "lost" }),
      );
      const start = await screen.findByRole("button", { name: other });
      expect(lockedWhileSaving).toBe(true);
      for (const field of fields) expect(isLocked(field)).toBe(true);
      await user.type(name, " changed");
      expect(name).toHaveValue("First");
      await user.click(start);
      for (const field of fields) expect(isLocked(field)).toBeFalsy();
      expect(name).toHaveValue("");
      await user.type(name, "Next");
      expect(name).toHaveValue("Next");
    },
  );
  it.each(["combos", "prices"])(
    "loads and updates %s through an uppercase UUID route",
    async (kind) => {
      const user = userEvent.setup();
      const row = {
        id,
        name: "Standard",
        criteria: {
          cinemaClusterId: null,
          format: "2d",
          dayType: "weekday",
          timeSlot: null,
          validFrom: null,
          validTo: null,
        },
        priority: 10,
        regularPriceVnd: 80000,
        vipPriceVnd: 100000,
        couplePriceVnd: 150000,
        active: true,
        conflictingTableIds: [],
      };
      const combo = {
        id,
        name: "Standard",
        unitPriceVnd: 90000,
        description: null,
        status: "active",
      };
      const record = kind === "prices" ? row : combo;
      const paths = [];
      renderAdminRoute({
        initialEntries: ["/admin/" + kind + "/" + id.toUpperCase() + "/edit"],
        requestAuthorized: async (path, options) => {
          if (!path.toLowerCase().endsWith(id))
            return { items: [], page: 1, pageSize: 20, totalItems: 0 };
          paths.push(path);
          return { ...record, ...options?.body };
        },
      });
      const field = await screen.findByLabelText(
        kind === "prices" ? /tên bảng giá/i : /tên combo/i,
      );
      await waitFor(() => expect(field).toHaveValue("Standard"));
      await user.type(field, " 2");
      await user.click(
        screen.getByRole("button", {
          name: kind === "prices" ? /lưu bảng giá/i : /lưu combo/i,
        }),
      );
      await waitFor(() => expect(paths.length).toBeGreaterThanOrEqual(2));
      expect(paths.every((path) => path.endsWith(id))).toBe(true);
      expect(field).toHaveValue("Standard 2");
    },
  );
});

describe("Pricing consistency (#57)", () => {
  const current = {
    id: TABLE_1,
    name: "Weekend evenings",
    criteria: {
      cinemaClusterId: null,
      format: null,
      dayType: "weekend",
      timeSlot: "evening",
      validFrom: null,
      validTo: null,
    },
    priority: 10,
    regularPriceVnd: 90000,
    vipPriceVnd: 120000,
    couplePriceVnd: 170000,
    active: true,
    conflictingTableIds: [],
  };
  const path = "/admin/prices/" + TABLE_1 + "/edit";
  /** @param {object & {value: object, write?: Function}} server @param {import("react-router").InitialEntry[]} [entries] */
  function mount(server, entries = [path]) {
    return renderAdminRoute({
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
    const input = await screen.findByLabelText(/tên bảng giá/i);
    await user.type(input, "A");
    server.value = { ...current, active: false, regularPriceVnd: 123000 };
    await user.click(screen.getByRole("button", { name: /lưu bảng giá/i }));
    await waitFor(() => expect(server.write).toHaveBeenCalled());
    expect(server.write).toHaveBeenCalledWith({ name: current.name + "A" });
  });
  it("R1 blocks a conflicting rename", async () => {
    const server = { value: current, write: vi.fn(() => server.value) };
    mount(server);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/tên bảng giá/i), "A");
    server.value = { ...current, name: "Peer" };
    await user.click(screen.getByRole("button", { name: /lưu bảng giá/i }));
    expect(await screen.findByText(/dữ liệu đã thay đổi/i)).toBeVisible();
    expect(server.write).not.toHaveBeenCalled();
  });
  it("R2 ignores old bypass flags on history entries", async () => {
    const { router } = mount({ value: current }, [
      { pathname: "/admin/prices", state: { bypassUnsavedGuard: true } },
      path,
    ]);
    await userEvent.type(await screen.findByLabelText(/tên bảng giá/i), "A");
    await router.navigate(-1);
    expect(await screen.findByRole("dialog")).toBeVisible();
  });
  it("R2 protects drafts when moving forward to a saved entry", async () => {
    const { router } = mount({ value: current });
    await screen.findByLabelText(/tên bảng giá/i);
    await router.navigate("/admin/prices/new", {
      state: { bypassUnsavedGuard: true },
    });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/admin/prices/new"),
    );
    await waitFor(() =>
      expect(screen.getByLabelText(/tên bảng giá/i)).toHaveValue(""),
    );
    await router.navigate(-1);
    const input = await screen.findByDisplayValue(current.name);
    await userEvent.type(input, "A");
    expect(input).toHaveValue(current.name + "A");
    await router.navigate(1);
    expect(await screen.findByRole("dialog")).toBeVisible();
  });
  it("R5 replaces a vanished last page and preserves filters", async () => {
    const { router } = renderAdminRoute({
      initialEntries: ["/admin/prices?q=demo&active=true&page=3"],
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
    expect(router.state.location.search).toContain("active=true");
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
      const input = await screen.findByLabelText(/tên bảng giá/i);
      const save = screen.getByRole("button", { name: /lưu bảng giá/i });
      await user.type(input, " draft");
      const patch =
        field === "name" ? { name: "Peer" } : { regularPriceVnd: 105000 };
      localStorage.setItem(
        `pricing:pending-create:${ADMIN_STATE.user.id}:patch:${current.id}`,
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

  it("R6 preserves atomic criteria conflicts across reconciliation", async () => {
    const user = userEvent.setup();
    const server = { value: current, write: vi.fn() };
    mount(server);
    const format = await screen.findByLabelText(/định dạng chiếu/i);
    await user.selectOptions(format, "2d");
    const patch = { criteria: { ...current.criteria, dayType: "weekday" } };
    localStorage.setItem(
      `pricing:pending-create:${ADMIN_STATE.user.id}:patch:${current.id}`,
      JSON.stringify({ token: "peer", patch }),
    );
    server.value = { ...current, ...patch };
    const save = screen.getByRole("button", { name: /lưu bảng giá/i });
    await user.click(save);
    await user.click(
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái trên máy chủ/i,
      }),
    );
    await screen.findByText(/đã tải lại dữ liệu mới nhất/i);
    expect(format).toHaveValue("2d");
    await user.click(save);
    expect(await screen.findByText(/dữ liệu đã thay đổi/i)).toBeVisible();
    expect(server.write).not.toHaveBeenCalled();
  });

  it("R6 keeps a draft while reconciling another tab without leaving", async () => {
    const user = userEvent.setup();
    const server = { value: current, write: vi.fn() };
    mount(server);
    const input = await screen.findByLabelText(/tên bảng giá/i);
    await user.type(input, " draft");
    const patch = { regularPriceVnd: 105000 };
    localStorage.setItem(
      `pricing:pending-create:${ADMIN_STATE.user.id}:patch:${current.id}`,
      JSON.stringify({ token: "peer", patch }),
    );
    server.value = { ...current, ...patch };
    await user.click(screen.getByRole("button", { name: /lưu bảng giá/i }));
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
    await user.type(await screen.findByLabelText(/tên bảng giá/i), "A");
    await user.click(screen.getByRole("button", { name: /lưu bảng giá/i }));
    await waitFor(() => expect(server.write).toHaveBeenCalled());
    view.unmount();
    sessionStorage.clear();
    mount(server);
    await screen.findByLabelText(/tên bảng giá/i);
    expect(
      screen.getByRole("button", { name: /lưu bảng giá/i }),
    ).toBeDisabled();
    const verify = () =>
      user.click(
        screen.getByRole("button", {
          name: /kiểm tra trạng thái trên máy chủ/i,
        }),
      );
    await verify();
    expect(await screen.findByText(/chưa khớp với yêu cầu/i)).toBeVisible();
    expect(
      screen.getByRole("button", { name: /lưu bảng giá/i }),
    ).toBeDisabled();
    server.value = { ...current, name: current.name + "A" };
    await verify();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /lưu bảng giá/i }),
      ).toBeEnabled(),
    );
    expect(server.write).toHaveBeenCalledTimes(1);
  });
});

describe("Preview and recovery consistency (#57)", () => {
  it.each(["resolved", "ambiguous", "same-page"])(
    "R4 displays only data from the preview response (%s)",
    async (mode) => {
      const old = {
        id: TABLE_1,
        name: "Filtered table",
        criteria: {
          cinemaClusterId: null,
          format: "2d",
          dayType: null,
          timeSlot: null,
          validFrom: null,
          validTo: null,
        },
        priority: 1,
        regularPriceVnd: 75000,
        vipPriceVnd: 90000,
        couplePriceVnd: 140000,
        active: true,
        conflictingTableIds: [],
      };
      const others = Array.from({ length: 100 }, (_, i) => ({
        ...old,
        id: "00000000-0000-4000-8000-" + String(1000 + i).padStart(12),
        name: "Other " + i,
        criteria: { ...old.criteria, format: "3d" },
        priority: 2,
      }));
      const requestAuthorized = vi.fn(async (path) => {
        if (path.includes("previewShowtimeId=")) {
          const included = mode === "same-page";
          return {
            items: included
              ? [{ ...old, name: "Fresh price", regularPriceVnd: 82000 }]
              : others,
            page: 1,
            pageSize: 100,
            totalItems: included ? 1 : mode === "ambiguous" ? 102 : 101,
            resolution:
              mode === "ambiguous"
                ? { status: "ambiguous", tableIds: [TABLE_1, TABLE_2] }
                : { status: "resolved", tableIds: [TABLE_1] },
          };
        }
        if (path.startsWith("/admin/price-tables"))
          return {
            items: [old],
            page: 1,
            pageSize: 20,
            totalItems: 1,
            resolution: null,
          };
        return { items: [], page: 1, pageSize: 100, totalItems: 0 };
      });
      renderAdminRoute({
        initialEntries: [
          "/admin/prices?q=Filtered&previewShowtimeId=" + SHOWTIME_1,
        ],
        requestAuthorized,
      });
      await within(await screen.findByRole("table")).findByText(
        "Filtered table",
      );
      const label =
        mode === "ambiguous"
          ? /bảng giá xung đột #1/i
          : mode === "resolved"
            ? /xem bảng giá áp dụng/i
            : /fresh price/i;
      const link = await screen.findByRole("link", { name: label });
      expect(link).toHaveAttribute(
        "href",
        "/admin/prices/" + TABLE_1 + "/edit",
      );
      if (mode === "same-page")
        expect(await screen.findByText(/82\.000/)).toBeVisible();
      else expect(screen.getAllByText(/75\.000/)).toHaveLength(1);
    },
  );
  it.each([
    [
      "prices",
      "pending-create",
      /tên bảng giá/i,
      /lưu bảng giá/i,
      /tạo bảng giá khác/i,
    ],
    ["combos", "pending-combo", /tên combo/i, /lưu combo/i, /tạo combo khác/i],
  ])(
    "R6 protects earlier tab creates alongside newer browser attempts on %s",
    async (route, scope, label, save, other) => {
      const key = "pricing:" + scope + ":" + ADMIN_STATE.user.id;
      const user = userEvent.setup();
      const posts = [];
      const props = {
        initialEntries: ["/admin/" + route + "/new"],
        requestAuthorized: async (_url, opts) => {
          if (opts?.method === "POST") {
            posts.push(opts.body.name);
            throw new ApiError({
              status: 500,
              code: "INTERNAL_ERROR",
              message: "Lost response",
            });
          }
          return { items: [], totalItems: 0 };
        },
      };
      renderAdminRoute(props);
      await user.type(await screen.findByLabelText(label), "Pending Old");
      await user.click(screen.getByRole("button", { name: save }));
      await screen.findByRole("button", { name: other });
      cleanup();
      const [old] = JSON.parse(localStorage.getItem(key));
      sessionStorage.setItem(key, JSON.stringify(old));
      localStorage.setItem(
        key,
        JSON.stringify([{ ...old, name: "Other Pending" }]),
      );
      renderAdminRoute(props);
      expect(await screen.findByLabelText(label)).toHaveValue("Other Pending");
      await user.click(screen.getByRole("button", { name: other }));
      await user.type(screen.getByLabelText(label), "Pending Old");
      await user.click(screen.getByRole("button", { name: save }));
      await screen.findByRole("button", {
        name: /kiểm tra trạng thái trên máy chủ/i,
      });
      expect(posts).toEqual(["Pending Old"]);
      expect(sessionStorage.getItem(key)).toBeNull();
      cleanup();
      sessionStorage.clear();
      renderAdminRoute(props);
      await user.click(await screen.findByRole("button", { name: other }));
      await user.type(screen.getByLabelText(label), "Pending Old");
      await user.click(screen.getByRole("button", { name: save }));
      expect(posts).toEqual(["Pending Old"]);
    },
  );
  it("R6 avoids unsolicited detail GET on lost PATCH and refreshes preview after reconciliation", async () => {
    const user = userEvent.setup();
    let serverTable = {
      id: TABLE_1,
      name: "Weekend evenings",
      criteria: {
        cinemaClusterId: null,
        format: null,
        dayType: "weekend",
        timeSlot: "evening",
        validFrom: null,
        validTo: null,
      },
      priority: 10,
      regularPriceVnd: 90000,
      vipPriceVnd: 120000,
      couplePriceVnd: 170000,
      active: true,
      conflictingTableIds: [],
    };
    let detailReads = 0;
    let previewReads = 0;
    const requestAuthorized = vi.fn(async (url, options) => {
      if (url.startsWith("/admin/cinema-clusters")) {
        return { items: [], page: 1, pageSize: 100, totalItems: 0 };
      }
      if (url.startsWith("/operations/showtimes")) {
        return {
          items: [
            {
              id: SHOWTIME_1,
              movie: { id: "m1", title: "Dune" },
              cinema: { id: CLUSTER_Q1, name: "Q1" },
              room: { id: "r1", name: "Phòng 1" },
              scheduledStart: "2026-12-20T12:00:00Z",
              format: "2d",
            },
          ],
          page: 1,
          pageSize: 50,
          totalItems: 1,
        };
      }
      if (url.includes("previewShowtimeId=")) {
        previewReads += 1;
        return {
          items: [serverTable],
          page: 1,
          pageSize: 100,
          totalItems: 1,
          resolution: { status: "resolved", tableIds: [TABLE_1] },
        };
      }
      if (url === `/admin/price-tables/${TABLE_1}` && options?.method === "PATCH") {
        serverTable = { ...serverTable, ...options.body };
        throw new ApiError({
          status: 500,
          code: "INTERNAL_ERROR",
          message: "Lost PATCH response",
        });
      }
      if (url === `/admin/price-tables/${TABLE_1}`) {
        detailReads += 1;
        return serverTable;
      }
      return { items: [], page: 1, pageSize: 20, totalItems: 0, resolution: null };
    });

    renderAdminRoute({
      initialEntries: [`/admin/prices/${TABLE_1}/edit`],
      requestAuthorized,
    });

    const nameInput = await screen.findByLabelText(/tên bảng giá/i);
    await waitFor(() => expect(nameInput).toHaveValue("Weekend evenings"));
    await user.selectOptions(
      await screen.findByLabelText(/chọn suất chiếu xem trước/i),
      SHOWTIME_1,
    );
    await screen.findByRole("link", { name: "Weekend evenings" });
    expect(previewReads).toBe(1);

    await user.type(nameInput, " Updated");
    await user.click(screen.getByRole("button", { name: /lưu bảng giá/i }));
    await screen.findByText(/chưa xác định được kết quả lưu/i);
    // Initial GET + preflight GET only; lost PATCH must not fire an unsolicited detail GET.
    expect(detailReads).toBe(2);
    expect(previewReads).toBe(1);

    await user.click(
      screen.getByRole("button", { name: /kiểm tra trạng thái trên máy chủ/i }),
    );
    await screen.findByText(/đã tải lại dữ liệu mới nhất/i);
    expect(detailReads).toBe(3);
    await waitFor(() => expect(previewReads).toBe(2));
    expect(
      await screen.findByRole("link", { name: "Weekend evenings Updated" }),
    ).toBeVisible();
  });
});
