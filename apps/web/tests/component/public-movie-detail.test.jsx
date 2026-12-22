import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { formatCinemaIsoDate } from "@cinema-booking-system/shared/formatters";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { createAppRoutes } from "../../src/routes/router.jsx";

const MOVIE_ID = "cccc1111-1111-4111-8111-111111111111";

const MOVIE_DETAIL = {
  id: MOVIE_ID,
  title: "Đào, Phở và Piano",
  posterUrl:
    "https://res.cloudinary.com/local-dev-cinema/image/upload/v1734567890/posters/dao-pho.jpg",
  genres: [
    { id: "bbbb1111-1111-4111-8111-111111111111", name: "Tâm lý" },
    { id: "bbbb2222-2222-4222-8222-222222222222", name: "Lịch sử" },
  ],
  description: "Câu chuyện <script>alert('xss')</script> tại Hà Nội mùa đông.",
  durationMinutes: 100,
};

/**
 * @param {{
 *   initialEntries?: import("react-router").InitialEntry[],
 *   initialAuthState?: import("../../src/features/auth/auth-reducer.js").AuthState,
 *   requestAuthorized?: import("vitest").Mock,
 * }} [options]
 */
function renderAppRoute({
  initialEntries = [`/movies/${MOVIE_ID}`],
  initialAuthState = {
    status: /** @type {const} */ ("unauthenticated"),
    accessToken: null,
    expiresAt: null,
    user: null,
    lastReason: null,
    refreshBlocked: false,
  },
  requestAuthorized = vi.fn(),
} = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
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
        initialState={initialAuthState}
        authApi={mockAuthApi}
        skipBootstrap={true}
      >
        <RouterProvider router={router} />
      </AuthSessionProvider>
    </QueryClientProvider>,
  );

  return { ...view, router };
}

