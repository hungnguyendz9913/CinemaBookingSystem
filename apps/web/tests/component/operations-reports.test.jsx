import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { ApiError } from "../../src/features/auth/api.js";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { createAppRoutes } from "../../src/routes/router.jsx";

beforeAll(async () => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  // Pre-warm lazy reporting modules so parallel Vitest runs do not pay cold import cost mid-test.
  await Promise.all([
    import("../../src/features/reports/reports-page.jsx"),
    import("../../src/features/reports/reports-chart.jsx"),
  ]);
});

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

const CLUSTER_Q1 = "11111111-1111-4111-8111-111111111111";
const CLUSTER_TD = "22222222-2222-4222-8222-222222222222";
const MOVIE_1 = "cccc1111-1111-4111-8111-111111111111";
const MOVIE_2 = "cccc2222-2222-4222-8222-222222222222";

const MANAGER_STATE = {
  status: /** @type {const} */ ("authenticated"),
  accessToken: "manager-jwt",
  expiresAt: Date.now() + 900_000,
  user: {
    id: "aaaa3333-3333-4333-8333-333333333333",
    email: "manager.q1@cinema.local",
    fullName: "Lê Quản Lý Q1",
    role: ROLES.MANAGER,
    cinemaClusterId: CLUSTER_Q1,
  },
  lastReason: null,
  refreshBlocked: false,
};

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

const optionPage = (items) => ({
  items,
  page: 1,
  pageSize: 20,
  totalItems: items.length,
});
const MANAGER_OPTIONS = {
  scope: {
    role: "manager",
    isSystemWide: false,
    cinema: { id: CLUSTER_Q1, name: "Cinema Quận 1", status: "active" },
  },
  cinemas: optionPage([
    { id: CLUSTER_Q1, name: "Cinema Quận 1", status: "active" },
  ]),
  movies: optionPage([
    { id: MOVIE_1, title: "Dòng Sông Ký Ức", status: "active" },
    { id: MOVIE_2, title: "Biệt Đội Ánh Sáng", status: "archived" },
  ]),
};

const ADMIN_OPTIONS = {
  scope: { role: "admin", isSystemWide: true, cinema: null },
  cinemas: optionPage([
    { id: CLUSTER_Q1, name: "Cinema Quận 1", status: "active" },
    { id: CLUSTER_TD, name: "Cinema Thủ Đức", status: "active" },
  ]),
  movies: optionPage([
    { id: MOVIE_1, title: "Dòng Sông Ký Ức", status: "active" },
    { id: MOVIE_2, title: "Biệt Đội Ánh Sáng", status: "active" },
  ]),
};

const MANAGER_FILTERS = {
  dateFrom: "2026-12-01",
  dateTo: "2026-12-20",
  timezone: "Asia/Ho_Chi_Minh",
  movieId: null,
  cinemaId: CLUSTER_Q1,
  groupBy: "movie",
};
const ADMIN_FILTERS = {
  ...MANAGER_FILTERS,
  cinemaId: null,
  groupBy: "cinema_movie",
};
const TD_SCOPE = {
  ...ADMIN_OPTIONS.scope,
  cinema: ADMIN_OPTIONS.cinemas.items[1],
};

const Q1_MOVIE_1 = {
  showtimeCount: 2,
  grossRevenueVnd: 495_000,
  completedRefundsVnd: 100_000,
  pendingRefundsVnd: 0,
  netRevenueVnd: 395_000,
  netTicketsSold: 3,
  bookedPhysicalSeats: 4,
  sellablePhysicalSeats: 20,
  occupancyPercent: 20,
};
const Q1_MOVIE_2 = {
  showtimeCount: 1,
  grossRevenueVnd: 435_000,
  completedRefundsVnd: 0,
  pendingRefundsVnd: 95_000,
  netRevenueVnd: 435_000,
  netTicketsSold: 2,
  bookedPhysicalSeats: 3,
  sellablePhysicalSeats: 10,
  occupancyPercent: 30,
};
const TD_MOVIE_1 = {
  showtimeCount: 1,
  grossRevenueVnd: 250_000,
  completedRefundsVnd: 0,
  pendingRefundsVnd: 0,
  netRevenueVnd: 250_000,
  netTicketsSold: 3,
  bookedPhysicalSeats: 3,
  sellablePhysicalSeats: 10,
  occupancyPercent: 30,
};

function movieRow(movie, metrics, cinema = null) {
  return {
    key: cinema ? `${cinema.id}:${movie.id}` : movie.id,
    label: cinema ? `${cinema.name} — ${movie.title}` : movie.title,
    date: null,
    movie,
    cinema,
    ...metrics,
  };
}

