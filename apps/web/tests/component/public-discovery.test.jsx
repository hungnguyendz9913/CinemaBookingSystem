import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  createMemoryRouter,
  MemoryRouter,
  Route,
  RouterProvider,
  Routes,
  useLocation,
} from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { DiscoveryFilterBar } from "../../src/components/discovery/discovery-filter-bar.jsx";
import { DiscoverySearchAutocomplete } from "../../src/components/discovery/discovery-search-autocomplete.jsx";
import { MovieDiscoveryCard } from "../../src/components/discovery/movie-discovery-card.jsx";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { createAppRoutes } from "../../src/routes/router.jsx";

const MOVIE_ALPHA = {
  id: "cccc1111-1111-4111-8111-111111111111",
  title: "Đào, Phở và Piano",
  posterUrl:
    "https://res.cloudinary.com/local-dev-cinema/image/upload/v1734567890/posters/dao-pho.jpg",
  genres: [
    { id: "bbbb1111-1111-4111-8111-111111111111", name: "Tâm lý" },
    { id: "bbbb2222-2222-4222-8222-222222222222", name: "Lịch sử" },
  ],
  upcomingShowtimes: [
    {
      id: "91111111-1111-4111-8111-111111111111",
      movieId: "cccc1111-1111-4111-8111-111111111111",
      movieTitle: "Đào, Phở và Piano",
      cinema: { id: "11111111-1111-4111-8111-111111111111", name: "Cinema Quận 1" },
      roomName: "Phòng 01",
      scheduledStart: "2026-12-21T02:30:00.000Z", // 09:30 ICT
      format: "2d",
      bookable: true,
    },
    {
      id: "92222222-2222-4222-8222-222222222222",
      movieId: "cccc1111-1111-4111-8111-111111111111",
      movieTitle: "Đào, Phở và Piano",
      cinema: { id: "11111111-1111-4111-8111-111111111111", name: "Cinema Quận 1" },
      roomName: "Phòng 02",
      scheduledStart: "2026-12-21T06:45:00.000Z", // 13:45 ICT
      format: "imax",
      bookable: true,
    },
    {
      id: "93333333-3333-4333-8333-333333333333",
      movieId: "cccc1111-1111-4111-8111-111111111111",
      movieTitle: "Đào, Phở và Piano",
      cinema: { id: "22222222-2222-4222-8222-222222222222", name: "Cinema Thủ Đức" },
      roomName: "Phòng 03",
      scheduledStart: "2026-12-21T12:15:00.000Z", // 19:15 ICT
      format: "3d",
      bookable: true,
    },
  ],
};

const MOVIE_BETA = {
  id: "cccc2222-2222-4222-8222-222222222222",
  title: "Biệt Đội Ánh Sáng",
  posterUrl: null,
  genres: [{ id: "bbbb3333-3333-4333-8333-333333333333", name: "Hành động" }],
  upcomingShowtimes: [
    {
      id: "94444444-4444-4444-8444-444444444444",
      movieId: "cccc2222-2222-4222-8222-222222222222",
      movieTitle: "Biệt Đội Ánh Sáng",
      cinema: { id: "11111111-1111-4111-8111-111111111111", name: "Cinema Quận 1" },
      roomName: "Phòng 02",
      scheduledStart: "2026-12-21T11:00:00.000Z", // 18:00 ICT
      format: "3d",
      bookable: true,
    },
  ],
};

function LocationStateEcho() {
  const location = useLocation();
  return (
    <div data-testid="detail-echo">
      {location.pathname}
      {location.search}:{JSON.stringify(location.state)}
    </div>
  );
}