describe("B11: SCR-PUB-02 movie detail, COMMON-12 & preserved Back navigation", () => {
  afterEach(() => {
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it("B11: renders MovieDetail with 2:3 poster, duration, XSS-safe description, omits uncontracted placeholders, and preserves SCR-PUB-01 filters on Back", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes(`/movies/${MOVIE_ID}`)) {
        return new Response(JSON.stringify(MOVIE_DETAIL), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/cinema-clusters")) {
        return new Response(
          JSON.stringify({ items: [], page: 1, pageSize: 100, totalItems: 0 }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({ items: [], page: 1, pageSize: 20, totalItems: 0 }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const { router } = renderAppRoute({
      initialEntries: [
        {
          pathname: `/movies/${MOVIE_ID}`,
          state: { fromSearch: "?q=dao&format=2d&page=2" },
        },
      ],
    });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Đào, Phở và Piano" }),
      ).toBeInTheDocument();
    });

    const img = screen.getByRole("img", { name: /đào, phở và piano/i });
    expect(img).toHaveAttribute("loading", "lazy");
    expect(img.closest("div")).toHaveClass("aspect-[2/3]");

    expect(screen.getByText("Tâm lý")).toBeInTheDocument();
    expect(screen.getByText("Lịch sử")).toBeInTheDocument();
    expect(screen.getByText(/100 phút/)).toBeInTheDocument();

    // Description rendered safely as text (never executes/injects script tag)
    expect(
      screen.getByText(/Câu chuyện <script>alert\('xss'\)<\/script> tại Hà Nội mùa đông\./),
    ).toBeInTheDocument();
    expect(document.querySelector("script")).toBeNull();

    // No uncontracted release-date or age-rating placeholders (M-06)
    expect(screen.queryByText(/khởi chiếu/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/phân loại/i)).not.toBeInTheDocument();

    // Short description renders without Xem thêm toggle
    expect(
      screen.queryByRole("button", { name: /xem thêm/i }),
    ).not.toBeInTheDocument();

    // Back link preserves fromSearch across showtime filter/reset interactions and after reload
    fireEvent.change(screen.getByLabelText(/^định dạng$/i), {
      target: { value: "2d" },
    });
    await waitFor(() => {
      expect(router.state.location.search).toContain("format=2d");
    });
    fireEvent.click(screen.getAllByRole("button", { name: /xóa bộ lọc/i })[0]);
    await waitFor(() => {
      expect(router.state.location.search).toBe("");
    });

    const backLink = screen.getByRole("link", { name: /quay lại danh sách/i });
    expect(backLink).toHaveAttribute("href", "/?q=dao&format=2d&page=2");
    fireEvent.click(backLink);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/");
      expect(router.state.location.search).toBe("?q=dao&format=2d&page=2");
    });
  });

  it("B11: restores SCR-PUB-01 search and filter history via sessionStorage after reloading SCR-PUB-02", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes(`/movies/${MOVIE_ID}`)) {
        return new Response(JSON.stringify(MOVIE_DETAIL), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/cinema-clusters")) {
        return new Response(
          JSON.stringify({ items: [], page: 1, pageSize: 100, totalItems: 0 }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/movies?")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: MOVIE_ID,
                title: MOVIE_DETAIL.title,
                posterUrl: MOVIE_DETAIL.posterUrl,
                genres: MOVIE_DETAIL.genres,
                upcomingShowtimes: [],
              },
            ],
            page: 2,
            pageSize: 12,
            totalItems: 15,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({ items: [], page: 1, pageSize: 20, totalItems: 0 }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    // 1. User searches/filters on SCR-PUB-01 then navigates to detail
    const firstVisit = renderAppRoute({
      initialEntries: ["/?q=dao&format=imax&page=2"],
    });
    await waitFor(() => {
      expect(screen.getByText(MOVIE_DETAIL.title)).toBeInTheDocument();
    });
    firstVisit.unmount();

    // 2. Simulates hard reload on /movies/:movieId where location.state is null
    const reloadedVisit = renderAppRoute({
      initialEntries: [`/movies/${MOVIE_ID}`],
    });
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: MOVIE_DETAIL.title }),
      ).toBeInTheDocument();
    });

    const backLink = screen.getByRole("link", { name: /quay lại danh sách/i });
    expect(backLink).toHaveAttribute("href", "/?q=dao&format=imax&page=2");
    fireEvent.click(backLink);
    await waitFor(() => {
      expect(reloadedVisit.router.state.location.pathname).toBe("/");
      expect(reloadedVisit.router.state.location.search).toBe(
        "?q=dao&format=imax&page=2",
      );
    });
  });

  it("B11: collapses long movie description with Xem thêm / Thu gọn toggle", async () => {
    const longTailMarker = "ĐOẠN KẾT ĐẦY CẢM XÚC CHỈ HIỆN KHI MỞ RỘNG.";
    const longDescription = [
      "Hành trình trở về vùng sông nước miền Tây sau nhiều năm xa cách đưa nhân vật chính đi qua những bến phà cũ, con rạch nhỏ và khu chợ nổi rộn ràng tiếng rao mỗi sớm mai.",
      "Giữa nhịp sống đang đổi thay từng ngày, những lá thư tay hoen màu thời gian và giai điệu đờn ca tài tử vang lên bên hiên nhà đã đánh thức lại ký ức tuổi thơ tưởng chừng bị lãng quên suốt hai thập kỷ.",
      `Cuộc hội ngộ bất ngờ với người bạn thuở thiếu thời mở ra nhiều bí mật gia đình chưa từng được kể, dẫn tới ${longTailMarker}`,
    ].join("\n\n");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes(`/movies/${MOVIE_ID}`)) {
        return new Response(
          JSON.stringify({ ...MOVIE_DETAIL, description: longDescription }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }
      if (url.includes("/cinema-clusters")) {
        return new Response(
          JSON.stringify({ items: [], page: 1, pageSize: 100, totalItems: 0 }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({ items: [], page: 1, pageSize: 20, totalItems: 0 }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    renderAppRoute({ initialEntries: [`/movies/${MOVIE_ID}`] });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Đào, Phở và Piano" }),
      ).toBeInTheDocument();
    });

    const expandButton = screen.getByRole("button", { name: /xem thêm/i });
    expect(expandButton).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(new RegExp(longTailMarker))).not.toBeInTheDocument();

    fireEvent.click(expandButton);
    const collapseButton = screen.getByRole("button", { name: /thu gọn/i });
    expect(collapseButton).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(new RegExp(longTailMarker))).toBeInTheDocument();

    fireEvent.click(collapseButton);
    expect(screen.getByRole("button", { name: /xem thêm/i })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByText(new RegExp(longTailMarker))).not.toBeInTheDocument();
  });

  it("B11: renders COMMON-12 state with link back to / when movie returns 404 RESOURCE_NOT_FOUND", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: "Movie not found",
          requestId: "req-404",
        }),
        { status: 404, headers: { "content-type": "application/json" } },
      ),
    );

    renderAppRoute({
      initialEntries: [`/movies/${MOVIE_ID}`],
    });

    await waitFor(() => {
      expect(screen.getByText(/không tìm thấy nội dung/i)).toBeInTheDocument();
    });
    expect(
      screen.getByText(/phim không tồn tại hoặc đã ngừng chiếu/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /về trang chủ/i }),
    ).toHaveAttribute("href", "/");
  });
});