function makeManagerReport(overrides = {}) {
  return {
    filters: { ...MANAGER_FILTERS },
    scope: MANAGER_OPTIONS.scope,
    totals: {
      showtimeCount: 3,
      grossRevenueVnd: 930_000,
      completedRefundsVnd: 100_000,
      pendingRefundsVnd: 95_000,
      netRevenueVnd: 830_000,
      netTicketsSold: 5,
      bookedPhysicalSeats: 7,
      sellablePhysicalSeats: 30,
      occupancyPercent: 23.33,
    },
    breakdown: optionPage([
      movieRow(MANAGER_OPTIONS.movies.items[0], Q1_MOVIE_1),
      movieRow(MANAGER_OPTIONS.movies.items[1], Q1_MOVIE_2),
    ]),
    ...overrides,
  };
}

function makeAdminReport(overrides = {}) {
  const movie = ADMIN_OPTIONS.movies.items[0];
  return {
    filters: { ...ADMIN_FILTERS },
    scope: ADMIN_OPTIONS.scope,
    totals: {
      showtimeCount: 4,
      grossRevenueVnd: 1_180_000,
      completedRefundsVnd: 100_000,
      pendingRefundsVnd: 95_000,
      netRevenueVnd: 1_080_000,
      netTicketsSold: 8,
      bookedPhysicalSeats: 10,
      sellablePhysicalSeats: 40,
      occupancyPercent: 25,
    },
    breakdown: optionPage([
      movieRow(movie, Q1_MOVIE_1, ADMIN_OPTIONS.cinemas.items[0]),
      movieRow(movie, TD_MOVIE_1, TD_SCOPE.cinema),
    ]),
    ...overrides,
  };
}

function managerRequest(overrides = {}) {
  return vi.fn(async (path) => {
    if (path.startsWith("/operations/reports/options")) return MANAGER_OPTIONS;
    if (path.startsWith("/operations/reports"))
      return makeManagerReport(overrides);
    throw new Error(`Unexpected path: ${path}`);
  });
}

/**
 * @param {{
 *   initialState?: any,
 *   initialEntries?: string[],
 *   gcTime?: number,
 *   requestAuthorized: (...args: any[]) => Promise<any>,
 * }} options
 */
function renderReportsRoute({
  initialState = MANAGER_STATE,
  initialEntries = [
    "/operations/reports?dateFrom=2026-12-01&dateTo=2026-12-20",
  ],
  gcTime,
  requestAuthorized,
}) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        ...(typeof gcTime === "number" ? { gcTime } : {}),
      },
      mutations: { retry: false },
    },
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
        initialState={initialState}
        authApi={mockApi}
        skipBootstrap={true}
      >
        <RouterProvider router={router} />
      </AuthSessionProvider>
    </QueryClientProvider>,
  );

  return { ...view, router, queryClient, mockApi };
}

const STALE_OPTIONS = /bộ lọc có thể đã cũ/i;

function pagedMovies() {
  return [
    { id: MOVIE_1, title: "Phim 1", status: "active" },
    { id: MOVIE_2, title: "Phim 20", status: "active" },
  ];
}

function renderPagedOptions(movies = MANAGER_OPTIONS.movies.items, gcTime) {
  const user = userEvent.setup();
  let failingPage;
  let blockedPage;
  let pendingSignal;
  const requestAuthorized = vi.fn(async (path, { signal }) => {
    if (path.includes("/operations/showtimes")) return optionPage([]);
    if (!path.includes("/options")) return makeManagerReport();
    const page = Number(
      new URL(path, "http://localhost").searchParams.get("page") ?? 1,
    );
    if (page === failingPage) {
      throw new ApiError({
        status: 500,
        code: ERROR_CODES.INTERNAL_ERROR,
        message: `Page ${page} refresh failed`,
        requestId: `stale-page-${page}`,
      });
    }
    if (page === blockedPage) {
      blockedPage = undefined;
      pendingSignal = signal;
      return new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      });
    }
    return {
      ...MANAGER_OPTIONS,
      cinemas: {
        ...MANAGER_OPTIONS.cinemas,
        page,
        items: page === 1 ? MANAGER_OPTIONS.cinemas.items : [],
      },
      movies: {
        items: movies.slice(page - 1, page),
        page,
        pageSize: 1,
        totalItems: movies.length,
      },
    };
  });
  const { queryClient, router } = renderReportsRoute({
    requestAuthorized,
    gcTime,
  });
  const more = () =>
    screen.findByRole("button", { name: /Tải thêm lựa chọn/i });
  const retry = () =>
    user.click(screen.getByRole("button", { name: /Thử lại tải bộ lọc/i }));

  return {
    router,
    queryClient,
    more,
    async loadMore(name, button = undefined) {
      await user.click(button ?? (await more()));
      await screen.findByRole("option", { name });
    },
    async failRefresh(page) {
      failingPage = page;
      await act(async () => {
        await queryClient.invalidateQueries({
          queryKey: ["operations-reports-options"],
        });
      });
      expect(await screen.findByText(STALE_OPTIONS)).toBeVisible();
    },
    async retryUntilBlocked(page) {
      failingPage = undefined;
      blockedPage = page;
      await retry();
      await waitFor(() => expect(pendingSignal?.aborted).toBe(false));
      return pendingSignal;
    },
    async retrySuccessfully() {
      failingPage = undefined;
      await retry();
      await waitFor(() => {
        expect(screen.queryByText(STALE_OPTIONS)).not.toBeInTheDocument();
      });
    },
  };
}