describe("B8: MovieDiscoveryCard & PosterImage fallback", () => {
  it("B8: renders DiscoveryMovie fields without durationMinutes, enforces 2:3 lazy poster fallback, and navigates to seats or detail preserving fromSearch", () => {
    const { rerender } = render(
      <MemoryRouter initialEntries={["/?format=2d&page=2"]}>
        <Routes>
          <Route
            path="/"
            element={
              <MovieDiscoveryCard
                movie={MOVIE_ALPHA}
                fromSearch="?format=2d&page=2"
                isOperationalView={false}
              />
            }
          />
          <Route path="/movies/:movieId" element={<LocationStateEcho />} />
        </Routes>
      </MemoryRouter>,
    );

    // Title & genres shown; no durationMinutes leaked (M-06)
    expect(screen.getByText("Đào, Phở và Piano")).toBeInTheDocument();
    expect(screen.getByText("Tâm lý")).toBeInTheDocument();
    expect(screen.getByText("Lịch sử")).toBeInTheDocument();
    expect(screen.queryByText(/phút/i)).not.toBeInTheDocument();

    // Poster 2:3 & lazy loading, plus fallback on image load error
    const img = screen.getByRole("img", { name: /đào, phở và piano/i });
    expect(img).toHaveAttribute("loading", "lazy");
    expect(img.closest("div")).toHaveClass("aspect-[2/3]");
    fireEvent.error(img);
    expect(screen.getByText(/không tải được poster/i)).toBeInTheDocument();

    // Showtime chips render ICT times + formats and link to /showtimes/:id/seats
    const chip1 = screen.getByRole("link", { name: /09:30.*2D/i });
    expect(chip1).toHaveAttribute(
      "href",
      `/showtimes/${MOVIE_ALPHA.upcomingShowtimes[0].id}/seats`,
    );
    expect(chip1).toHaveClass("min-h-11", "min-w-11");
    expect(chip1.className).toContain("border-[var(--border)]");
    expect(chip1.className).not.toContain("border-[var(--border-strong)]");
    expect(screen.getByRole("link", { name: /13:45.*IMAX/i })).toHaveAttribute(
      "href",
      `/showtimes/${MOVIE_ALPHA.upcomingShowtimes[1].id}/seats`,
    );
    expect(screen.getByRole("link", { name: /19:15.*3D/i })).toHaveAttribute(
      "href",
      `/showtimes/${MOVIE_ALPHA.upcomingShowtimes[2].id}/seats`,
    );

    // Detail link carries showtime filters (page 1) and navigates with original state.fromSearch
    const detailLink = screen.getByRole("link", { name: /xem chi tiết/i });
    expect(detailLink).toHaveAttribute(
      "href",
      `/movies/${MOVIE_ALPHA.id}?format=2d`,
    );
    expect(
      screen.getByRole("link", { name: "Đào, Phở và Piano" }),
    ).toHaveAttribute("href", `/movies/${MOVIE_ALPHA.id}?format=2d`);
    expect(detailLink.className).toContain("bg-[var(--primary)]");
    expect(detailLink.className).toContain("text-[var(--primary-foreground)]");
    const cardInnerRow = detailLink.closest(".sm\\:flex-row");
    expect(cardInnerRow).not.toBeNull();
    expect(cardInnerRow.className).toContain("flex-1");
    const showtimeLabel = screen.getByText(/suất chiếu sắp tới/i);
    expect(showtimeLabel.className).toContain("sr-only");
    expect(
      showtimeLabel.closest("div.border-t")?.className,
    ).toContain("mt-auto");
    fireEvent.click(detailLink);
    expect(screen.getByTestId("detail-echo")).toHaveTextContent(
      `/movies/${MOVIE_ALPHA.id}?format=2d:{"fromSearch":"?format=2d&page=2"}`,
    );

    // Empty schedule + null poster renders clean fallbacks
    rerender(
      <MemoryRouter initialEntries={["/"]}>
        <MovieDiscoveryCard
          movie={{
            ...MOVIE_ALPHA,
            posterUrl: null,
            upcomingShowtimes: [],
          }}
          fromSearch=""
          isOperationalView={false}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText(/chưa có poster/i)).toBeInTheDocument();
    expect(screen.getByText(/chưa có suất chiếu sắp tới/i)).toBeInTheDocument();
  });

  it("B8: hides booking links and booking wording for operational roles while keeping Xem chi tiết navigation", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <MovieDiscoveryCard
          movie={MOVIE_ALPHA}
          fromSearch=""
          isOperationalView={true}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole("link", { name: /xem chi tiết/i })).toHaveAttribute(
      "href",
      `/movies/${MOVIE_ALPHA.id}`,
    );
    expect(screen.queryByText(/đặt vé/i)).not.toBeInTheDocument();

    const links = screen.getAllByRole("link");
    for (const link of links) {
      expect(link.getAttribute("href")).not.toMatch(/\/showtimes\/.*\/seats/);
    }
    expect(screen.getByText(/09:30.*2D/i)).toBeInTheDocument();
  });

  it("B8: includes the cinema-local date in both visible and accessible labels when identical times fall on different dates", () => {
    const showtimeDay1Id = "91111111-1111-4111-8111-111111111121";
    const showtimeDay2Id = "91111111-1111-4111-8111-111111111122";
    render(
      <MemoryRouter initialEntries={["/"]}>
        <MovieDiscoveryCard
          movie={{
            ...MOVIE_ALPHA,
            upcomingShowtimes: [
              {
                id: showtimeDay1Id,
                cinema: { id: "11111111-1111-4111-8111-111111111111", name: "Cinema Quận 1" },
                roomName: "Phòng 01",
                scheduledStart: "2026-12-21T12:30:00.000Z", // 21/12/2026 19:30 ICT
                format: "2d",
                bookable: true,
              },
              {
                id: showtimeDay2Id,
                cinema: { id: "11111111-1111-4111-8111-111111111111", name: "Cinema Quận 1" },
                roomName: "Phòng 01",
                scheduledStart: "2026-12-22T12:30:00.000Z", // 22/12/2026 19:30 ICT
                format: "2d",
                bookable: true,
              },
            ],
          }}
          fromSearch=""
          isOperationalView={false}
        />
      </MemoryRouter>,
    );

    const day1Link = screen.getByRole("link", {
      name: /21\/12\/2026.*19:30.*2D.*Cinema Quận 1.*Phòng 01/i,
    });
    const day2Link = screen.getByRole("link", {
      name: /22\/12\/2026.*19:30.*2D.*Cinema Quận 1.*Phòng 01/i,
    });

    expect(day1Link).toHaveAttribute("href", `/showtimes/${showtimeDay1Id}/seats`);
    expect(day2Link).toHaveAttribute("href", `/showtimes/${showtimeDay2Id}/seats`);
    expect(within(day1Link).getByText("21/12/2026 19:30 · 2D")).toBeInTheDocument();
    expect(within(day2Link).getByText("22/12/2026 19:30 · 2D")).toBeInTheDocument();
  });

  it("B8: carries cinemaClusterId, date, format, and timeSlot onto movie detail links on page 1 while keeping full fromSearch", () => {
    const fullFromSearch =
      "?q=dao&cinemaClusterId=11111111-1111-4111-8111-111111111111&date=2026-12-22&format=imax&timeSlot=evening&sort=title&page=3";
    render(
      <MemoryRouter initialEntries={[`/${fullFromSearch}`]}>
        <Routes>
          <Route
            path="/"
            element={
              <MovieDiscoveryCard
                movie={MOVIE_ALPHA}
                fromSearch={fullFromSearch}
                isOperationalView={false}
              />
            }
          />
          <Route path="/movies/:movieId" element={<LocationStateEcho />} />
        </Routes>
      </MemoryRouter>,
    );

    const expectedHref = `/movies/${MOVIE_ALPHA.id}?cinemaClusterId=11111111-1111-4111-8111-111111111111&date=2026-12-22&format=imax&timeSlot=evening`;
    const posterLink = screen.getByRole("link", {
      name: /poster phim đào, phở và piano/i,
    });
    const titleLink = screen.getByRole("link", { name: "Đào, Phở và Piano" });
    const detailLink = screen.getByRole("link", { name: /xem chi tiết/i });

    expect(posterLink).toHaveAttribute("href", expectedHref);
    expect(titleLink).toHaveAttribute("href", expectedHref);
    expect(detailLink).toHaveAttribute("href", expectedHref);

    fireEvent.click(detailLink);
    expect(screen.getByTestId("detail-echo")).toHaveTextContent(
      `${expectedHref}:{"fromSearch":"${fullFromSearch}"}`,
    );
  });
});