describe("B12: SCR-PUB-02 showtimes filtering, grouping, CHECKOUT-07, SCR-BKG-01 placeholder & role boundary", () => {
  afterEach(() => {
    window.sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const CLUSTERS = [
    { id: "11111111-1111-4111-8111-111111111111", name: "Cinema Quận 1" },
    { id: "22222222-2222-4222-8222-222222222222", name: "Cinema Thủ Đức" },
  ];

  const SHOWTIME_OPEN = "91111111-1111-4111-8111-111111111111";
  const SHOWTIME_CLOSED = "92222222-2222-4222-8222-222222222222";
  const SHOWTIME_DAY2 = "93333333-3333-4333-8333-333333333333";

  const SHOWTIMES = [
    {
      id: SHOWTIME_OPEN,
      movieId: MOVIE_ID,
      movieTitle: "Đào, Phở và Piano",
      cinema: CLUSTERS[0],
      roomName: "Phòng 01",
      scheduledStart: "2026-12-21T02:30:00.000Z", // 21/12/2026 09:30 ICT
      format: "2d",
      bookable: true,
    },
    {
      id: SHOWTIME_CLOSED,
      movieId: MOVIE_ID,
      movieTitle: "Đào, Phở và Piano",
      cinema: CLUSTERS[0],
      roomName: "Phòng 01",
      scheduledStart: "2026-12-21T01:00:00.000Z", // 21/12/2026 08:00 ICT (past cutoff)
      format: "2d",
      bookable: false,
    },
    {
      id: SHOWTIME_DAY2,
      movieId: MOVIE_ID,
      movieTitle: "Đào, Phở và Piano",
      cinema: CLUSTERS[1],
      roomName: "Phòng IMAX",
      scheduledStart: "2026-12-22T15:30:00.000Z", // 22/12/2026 22:30 ICT
      format: "imax",
      bookable: true,
    },
  ];

  function mockMovieAndShowtimes({ showtimes = SHOWTIMES, totalItems = showtimes.length } = {}) {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes(`/movies/${MOVIE_ID}`)) {
        return new Response(JSON.stringify(MOVIE_DETAIL), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/cinema-clusters")) {
        return new Response(
          JSON.stringify({ items: CLUSTERS, page: 1, pageSize: 100, totalItems: 2 }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes(`/showtimes/${SHOWTIME_OPEN}/seats`)) {
        return new Response(
          JSON.stringify({
            showtime: SHOWTIMES[0],
            serverTime: "2026-12-21T01:00:00.000Z",
            seatVersion: "1",
            screenSide: "top",
            pricingStatus: "no_match",
            prices: null,
            units: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          items: showtimes,
          page: url.includes("page=2") ? 2 : 1,
          pageSize: 20,
          totalItems,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
  }

  it("B12: groups PUB-05 showtimes by cinema-local Date -> Cluster - Room (Format), supports 4 filters + pagination, enforces CHECKOUT-07 disabled state, and navigates bookable showtimes to SCR-BKG-01", async () => {
    vi.stubGlobal("WebSocket", class {
      constructor() {
        throw new Error("Offline feed");
      }
    });
    const fetchSpy = mockMovieAndShowtimes({ totalItems: 25 });
    const requestAuthorized = vi.fn().mockResolvedValue({
      showtime: SHOWTIMES[0],
      serverTime: "2026-12-21T01:00:00.000Z",
      seatVersion: "1",
      screenSide: "top",
      pricingStatus: "no_match",
      prices: null,
      units: [],
    });
    const { router } = renderAppRoute({
      initialEntries: [`/movies/${MOVIE_ID}?page=2`],
      requestAuthorized,
    });

    await waitFor(() => {
      expect(screen.getByText("21/12/2026")).toBeInTheDocument();
    });
    expect(screen.getByText("22/12/2026")).toBeInTheDocument();
    expect(screen.getByText(/Cinema Quận 1 — Phòng 01 \(2D\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Cinema Thủ Đức — Phòng IMAX \(IMAX\)/i)).toBeInTheDocument();

    // All 4 showtime filters present, date unset by default, no Sort control
    const cinemaSelect = screen.getByLabelText(/^rạp$/i);
    const dateInput = screen.getByLabelText(/^ngày$/i);
    const formatSelect = screen.getByLabelText(/^định dạng$/i);
    const timeSlotSelect = screen.getByLabelText(/^khung giờ$/i);
    expect(dateInput).toHaveValue("");
    expect(dateInput).toHaveAttribute("min", formatCinemaIsoDate(new Date()));
    expect(screen.queryByLabelText(/^sắp xếp$/i)).not.toBeInTheDocument();
    expect(
      within(timeSlotSelect).getByRole("option", { name: /22:00–05:00/i }),
    ).toBeInTheDocument();

    // Disabled non-bookable showtime (CHECKOUT-07)
    const closedButton = screen.getByRole("button", {
      name: /08:00.*(?:quá giờ|ngừng mở bán)/i,
    });
    expect(closedButton).toBeDisabled();

    // Filtering resets page=1 and updates PUB-05 query
    fireEvent.change(cinemaSelect, { target: { value: CLUSTERS[0].id } });
    fireEvent.change(formatSelect, { target: { value: "2d" } });
    await waitFor(() => {
      expect(router.state.location.search).toContain(`cinemaClusterId=${CLUSTERS[0].id}`);
      expect(router.state.location.search).toContain("format=2d");
      expect(router.state.location.search).not.toContain("page=2");
    });

    expect(
      fetchSpy.mock.calls.some(([url]) =>
        String(url).includes("/showtimes?") &&
        String(url).includes(`movieId=${MOVIE_ID}`) &&
        String(url).includes("format=2d"),
      ),
    ).toBe(true);

    // Bookable showtime link navigates to /showtimes/:showtimeId/seats (SCR-BKG-01)
    const openLink = await screen.findByRole("link", {
      name: /09:30.*đặt vé/i,
    });
    expect(openLink).toHaveAttribute(
      "href",
      `/showtimes/${SHOWTIME_OPEN}/seats`,
    );
    fireEvent.click(openLink);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(
        `/showtimes/${SHOWTIME_OPEN}/seats`,
      );
      expect(
        screen.getByRole("heading", { level: 1, name: "Đào, Phở và Piano" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("heading", { level: 2, name: /ghế đã chọn/i }),
      ).toBeInTheDocument();
    });
  });

  it("B12: renders read-only schedule without booking links for operational roles and blocks direct access to /showtimes/:showtimeId/seats", async () => {
    mockMovieAndShowtimes();
    const staffAuth = {
      status: /** @type {const} */ ("authenticated"),
      accessToken: "staff-token",
      expiresAt: Date.now() + 600_000,
      user: {
        id: "bbbb1111-1111-4111-8111-111111111111",
        email: "staff@cinema.local",
        fullName: "Nhân Viên Quầy",
        role: ROLES.STAFF,
        cinemaClusterId: CLUSTERS[0].id,
      },
      lastReason: null,
      refreshBlocked: false,
    };

    const detailView = renderAppRoute({
      initialEntries: [`/movies/${MOVIE_ID}`],
      initialAuthState: staffAuth,
    });

    await waitFor(() => {
      expect(screen.getByText("21/12/2026")).toBeInTheDocument();
    });
    expect(screen.getByText(/chỉ xem công khai/i)).toBeInTheDocument();
    const showtimesSection = screen.getByRole("region", {
      name: /lịch suất chiếu/i,
    });
    expect(within(showtimesSection).queryByText(/đặt vé/i)).not.toBeInTheDocument();
    expect(within(showtimesSection).getByText(/09:30.*mở bán/i)).toBeInTheDocument();

    for (const link of screen.getAllByRole("link")) {
      expect(link.getAttribute("href")).not.toMatch(/\/showtimes\/.*\/seats/);
    }
    detailView.unmount();

    // Direct entry to /showtimes/:id/seats by staff redirects to /forbidden
    const { router } = renderAppRoute({
      initialEntries: [`/showtimes/${SHOWTIME_OPEN}/seats`],
      initialAuthState: staffAuth,
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/forbidden");
    });
  });

  it("B12: queries initial schedule with carried showtime filters on page=1 while Back keeps full fromSearch", async () => {
    const fetchSpy = mockMovieAndShowtimes({ showtimes: [SHOWTIMES[2]], totalItems: 1 });
    const fullFromSearch = `?q=dao&cinemaClusterId=${CLUSTERS[1].id}&date=2026-12-22&format=imax&timeSlot=late&sort=title&page=3`;

    renderAppRoute({
      initialEntries: [
        {
          pathname: `/movies/${MOVIE_ID}`,
          search: `?cinemaClusterId=${CLUSTERS[1].id}&date=2026-12-22&format=imax&timeSlot=late`,
          state: { fromSearch: fullFromSearch },
        },
      ],
    });

    await waitFor(() => {
      expect(
        fetchSpy.mock.calls.some(([url]) => String(url).includes("/showtimes?")),
      ).toBe(true);
    });

    const firstShowtimesUrl = String(
      fetchSpy.mock.calls.find(([url]) => String(url).includes("/showtimes?"))?.[0],
    );
    expect(firstShowtimesUrl).toContain("page=1");
    expect(firstShowtimesUrl).toContain(`movieId=${MOVIE_ID}`);
    expect(firstShowtimesUrl).toContain(`cinemaClusterId=${CLUSTERS[1].id}`);
    expect(firstShowtimesUrl).toContain("date=2026-12-22");
    expect(firstShowtimesUrl).toContain("format=imax");
    expect(firstShowtimesUrl).toContain("timeSlot=late");

    await waitFor(() => {
      expect(screen.getByLabelText(/^rạp$/i)).toHaveValue(CLUSTERS[1].id);
    });
    expect(screen.getByLabelText(/^ngày$/i)).toHaveValue("2026-12-22");
    expect(screen.getByLabelText(/^định dạng$/i)).toHaveValue("imax");
    expect(screen.getByLabelText(/^khung giờ$/i)).toHaveValue("late");

    expect(
      screen.getByRole("link", { name: /quay lại danh sách/i }),
    ).toHaveAttribute("href", `/${fullFromSearch}`);
  });

  it("copies movie SSR share URL and shows accessible Toast when clicking Chia sẻ phim", async () => {
    mockMovieAndShowtimes();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { router } = renderAppRoute();

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Đào, Phở và Piano" }),
      ).toBeInTheDocument();
    });

    const movieShareBtn = screen.getByRole("button", { name: /chia sẻ phim/i });
    fireEvent.click(movieShareBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        `${window.location.origin}/share/movies/${MOVIE_ID}`,
      );
    });
    expect(movieShareBtn).toHaveAttribute("data-copied", "true");
    expect(movieShareBtn).toHaveTextContent(/đã sao chép/i);
    const toast = screen.getByRole("status");
    expect(toast).toHaveTextContent(/đã sao chép liên kết chia sẻ phim/i);
    expect(toast).toHaveClass("fixed");
    expect(router.state.location.pathname).toBe(`/movies/${MOVIE_ID}`);
  });

  it("copies individual showtime SSR share URLs for both bookable and unavailable showtimes without triggering booking navigation", async () => {
    mockMovieAndShowtimes();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { router } = renderAppRoute();

    await waitFor(() => {
      expect(screen.getByText("21/12/2026")).toBeInTheDocument();
    });

    const openShareButton = screen.getByRole("button", {
      name: /chia sẻ suất chiếu 09:30/i,
    });
    fireEvent.click(openShareButton);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        `${window.location.origin}/share/showtimes/${SHOWTIME_OPEN}`,
      );
    });
    expect(openShareButton).toHaveAttribute("data-copied", "true");
    const toast = screen.getByRole("status");
    expect(toast).toHaveTextContent(
      /đã sao chép liên kết chia sẻ suất chiếu/i,
    );
    expect(toast).toHaveClass("fixed");
    expect(router.state.location.pathname).toBe(`/movies/${MOVIE_ID}`);

    const closedShareButton = screen.getByRole("button", {
      name: /chia sẻ suất chiếu 08:00/i,
    });
    fireEvent.click(closedShareButton);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        `${window.location.origin}/share/showtimes/${SHOWTIME_CLOSED}`,
      );
    });
  });

  it("exposes movie and showtime share actions to operational roles without exposing booking links", async () => {
    mockMovieAndShowtimes({ showtimes: [SHOWTIMES[0]], totalItems: 1 });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    renderAppRoute({
      initialAuthState: {
        status: "authenticated",
        accessToken: "staff-token",
        expiresAt: Date.now() + 60_000,
        user: {
          id: "u-staff",
          email: "staff@cinema.local",
          fullName: "Nhân Viên",
          role: ROLES.STAFF,
          cinemaClusterId: CLUSTERS[0].id,
        },
        lastReason: null,
        refreshBlocked: false,
      },
    });

    await waitFor(() => {
      expect(screen.getByText("21/12/2026")).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole("button", { name: /chia sẻ suất chiếu 09:30/i }),
    );
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        `${window.location.origin}/share/showtimes/${SHOWTIME_OPEN}`,
      );
    });
  });

  it("renders accessible manual-copy fallback when clipboard write fails", async () => {
    mockMovieAndShowtimes();
    const writeText = vi.fn().mockRejectedValue(new Error("Clipboard denied"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    renderAppRoute();

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Đào, Phở và Piano" }),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /chia sẻ phim/i }));

    const expectedUrl = `${window.location.origin}/share/movies/${MOVIE_ID}`;
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(expectedUrl);
    });
    expect(screen.getByRole("alert")).toHaveClass("fixed");
  });
});