describe("SCR-OPS-07 Business Reports & Statistics UI (/operations/reports)", () => {
  it("renders Manager scoped heading, locked cluster field, BR-94..BR-97 KPIs, definition banner, chart and accessible table", async () => {
    const requestAuthorized = managerRequest();
    renderReportsRoute({ requestAuthorized });

    expect(
      await screen.findByRole("heading", {
        name: /Báo cáo thống kê — Cinema Quận 1/i,
      }),
    ).toBeInTheDocument();

    // Locked cluster control (no cross-cluster selector)
    const lockedCluster = screen.getByLabelText("Cụm rạp");
    expect(lockedCluster).toBeDisabled();
    expect(lockedCluster).toHaveValue("Cinema Quận 1 (Phạm vi Manager)");

    // Manager tabs exclude cross-cluster comparison
    expect(screen.getByRole("tab", { name: "Theo phim" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      screen.getByRole("tab", { name: "Theo ngày chiếu" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Theo cụm rạp" })).toBeNull();

    // Scope banner + DEC-08 definitions
    expect(
      screen.getByText(/Phạm vi thống kê:.*01\/12\/2026 – 20\/12\/2026/),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/1 ghế đôi = 1 vé/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/2 ghế vật lý/i).length).toBeGreaterThan(0);

    // All 6 BR-95..BR-97 metrics rendered
    expect(screen.getByText("Doanh thu thuần")).toBeInTheDocument();
    expect(screen.getByTestId("kpi-net-revenue-value")).toHaveTextContent(
      "830.000 ₫",
    );
    expect(screen.getByTestId("kpi-net-tickets-value")).toHaveTextContent(
      "5 vé",
    );
    expect(screen.getByTestId("kpi-occupancy-value")).toHaveTextContent(
      "23,33%",
    );
    expect(screen.getByTestId("kpi-gross-revenue-value")).toHaveTextContent(
      "930.000 ₫",
    );
    expect(screen.getByTestId("kpi-completed-refunds-value")).toHaveTextContent(
      "100.000 ₫",
    );
    expect(screen.getByTestId("kpi-pending-refunds-value")).toHaveTextContent(
      "95.000 ₫",
    );

    // Equivalent accessible breakdown table (`UI-04`)
    const table = screen.getByRole("table");
    expect(within(table).getByText("Dòng Sông Ký Ức")).toBeInTheDocument();
    expect(within(table).getByText("Biệt Đội Ánh Sáng")).toBeInTheDocument();
    expect(within(table).getByText("Đã lưu trữ")).toBeInTheDocument();
  });

  it("renders Admin system-wide controls, cluster filter, 4 dimension tabs, and multi-cluster breakdown table", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn(async (path) => {
      if (path.startsWith("/operations/reports/options")) return ADMIN_OPTIONS;
      if (path.includes(`cinemaId=${CLUSTER_TD}`)) {
        return makeAdminReport({
          filters: { ...ADMIN_FILTERS, cinemaId: CLUSTER_TD },
          scope: TD_SCOPE,
          totals: TD_MOVIE_1,
          breakdown: optionPage([makeAdminReport().breakdown.items[1]]),
        });
      }
      return makeAdminReport();
    });

    renderReportsRoute({
      initialState: ADMIN_STATE,
      requestAuthorized,
    });

    expect(
      await screen.findByRole("heading", {
        name: /Báo cáo thống kê — Toàn hệ thống/i,
      }),
    ).toBeInTheDocument();

    const cinemaSelect = screen.getByLabelText("Cụm rạp");
    expect(cinemaSelect).toBeEnabled();
    expect(
      await screen.findByRole("tab", { name: "Cụm rạp & phim" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByRole("tab", { name: "Theo cụm rạp" }),
    ).toBeInTheDocument();
    await within(cinemaSelect).findByRole("option", {
      name: "Cinema Thủ Đức",
    });

    await user.selectOptions(cinemaSelect, CLUSTER_TD);
    await user.click(screen.getByRole("button", { name: /Áp dụng/i }));

    await waitFor(() => {
      expect(screen.getByTestId("kpi-net-revenue-value")).toHaveTextContent(
        "250.000 ₫",
      );
    });
    expect(requestAuthorized).toHaveBeenCalledWith(
      expect.stringContaining(`cinemaId=${CLUSTER_TD}`),
      expect.anything(),
      "admin-jwt",
    );
  });

  it("keeps previous figures paired with previous filter labels under aria-busy during REPORT-01 recalculation", async () => {
    const user = userEvent.setup();
    /** @type {((value: any) => void) | null} */
    let resolveNext = null;
    let callCount = 0;

    const requestAuthorized = vi.fn(async (path) => {
      if (path.startsWith("/operations/reports/options"))
        return MANAGER_OPTIONS;
      callCount += 1;
      if (callCount === 1) {
        return makeManagerReport();
      }
      return new Promise((resolve) => {
        resolveNext = resolve;
      });
    });

    renderReportsRoute({ requestAuthorized });
    expect(await screen.findByText("830.000 ₫")).toBeInTheDocument();

    const dateFromInput = screen.getByLabelText("Từ ngày");
    await user.clear(dateFromInput);
    await user.type(dateFromInput, "2026-12-10");
    await user.click(screen.getByRole("button", { name: /Áp dụng/i }));

    await waitFor(() => {
      expect(screen.getByText(/Đang cập nhật báo cáo/i)).toBeInTheDocument();
    });

    // Previous data (830.000 ₫) MUST stay paired with old label (01/12/2026 – 20/12/2026), NOT 10/12/2026!
    const metricsRegion = screen.getByTestId("report-results-region");
    expect(metricsRegion).toHaveAttribute("aria-busy", "true");
    expect(
      screen.getByText(/Phạm vi thống kê:.*01\/12\/2026 – 20\/12\/2026/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Phạm vi thống kê:.*10\/12\/2026 – 20\/12\/2026/),
    ).toBeNull();

    resolveNext?.(
      makeManagerReport({
        filters: { ...MANAGER_FILTERS, dateFrom: "2026-12-10" },
        totals: {
          showtimeCount: 1,
          grossRevenueVnd: 120_000,
          completedRefundsVnd: 0,
          pendingRefundsVnd: 0,
          netRevenueVnd: 120_000,
          netTicketsSold: 1,
          bookedPhysicalSeats: 1,
          sellablePhysicalSeats: 10,
          occupancyPercent: 10,
        },
      }),
    );

    await waitFor(() => {
      expect(screen.getByTestId("kpi-net-revenue-value")).toHaveTextContent(
        "120.000 ₫",
      );
    });
    expect(
      screen.getByText(/Phạm vi thống kê:.*10\/12\/2026 – 20\/12\/2026/),
    ).toBeInTheDocument();
  });

  it("distinguishes REPORT-03 zero capacity ('—' + empty card) from positive capacity with zero bookings ('0%')", async () => {
    const empty = {
      showtimeCount: 0,
      grossRevenueVnd: 0,
      completedRefundsVnd: 0,
      pendingRefundsVnd: 0,
      netRevenueVnd: 0,
      netTicketsSold: 0,
      bookedPhysicalSeats: 0,
      sellablePhysicalSeats: 0,
      occupancyPercent: null,
    };
    const emptyRequest = managerRequest({
      totals: empty,
      breakdown: optionPage([]),
    });
    const first = renderReportsRoute({ requestAuthorized: emptyRequest });
    expect(
      await screen.findByText("Không có dữ liệu thống kê phù hợp"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("kpi-occupancy-value")).toHaveTextContent("—");
    expect(
      screen.getByRole("button", { name: "Đặt lại bộ lọc" }),
    ).toBeInTheDocument();
    first.unmount();

    const zeroSales = {
      ...empty,
      showtimeCount: 1,
      sellablePhysicalSeats: 20,
      occupancyPercent: 0,
    };
    const zeroSalesRequest = managerRequest({
      totals: zeroSales,
      breakdown: optionPage([
        movieRow(MANAGER_OPTIONS.movies.items[0], zeroSales),
      ]),
    });
    renderReportsRoute({ requestAuthorized: zeroSalesRequest });
    await waitFor(() => {
      expect(screen.getByTestId("kpi-occupancy-value")).toHaveTextContent("0%");
    });
    expect(screen.queryByText("Không có dữ liệu thống kê phù hợp")).toBeNull();
  });

  it("blocks reversed date range inline (REPORT-04) without firing API request", async () => {
    const user = userEvent.setup();
    const requestAuthorized = managerRequest();

    renderReportsRoute({ requestAuthorized });
    expect(await screen.findByText("830.000 ₫")).toBeInTheDocument();
    const callsBefore = requestAuthorized.mock.calls.length;

    const dateFromInput = screen.getByLabelText("Từ ngày");
    const dateToInput = screen.getByLabelText("Đến ngày");
    await user.clear(dateFromInput);
    await user.type(dateFromInput, "2026-12-20");
    await user.clear(dateToInput);
    await user.type(dateToInput, "2026-12-01");
    await user.click(screen.getByRole("button", { name: /Áp dụng/i }));

    expect(
      await screen.findByText(
        "Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu",
      ),
    ).toBeInTheDocument();
    expect(dateToInput).toHaveAttribute("aria-invalid", "true");
    expect(requestAuthorized.mock.calls.length).toBe(callsBefore);
  });

  it("renders retryable REPORT-04 error card on 500 without fabricating zeros, and recovers on retry", async () => {
    const user = userEvent.setup();
    let shouldFail = true;

    const requestAuthorized = vi.fn(async (path) => {
      if (path.startsWith("/operations/reports/options"))
        return MANAGER_OPTIONS;
      if (shouldFail) {
        throw new ApiError({
          status: 500,
          code: ERROR_CODES.INTERNAL_ERROR,
          message: "Internal error",
          requestId: "req-report-500",
        });
      }
      return makeManagerReport();
    });

    renderReportsRoute({ requestAuthorized });

    expect(
      await screen.findByText("Không thể tải dữ liệu báo cáo"),
    ).toBeInTheDocument();
    expect(screen.getByText(/req-report-500/)).toBeInTheDocument();
    // Never substitute fabricated zero KPIs when API fails
    expect(screen.queryByTestId("kpi-net-revenue-value")).toBeNull();

    shouldFail = false;
    await user.click(screen.getByRole("button", { name: /Thử lại/i }));

    expect(await screen.findByText("830.000 ₫")).toBeInTheDocument();
  });

  it("recovers safely when Manager opens a URL containing a foreign cinemaId (404 RESOURCE_NOT_FOUND)", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn(async (path) => {
      if (path.includes(`cinemaId=${CLUSTER_TD}`)) {
        throw new ApiError({
          status: 404,
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: "Resource not found",
        });
      }
      if (path.startsWith("/operations/reports/options"))
        return MANAGER_OPTIONS;
      return makeManagerReport();
    });

    renderReportsRoute({
      initialEntries: [
        `/operations/reports?dateFrom=2026-12-01&dateTo=2026-12-20&cinemaId=${CLUSTER_TD}`,
      ],
      requestAuthorized,
    });

    expect(
      await screen.findByText(/Không thể truy cập phạm vi báo cáo này/i),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: /Đặt lại về phạm vi được phép/i }),
    );
    expect(await screen.findByText("830.000 ₫")).toBeInTheDocument();
  });

  it("clears cached report queries immediately on sign-out (SEC-02, SEC-08)", async () => {
    const user = userEvent.setup();
    const requestAuthorized = managerRequest();

    const { queryClient } = renderReportsRoute({ requestAuthorized });
    expect(await screen.findByText("830.000 ₫")).toBeInTheDocument();
    expect(queryClient.getQueryCache().getAll().length).toBeGreaterThan(0);

    const logoutButtons = screen.getAllByRole("button", { name: /Đăng xuất/i });
    await user.click(logoutButtons[0]);

    await waitFor(() => {
      expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    });
  });

  it("restores draft date inputs from URL when navigating Back after applying filters", async () => {
    const user = userEvent.setup();
    const requestAuthorized = managerRequest();

    const { router } = renderReportsRoute({ requestAuthorized });
    await screen.findByTestId("kpi-net-revenue-value");

    const dateFromInput = screen.getByLabelText("Từ ngày");
    await user.clear(dateFromInput);
    await user.type(dateFromInput, "2026-12-10");
    await user.click(screen.getByRole("button", { name: /Áp dụng/i }));

    await waitFor(() => {
      expect(router.state.location.search).toContain("dateFrom=2026-12-10");
    });

    await router.navigate(-1);

    await waitFor(() => {
      expect(router.state.location.search).toContain("dateFrom=2026-12-01");
    });
    await waitFor(() => {
      expect(
        /** @type {HTMLInputElement} */ (screen.getByLabelText("Từ ngày"))
          .value,
      ).toBe("2026-12-01");
    });
  });

  it("displays retryable alert when OPS-13 filter options fail and recovers options on retry", async () => {
    const user = userEvent.setup();
    let failOptions = true;
    const requestAuthorized = vi.fn(async (path) => {
      if (path.includes("/operations/reports/options")) {
        if (failOptions) {
          throw new ApiError({
            status: 500,
            code: ERROR_CODES.INTERNAL_ERROR,
            message: "Options unavailable",
            requestId: "req-opt-500",
          });
        }
        return MANAGER_OPTIONS;
      }
      return makeManagerReport();
    });

    renderReportsRoute({ requestAuthorized });
    await screen.findByTestId("kpi-net-revenue-value");

    expect(
      await screen.findByText(
        /Không thể tải danh sách bộ lọc cụm rạp và phim/i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/req-opt-500/)).toBeInTheDocument();

    const retryOptionsBtn = screen.getByRole("button", { name: /thử lại/i });
    expect(retryOptionsBtn).toBeEnabled();

    failOptions = false;
    await user.click(retryOptionsBtn);

    await waitFor(() => {
      expect(
        screen.queryByText(/Không thể tải danh sách bộ lọc cụm rạp và phim/i),
      ).toBeNull();
    });
    expect(
      within(screen.getByLabelText("Phim")).getByRole("option", {
        name: "Dòng Sông Ký Ức",
      }),
    ).toBeInTheDocument();
  });

  it.each(["report", "options"])(
    "honors %s Retry-After until expiry and removes stale guidance",
    async (target) => {
      let blocked = true;
      const requestAuthorized = vi.fn(async (path) => {
        const options = path.includes("/options");
        if (blocked && options === (target === "options")) {
          throw new ApiError({
            status: 429,
            code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
            message: "Rate limit exceeded",
            retryAfterSeconds: 60,
          });
        }
        return options ? MANAGER_OPTIONS : makeManagerReport();
      });
      const user = userEvent.setup();
      const { router } = renderReportsRoute({ requestAuthorized });
      const retry = await screen.findByRole("button", { name: /thử lại/i });
      expect(retry).toBeDisabled();
      expect(retry).toHaveTextContent(/60s/);
      expect(screen.getByText(/60 giây/i)).toBeInTheDocument();
      if (target === "report") {
        const from = screen.getByLabelText("Từ ngày");
        await user.clear(from);
        await user.type(from, "2026-12-10");
        await user.click(screen.getByRole("button", { name: /Áp dụng/i }));
        await waitFor(() =>
          expect(router.state.location.search).toContain("2026-12-10"),
        );
        expect(
          await screen.findByRole("button", { name: /thử lại/i }),
        ).toBeDisabled();
        expect(
          requestAuthorized.mock.calls.filter(
            ([path]) => !path.includes("/options"),
          ),
        ).toHaveLength(1);
      }
      const later = Date.now() + 61000;
      const now = vi.spyOn(Date, "now").mockReturnValue(later);
      try {
        await waitFor(
          () =>
            expect(
              screen.getByRole("button", { name: /thử lại/i }),
            ).toBeEnabled(),
          { timeout: 3000 },
        );
        expect(screen.queryByText(/chờ .*giây/i)).not.toBeInTheDocument();
        expect(screen.getByText(/có thể thử lại ngay/i)).toBeInTheDocument();
        blocked = false;
        await user.click(screen.getByRole("button", { name: /thử lại/i }));
        await waitFor(() =>
          expect(screen.queryByRole("button", { name: /thử lại/i })).toBeNull(),
        );
      } finally {
        now.mockRestore();
      }
    },
  );

  it("moves focus and selection together across grouping tabs", async () => {
    const user = userEvent.setup();
    renderReportsRoute({
      requestAuthorized: async (path) =>
        path.includes("/options") ? MANAGER_OPTIONS : makeManagerReport(),
    });
    const movie = await screen.findByRole("tab", { name: "Theo phim" });
    const day = screen.getByRole("tab", { name: "Theo ngày chiếu" });
    movie.focus();
    for (const [key, expected] of /** @type {const} */ ([
      ["ArrowRight", day],
      ["ArrowRight", movie],
      ["ArrowLeft", day],
      ["Home", movie],
      ["End", day],
    ])) {
      await user.keyboard("{" + key + "}");
      expect(expected).toHaveFocus();
      expect(expected).toHaveAttribute("aria-selected", "true");
    }
  });

  it("uses the applied filters when paging forward and back", async () => {
    const user = userEvent.setup();
    const { router } = renderReportsRoute({
      requestAuthorized: async (path) => {
        if (path.includes("/options")) return MANAGER_OPTIONS;
        const report = makeManagerReport();
        report.breakdown.totalItems = 22;
        report.breakdown.page = Number(
          new URL(path, "http://localhost").searchParams.get("page"),
        );
        return report;
      },
    });
    await user.click(await screen.findByRole("button", { name: "Trang sau" }));
    await waitFor(() =>
      expect(router.state.location.search).toContain("page=2"),
    );
    expect(router.state.location.search).toContain("dateFrom=2026-12-01");
    const previous = screen.getByRole("button", { name: "Trang trước" });
    await waitFor(() => expect(previous).toBeEnabled());
    await user.click(previous);
    await waitFor(() =>
      expect(router.state.location.search).not.toContain("page=2"),
    );
  });

  it("keeps previous applied movie label paired with previous figures while REPORT-01 recalculates a movie change", async () => {
    const user = userEvent.setup();
    /** @type {((value: any) => void) | null} */
    let resolveMovie2 = null;

    const requestAuthorized = vi.fn(async (path) => {
      if (path.includes("/operations/reports/options")) return MANAGER_OPTIONS;
      if (path.includes(`movieId=${MOVIE_2}`)) {
        return new Promise((resolve) => {
          resolveMovie2 = resolve;
        });
      }
      return makeManagerReport({
        filters: { ...MANAGER_FILTERS, movieId: MOVIE_1 },
        totals: Q1_MOVIE_1,
      });
    });

    renderReportsRoute({
      initialEntries: [
        `/operations/reports?dateFrom=2026-12-01&dateTo=2026-12-20&movieId=${MOVIE_1}`,
      ],
      requestAuthorized,
    });

    expect(
      await screen.findByTestId("kpi-net-revenue-value"),
    ).toHaveTextContent("395.000 ₫");
    expect(
      screen.getByText(/Phạm vi thống kê:.*Phim: Dòng Sông Ký Ức/),
    ).toBeInTheDocument();

    const movieSelect = screen.getByLabelText("Phim");
    await within(movieSelect).findByRole("option", {
      name: /Biệt Đội Ánh Sáng/,
    });
    await user.selectOptions(movieSelect, MOVIE_2);
    await user.click(screen.getByRole("button", { name: /Áp dụng/i }));

    await waitFor(() => {
      expect(screen.getByTestId("report-results-region")).toHaveAttribute(
        "aria-busy",
        "true",
      );
    });

    // Old movie figure (395.000 ₫) MUST stay paired with old movie label ("Dòng Sông Ký Ức")
    expect(screen.getByTestId("kpi-net-revenue-value")).toHaveTextContent(
      "395.000 ₫",
    );
    expect(
      screen.getByText(/Phạm vi thống kê:.*Phim: Dòng Sông Ký Ức/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Phạm vi thống kê:.*Phim: Biệt Đội Ánh Sáng/),
    ).toBeNull();

    resolveMovie2?.(
      makeManagerReport({
        filters: { ...MANAGER_FILTERS, movieId: MOVIE_2 },
        totals: Q1_MOVIE_2,
      }),
    );

    await waitFor(() => {
      expect(screen.getByTestId("kpi-net-revenue-value")).toHaveTextContent(
        "435.000 ₫",
      );
    });
    expect(
      screen.getByText(/Phạm vi thống kê:.*Phim: Biệt Đội Ánh Sáng/),
    ).toBeInTheDocument();
  });

  it("recovers an out-of-range report URL without showing an inverted item range", async () => {
    const requestAuthorized = vi.fn(async (path) => {
      if (path.includes("/options")) return MANAGER_OPTIONS;
      if (path.includes("page=2")) {
        return makeManagerReport({
          breakdown: { items: [], page: 2, pageSize: 20, totalItems: 2 },
        });
      }
      return makeManagerReport();
    });
    const { router } = renderReportsRoute({
      initialEntries: [
        "/operations/reports?dateFrom=2026-12-01&dateTo=2026-12-20&page=2",
      ],
      requestAuthorized,
    });
    await screen.findByTestId("kpi-net-revenue-value");
    expect(screen.queryByText(/Hiển thị 21–2/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Trang 2 trên 1/i)).not.toBeInTheDocument();
    await waitFor(() =>
      expect(router.state.location.search).not.toContain("page=2"),
    );
    expect(await screen.findByRole("table")).toBeVisible();
    expect(screen.getByText(/Hiển thị 1–2 trên 2 phim/i)).toBeVisible();
  });

  it.each([false, true])(
    "keeps URL movie selections visible and clearable when UUID is uppercase or options fail (%s)",
    async (fail) => {
      const requestAuthorized = vi.fn(async (path) => {
        if (path.includes("/options")) {
          if (fail) {
            throw new ApiError({
              status: 500,
              code: ERROR_CODES.INTERNAL_ERROR,
              message: "Options unavailable",
            });
          }
          return MANAGER_OPTIONS;
        }
        const report = makeManagerReport();
        report.filters.movieId = MOVIE_1;
        return report;
      });
      const { router } = renderReportsRoute({
        initialEntries: [
          `/operations/reports?dateFrom=2026-12-01&dateTo=2026-12-20&movieId=${MOVIE_1.toUpperCase()}`,
        ],
        requestAuthorized,
      });
      await screen.findByTestId("kpi-net-revenue-value");
      const select = /** @type {HTMLSelectElement} */ (
        screen.getByLabelText("Phim")
      );
      expect(select).toHaveValue(MOVIE_1);
      expect(select.selectedOptions[0]?.textContent).not.toBe("Tất cả phim");
      expect(select).toHaveDisplayValue("Dòng Sông Ký Ức");

      const user = userEvent.setup();
      await user.selectOptions(select, "");
      await user.click(screen.getByRole("button", { name: /^Áp dụng$/i }));
      await waitFor(() =>
        expect(router.state.location.search).not.toContain("movieId"),
      );
    },
  );

  it("keeps Admin cinemaId URL selection visible and clearable when UUID is uppercase and options fail", async () => {
    const requestAuthorized = vi.fn(async (path) => {
      if (path.includes("/options")) {
        throw new ApiError({
          status: 500,
          code: ERROR_CODES.INTERNAL_ERROR,
          message: "Options unavailable",
        });
      }
      return makeAdminReport({
        filters: { ...ADMIN_FILTERS, cinemaId: CLUSTER_TD },
        scope: TD_SCOPE,
      });
    });

    const { router } = renderReportsRoute({
      initialState: ADMIN_STATE,
      initialEntries: [
        `/operations/reports?dateFrom=2026-12-01&dateTo=2026-12-20&cinemaId=${CLUSTER_TD.toUpperCase()}`,
      ],
      requestAuthorized,
    });

    await screen.findByTestId("kpi-net-revenue-value");
    const cinemaSelect = /** @type {HTMLSelectElement} */ (
      screen.getByLabelText("Cụm rạp")
    );
    expect(cinemaSelect).toHaveValue(CLUSTER_TD);
    expect(cinemaSelect.selectedOptions[0]?.textContent).not.toBe(
      "Tất cả cụm rạp",
    );
    expect(cinemaSelect).toHaveDisplayValue("Cinema Thủ Đức");

    const user = userEvent.setup();
    await user.selectOptions(cinemaSelect, "");
    await user.click(screen.getByRole("button", { name: /^Áp dụng$/i }));
    await waitFor(() =>
      expect(router.state.location.search).not.toContain("cinemaId"),
    );
  });

  it("distinguishes refreshing and stale options after a failed refresh (COMMON-03, COMMON-05)", async () => {
    /** @type {(reason?: unknown) => void} */
    let rejectRead = () => {};
    let count = 0;
    const requestAuthorized = vi.fn(async (path) => {
      if (!path.includes("/options")) return makeManagerReport();
      if (++count === 1) return MANAGER_OPTIONS;
      return new Promise((_, reject) => {
        rejectRead = reject;
      });
    });
    const { queryClient } = renderReportsRoute({ requestAuthorized });
    await screen.findByRole("option", { name: "Dòng Sông Ký Ức" });

    const pending = queryClient.invalidateQueries({
      queryKey: ["operations-reports-options"],
    });
    await screen.findByText(/Đang làm mới bộ lọc/);
    expect(
      screen.getByRole("form", { name: "Bộ lọc báo cáo thống kê" }),
    ).toHaveAttribute("aria-busy", "true");

    await act(async () => {
      rejectRead(
        new ApiError({
          status: 500,
          code: ERROR_CODES.INTERNAL_ERROR,
          message: "Options unavailable",
          requestId: "refresh-failed",
        }),
      );
      await pending;
    });

    expect(await screen.findByText(/bộ lọc có thể đã cũ/i)).toBeVisible();
    expect(
      screen.getByRole("option", { name: "Dòng Sông Ký Ức" }),
    ).toBeInTheDocument();
  });

  it("preserves COMMON-05 stale warning after loading the next options page until a full refresh succeeds", async () => {
    const options = renderPagedOptions();
    await screen.findByRole("option", { name: "Dòng Sông Ký Ức" });
    const loadMore = await options.more();
    await options.failRefresh(1);
    await options.loadMore(/Biệt Đội Ánh Sáng/, loadMore);
    expect(screen.getByText(STALE_OPTIONS)).toBeVisible();

    await options.retrySuccessfully();
    expect(
      screen.getByRole("option", { name: "Dòng Sông Ký Ức" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: /Biệt Đội Ánh Sáng/ }),
    ).toBeInTheDocument();
  });

  it.each([false, true])(
    "keeps COMMON-05 after a page 2 failure and page 3 append until a full refresh commits (interrupt retry: %s)",
    async (interrupt) => {
      const movies = pagedMovies();
      movies.push({
        id: "cccc3333-3333-4333-8333-333333333333",
        title: "Phim 40",
        status: "active",
      });
      const options = renderPagedOptions(movies);
      await screen.findByRole("option", { name: "Phim 1" });
      await options.loadMore("Phim 20");
      await options.failRefresh(2);
      await options.loadMore("Phim 40");
      expect(
        screen.getByRole("option", { name: "Phim 20" }),
      ).toBeInTheDocument();
      expect(screen.getByText(STALE_OPTIONS)).toBeVisible();

      if (interrupt) {
        movies[1] = { ...movies[1], title: "Phim đã cập nhật" };
        const pending = await options.retryUntilBlocked(3);
        await act(async () => {
          await options.router.navigate("/operations/showtimes");
        });
        await waitFor(() => expect(pending.aborted).toBe(true));
        await act(async () => {
          await options.router.navigate(-1);
        });
        await screen.findByRole("option", { name: "Phim 20" });
        expect(screen.getByText(STALE_OPTIONS)).toBeVisible();
      }

      await options.retrySuccessfully();
      for (const movie of movies) {
        expect(
          screen.getByRole("option", { name: movie.title }),
        ).toBeInTheDocument();
      }
    },
  );

  it("clears orphaned COMMON-05 stale warning after options cache is garbage-collected and reloaded fresh", async () => {
    const options = renderPagedOptions(pagedMovies(), 60);
    const { router, queryClient } = options;
    await screen.findByRole("option", { name: "Phim 1" });
    await options.loadMore("Phim 20");
    await options.failRefresh(2);

    // Navigate away and wait for options cache GC to evict the stale list
    await act(async () => {
      await router.navigate("/operations/showtimes");
    });
    await waitFor(() => {
      expect(
        queryClient.getQueryData([
          "operations-reports-options",
          MANAGER_STATE.user.id,
        ]),
      ).toBeUndefined();
    });

    // Return to reports -> fresh page 1 loads cleanly with NO orphaned stale warning
    await act(async () => {
      await router.navigate(
        "/operations/reports?dateFrom=2026-12-01&dateTo=2026-12-20",
      );
    });
    await screen.findByRole("option", { name: "Phim 1" });
    expect(
      screen.queryByRole("option", { name: "Phim 20" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/bộ lọc có thể đã cũ/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Thử lại tải bộ lọc/i }),
    ).not.toBeInTheDocument();
  });

  it("loads additional scoped options on demand and retains earlier choices (PERF-01)", async () => {
    const options = renderPagedOptions();
    await options.loadMore(/Biệt Đội Ánh Sáng/);
    expect(
      screen.getByRole("option", { name: "Dòng Sông Ký Ức" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Tải thêm lựa chọn/i }),
    ).not.toBeInTheDocument();
  });
});