describe("B9: DiscoverySearchAutocomplete (PUB-02 & COMMON-11)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /**
   * @param {{
   *   fromSearch?: string,
   *   filters?: {
   *     cinemaClusterId?: string,
   *     date?: string,
   *     format?: string,
   *     timeSlot?: string,
   *   },
   *   onSubmitSearch?: import("vitest").Mock,
   * }} [options]
   */
  function renderAutocomplete({
    fromSearch = "?format=2d",
    filters = { format: "2d" },
    onSubmitSearch = vi.fn(),
  } = {}) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[`/${fromSearch}`]}>
          <Routes>
            <Route
              path="/"
              element={
                <DiscoverySearchAutocomplete
                  initialQuery=""
                  filters={filters}
                  fromSearch={fromSearch}
                  onSubmitSearch={onSubmitSearch}
                />
              }
            />
            <Route path="/movies/:movieId" element={<LocationStateEcho />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it("B9: skips PUB-02 for < 2 trimmed chars, groups movie & showtime suggestions by movieId with Phim badges, and supports keyboard navigation", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [
            {
              kind: "movie",
              id: MOVIE_ALPHA.id,
              movieId: MOVIE_ALPHA.id,
              label: "Đào, Phở và Piano",
              showtime: null,
            },
            {
              kind: "showtime",
              id: MOVIE_ALPHA.upcomingShowtimes[0].id,
              movieId: MOVIE_ALPHA.id,
              label: "Đào, Phở và Piano — Cinema Quận 1 (09:30 · 2D)",
              showtime: MOVIE_ALPHA.upcomingShowtimes[0],
            },
            {
              kind: "showtime",
              id: MOVIE_BETA.upcomingShowtimes[0].id,
              movieId: MOVIE_BETA.id,
              label: "Biệt Đội Ánh Sáng — Cinema Quận 1 (18:00 · 3D)",
              showtime: MOVIE_BETA.upcomingShowtimes[0],
            },
          ],
        }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      ),
    );

    const onSubmitSearch = vi.fn();
    renderAutocomplete({ onSubmitSearch });

    const combobox = screen.getByRole("combobox");
    expect(combobox).toHaveAttribute(
      "placeholder",
      "Tìm tên phim hoặc rạp chiếu...",
    );
    // 1 char (plus spaces) -> must NOT call PUB-02
    fireEvent.change(combobox, { target: { value: " D " } });
    await new Promise((resolve) => setTimeout(resolve, 260));
    expect(fetchSpy).not.toHaveBeenCalled();

    // Explicit submit with 1 char supports PUB-01 q (1-100)
    fireEvent.click(screen.getByRole("button", { name: /^tìm$/i }));
    expect(onSubmitSearch).toHaveBeenCalledWith("D");

    // >= 2 chars -> calls PUB-02 after 200ms debounce with active filter
    fireEvent.change(combobox, { target: { value: "Đào" } });
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalled();
    });
    const calledUrl = String(fetchSpy.mock.calls[0][0]);
    expect(calledUrl).toContain("/movies/suggestions");
    expect(calledUrl).toContain("q=%C4%90%C3%A0o");
    expect(calledUrl).toContain("format=2d");

    await waitFor(() => {
      expect(screen.getByRole("listbox")).toBeInTheDocument();
    });
    // 3 raw suggestions sharing MOVIE_ALPHA merge into 2 unique movie options
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[0]).toHaveTextContent("Đào, Phở và Piano");
    expect(options[0]).toHaveTextContent("Cinema Quận 1");
    expect(options[1]).toHaveTextContent("Biệt Đội Ánh Sáng");
    expect(screen.getAllByText("Phim")).toHaveLength(2);
    expect(screen.queryByText("Suất chiếu")).not.toBeInTheDocument();

    // ArrowDown twice -> second option (MOVIE_BETA), Escape closes, reopen & ArrowDown -> MOVIE_ALPHA detail
    fireEvent.keyDown(combobox, { key: "ArrowDown" });
    fireEvent.keyDown(combobox, { key: "ArrowDown" });
    expect(combobox).toHaveAttribute("aria-activedescendant");
    fireEvent.keyDown(combobox, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    fireEvent.focus(combobox);
    await waitFor(() => {
      expect(screen.getByRole("listbox")).toBeInTheDocument();
    });
    fireEvent.keyDown(combobox, { key: "ArrowDown" });
    fireEvent.keyDown(combobox, { key: "Enter" });

    expect(screen.getByTestId("detail-echo")).toHaveTextContent(
      `/movies/${MOVIE_ALPHA.id}?format=2d:{"fromSearch":"?format=2d"}`,
    );
  });

  it("B9: clicking a showtime-matched suggestion navigates to movie detail (SCR-PUB-02), and renders COMMON-11 on 429", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            items: [
              {
                kind: "showtime",
                id: MOVIE_ALPHA.upcomingShowtimes[0].id,
                movieId: MOVIE_ALPHA.id,
                label: "Đào, Phở và Piano — Cinema Quận 1 (09:30 · 2D)",
                showtime: MOVIE_ALPHA.upcomingShowtimes[0],
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
            message: "Too many suggestions requests",
            requestId: "req-429",
          }),
          {
            status: 429,
            headers: {
              "content-type": "application/json",
              "retry-after": "15",
            },
          },
        ),
      );

    // Clicking a showtime-matched movie option routes to /movies/:movieId (SCR-PUB-02) carrying showtime filters
    const fullFromSearch =
      "?q=dao&cinemaClusterId=11111111-1111-4111-8111-111111111111&date=2026-12-22&format=imax&timeSlot=evening&sort=title&page=2";
    const firstView = renderAutocomplete({
      fromSearch: fullFromSearch,
      filters: {
        cinemaClusterId: "11111111-1111-4111-8111-111111111111",
        date: "2026-12-22",
        format: "imax",
        timeSlot: "evening",
      },
    });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Quận 1" } });
    await waitFor(() => {
      expect(screen.getByRole("option")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("option"));
    expect(screen.getByTestId("detail-echo")).toHaveTextContent(
      `/movies/${MOVIE_ALPHA.id}?cinemaClusterId=11111111-1111-4111-8111-111111111111&date=2026-12-22&format=imax&timeSlot=evening:{"fromSearch":"${fullFromSearch}"}`,
    );
    firstView.unmount();

    // 429 RATE_LIMIT_EXCEEDED -> COMMON-11 notice with retry-after wait duration
    renderAutocomplete();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Quận 1 C" } });
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/15 giây/);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe("B10: SCR-PUB-01 HomePage filters, sort, pagination, Mobile Filter Sheet & UI states", () => {
  afterEach(() => {
    vi.useRealTimers();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  const CLUSTERS = [
    { id: "11111111-1111-4111-8111-111111111111", name: "Cinema Quận 1" },
    { id: "22222222-2222-4222-8222-222222222222", name: "Cinema Thủ Đức" },
  ];

  /**
   * @param {{
   *   initialEntries?: string[],
   *   initialAuthState?: any,
   * }} [options]
   */
  function renderHomeRoute({
    initialEntries = ["/"],
    initialAuthState = {
      status: /** @type {const} */ ("unauthenticated"),
      accessToken: null,
      expiresAt: null,
      user: null,
      lastReason: null,
      refreshBlocked: false,
    },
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
      requestAuthorized: vi.fn(),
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

  it("B10: keeps initial filters unset, displays DB-REV-01 timeSlot options, syncs filters/sort/page to URL, and resets page=1 on filter change", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/cinema-clusters")) {
        return new Response(
          JSON.stringify({ items: CLUSTERS, page: 1, pageSize: 100, totalItems: 2 }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          items: [MOVIE_ALPHA],
          page: url.includes("page=2") ? 2 : 1,
          pageSize: 12,
          totalItems: 25,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const { router } = renderHomeRoute({ initialEntries: ["/?page=2"] });

    // COMMON-02 loading skeleton initially
    expect(
      screen.getByLabelText(/đang tải danh sách phim/i),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("Đào, Phở và Piano")).toBeInTheDocument();
    });
    expect(
      screen.getByRole("heading", { level: 1, name: /khám phá phim và suất chiếu/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/đang chiếu & lịch chiếu/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/tìm kiếm phim, lọc theo rạp/i),
    ).not.toBeInTheDocument();

    const searchForm = screen.getByRole("search");
    const controlsCard = searchForm.closest("div.rounded-xl.border");
    expect(controlsCard).not.toBeNull();
    expect(controlsCard?.contains(screen.getByLabelText(/^rạp$/i))).toBe(true);

    const grid = screen.getByText("Đào, Phở và Piano").closest("div.grid");
    expect(grid?.className).toContain("grid-cols-1");
    expect(grid?.className).toContain(
      "md:grid-cols-[repeat(auto-fill,minmax(270px,1fr))]",
    );

    // All filters unset initially; timeSlot reflects DB-REV-01
    const cinemaSelect = screen.getByLabelText(/^rạp$/i);
    const dateInput = screen.getByLabelText(/^ngày$/i);
    const formatSelect = screen.getByLabelText(/^định dạng$/i);
    const timeSlotSelect = screen.getByLabelText(/^khung giờ$/i);
    const sortSelect = screen.getByLabelText(/^sắp xếp$/i);

    expect(cinemaSelect).toHaveValue("");
    expect(dateInput).toHaveValue("");
    expect(formatSelect).toHaveValue("");
    expect(timeSlotSelect).toHaveValue("");
    expect(sortSelect).toHaveValue("nextShowtime");

    expect(
      within(timeSlotSelect).getByRole("option", { name: /05:00–12:00/i }),
    ).toBeInTheDocument();
    expect(
      within(timeSlotSelect).getByRole("option", { name: /22:00–05:00/i }),
    ).toBeInTheDocument();

    // Changing filter on page 2 resets page=1 and updates URL + calls PUB-01
    fireEvent.change(formatSelect, { target: { value: "imax" } });
    await waitFor(() => {
      expect(router.state.location.search).toBe("?format=imax");
    });

    fireEvent.change(timeSlotSelect, { target: { value: "late" } });
    fireEvent.change(sortSelect, { target: { value: "title" } });
    await waitFor(() => {
      expect(router.state.location.search).toContain("format=imax");
      expect(router.state.location.search).toContain("timeSlot=late");
      expect(router.state.location.search).toContain("sort=title");
    });

    // Pagination next page preserves filters
    fireEvent.click(screen.getByRole("button", { name: /trang sau/i }));
    await waitFor(() => {
      expect(router.state.location.search).toContain("page=2");
    });

    expect(
      fetchSpy.mock.calls.some(([url]) =>
        String(url).includes("/movies?") && String(url).includes("timeSlot=late"),
      ),
    ).toBe(true);
  });

  it("B10: supports Mobile Filter Sheet Dialog apply/reset flow", () => {
    const onChange = vi.fn();
    const onReset = vi.fn();

    render(
      <DiscoveryFilterBar
        clusters={CLUSTERS}
        values={{
          cinemaClusterId: "",
          date: "",
          format: "",
          timeSlot: "",
          sort: "nextShowtime",
        }}
        hasActiveFilters={true}
        onChange={onChange}
        onReset={onReset}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^bộ lọc/i }));
    const dialog = screen.getByRole("dialog", { name: /bộ lọc suất chiếu/i });
    expect(dialog).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText(/^định dạng$/i), {
      target: { value: "3d" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^khung giờ$/i), {
      target: { value: "evening" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /áp dụng/i }));

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ format: "3d", timeSlot: "evening" }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^bộ lọc/i }));
    const reopened = screen.getByRole("dialog", { name: /bộ lọc suất chiếu/i });
    fireEvent.click(
      within(reopened).getByRole("button", { name: /xóa bộ lọc/i }),
    );
    expect(onReset).toHaveBeenCalled();
  });

  it("B10: distinguishes empty catalog vs filter no-match (COMMON-04), supports retry on load error (COMMON-05), handles 422 (COMMON-06), and displays operational read-only banner", async () => {
    let mode = "empty-catalog";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/cinema-clusters")) {
        return new Response(
          JSON.stringify({ items: CLUSTERS, page: 1, pageSize: 100, totalItems: 2 }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (mode === "error-500") {
        return new Response(
          JSON.stringify({
            code: ERROR_CODES.INTERNAL_ERROR,
            message: "Database unavailable",
            requestId: "req-500",
          }),
          { status: 500, headers: { "content-type": "application/json" } },
        );
      }
      if (mode === "error-422") {
        return new Response(
          JSON.stringify({
            code: ERROR_CODES.VALIDATION_ERROR,
            message: "Invalid date",
            details: [{ field: "date", message: "Invalid date" }],
            requestId: "req-422",
          }),
          { status: 422, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          items: mode === "has-movie" ? [MOVIE_ALPHA] : [],
          page: 1,
          pageSize: 12,
          totalItems: mode === "has-movie" ? 1 : 0,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    // 1) Empty catalog (no filters) -> no Xóa bộ lọc action
    const emptyCatalogView = renderHomeRoute({ initialEntries: ["/"] });
    await waitFor(() => {
      expect(screen.getByText(/chưa có phim đang mở/i)).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: /xóa bộ lọc/i }),
    ).not.toBeInTheDocument();
    emptyCatalogView.unmount();

    // 2) Filter no-match -> shows Xóa bộ lọc button and resets to unfiltered list
    mode = "empty-filtered";
    const filteredView = renderHomeRoute({
      initialEntries: ["/?format=imax"],
    });
    await waitFor(() => {
      expect(screen.getByText(/không tìm thấy phim phù hợp/i)).toBeInTheDocument();
    });
    mode = "has-movie";
    fireEvent.click(screen.getAllByRole("button", { name: /xóa bộ lọc/i })[0]);
    await waitFor(() => {
      expect(screen.getByText("Đào, Phở và Piano")).toBeInTheDocument();
    });
    filteredView.unmount();

    // 3) 500 Load error -> COMMON-05 with Thử tải lại
    mode = "error-500";
    const errorView = renderHomeRoute({ initialEntries: ["/"] });
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/không thể tải dữ liệu/i);
    });
    mode = "has-movie";
    fireEvent.click(screen.getByRole("button", { name: /thử tải lại/i }));
    await waitFor(() => {
      expect(screen.getByText("Đào, Phở và Piano")).toBeInTheDocument();
    });
    errorView.unmount();

    // 4) 422 Invalid filter -> COMMON-06 + operational role read-only banner
    mode = "error-422";
    renderHomeRoute({
      initialEntries: ["/?date=2026-02-30"],
      initialAuthState: {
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
      },
    });
    await waitFor(() => {
      expect(screen.getByText(/chỉ xem công khai/i)).toBeInTheDocument();
      expect(screen.getByText(/bộ lọc không hợp lệ/i)).toBeInTheDocument();
    });
  });

  it("B10 (hide-past-showtimes): enforces Asia/Ho_Chi_Minh today min date on desktop and Mobile Filter Sheet date inputs", () => {
    // 2026-12-21T17:30:00Z = 2026-12-22 00:30 ICT (next calendar day in Asia/Ho_Chi_Minh vs UTC)
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T17:30:00.000Z"));

    render(
      <DiscoveryFilterBar
        clusters={CLUSTERS}
        values={{
          cinemaClusterId: "",
          date: "",
          format: "",
          timeSlot: "",
          sort: "nextShowtime",
        }}
        hasActiveFilters={false}
        onChange={vi.fn()}
        onReset={vi.fn()}
      />,
    );

    const desktopDateInput = screen.getByLabelText(/^ngày$/i);
    expect(desktopDateInput).toHaveAttribute("min", "2026-12-22");

    fireEvent.click(screen.getByRole("button", { name: /^bộ lọc/i }));
    const dialog = screen.getByRole("dialog", { name: /bộ lọc suất chiếu/i });
    const mobileDateInput = within(dialog).getByLabelText(/^ngày$/i);
    expect(mobileDateInput).toHaveAttribute("min", "2026-12-22");
  });
});
