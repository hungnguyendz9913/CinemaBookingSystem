import { describe, expect, it, vi } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";

const MOVIE_ID_1 = "cccc1111-1111-4111-8111-111111111111";
const CINEMA_ID_1 = "11111111-1111-4111-8111-111111111111";
const GENRE_ID_1 = "bbbb1111-1111-4111-8111-111111111111";
const SHOWTIME_ID_1 = "91111111-1111-4111-8111-111111111111";

async function loadPublicDiscoveryService() {
  return import("../../src/services/public-discovery-service.js");
}

function createRepositoryMock(overrides = {}) {
  return {
    listPublicMovies: vi.fn(),
    listSuggestions: vi.fn(),
    listPublicCinemaClusters: vi.fn(),
    findPublicMovieById: vi.fn(),
    listPublicShowtimes: vi.fn(),
    ...overrides,
  };
}

describe("Core public discovery service unit tests (PUB-01 B1)", () => {
  it("listPublicMovies forwards default pagination and sort=nextShowtime and maps allowlisted DiscoveryMovie DTOs", async () => {
    const { createPublicDiscoveryService } = await loadPublicDiscoveryService();
    const scheduledStart = new Date("2026-12-21T12:00:00.000Z");

    const repo = createRepositoryMock({
      listPublicMovies: vi.fn().mockResolvedValue({
        items: [
          {
            id: MOVIE_ID_1,
            title: "Dòng Sông Ký Ức",
            poster_url: null,
            description: "Should not leak in DiscoveryMovie",
            duration_minutes: 112,
            is_active: true,
            genres: [{ id: GENRE_ID_1, name: "Tâm lý", created_at: new Date() }],
            upcomingShowtimes: [
              {
                id: SHOWTIME_ID_1,
                movie_id: MOVIE_ID_1,
                movie_title: "Dòng Sông Ký Ức",
                cinema_id: CINEMA_ID_1,
                cinema_name: "Cinema Quận 1",
                room_name: "Phòng 01",
                scheduled_start: scheduledStart,
                format: "2d",
                bookable: true,
                status: "on_sale",
              },
            ],
          },
        ],
        totalItems: 1,
      }),
    });

    const service = createPublicDiscoveryService({
      publicDiscoveryRepository: repo,
    });
    const result = await service.listPublicMovies({});

    expect(repo.listPublicMovies).toHaveBeenCalledWith({
      page: 1,
      pageSize: 20,
      sort: "nextShowtime",
      search: undefined,
      cinemaClusterId: undefined,
      date: undefined,
      format: undefined,
      timeSlot: undefined,
    });

    expect(result).toEqual({
      items: [
        {
          id: MOVIE_ID_1,
          title: "Dòng Sông Ký Ức",
          posterUrl: null,
          genres: [{ id: GENRE_ID_1, name: "Tâm lý" }],
          upcomingShowtimes: [
            {
              id: SHOWTIME_ID_1,
              movieId: MOVIE_ID_1,
              movieTitle: "Dòng Sông Ký Ức",
              cinema: { id: CINEMA_ID_1, name: "Cinema Quận 1" },
              roomName: "Phòng 01",
              scheduledStart: "2026-12-21T12:00:00.000Z",
              format: "2d",
              bookable: true,
            },
          ],
        },
      ],
      page: 1,
      pageSize: 20,
      totalItems: 1,
    });
    expect("description" in result.items[0]).toBe(false);
    expect("durationMinutes" in result.items[0]).toBe(false);
    expect("is_active" in result.items[0]).toBe(false);
    expect("status" in result.items[0].upcomingShowtimes[0]).toBe(false);
  });

  it("listPublicMovies preserves empty upcomingShowtimes and supports sort=title", async () => {
    const { createPublicDiscoveryService } = await loadPublicDiscoveryService();
    const repo = createRepositoryMock({
      listPublicMovies: vi.fn().mockResolvedValue({
        items: [
          {
            id: MOVIE_ID_1,
            title: "Alpha",
            poster_url: "https://res.cloudinary.com/demo/image/upload/v1/a.jpg",
            genres: [],
            upcomingShowtimes: [],
          },
        ],
        totalItems: 1,
      }),
    });

    const service = createPublicDiscoveryService({
      publicDiscoveryRepository: repo,
    });
    const result = await service.listPublicMovies({
      page: 2,
      pageSize: 5,
      sort: "title",
    });

    expect(repo.listPublicMovies).toHaveBeenCalledWith({
      page: 2,
      pageSize: 5,
      sort: "title",
      search: undefined,
      cinemaClusterId: undefined,
      date: undefined,
      format: undefined,
      timeSlot: undefined,
    });
    expect(result.items[0].upcomingShowtimes).toEqual([]);
    expect(result.page).toBe(2);
    expect(result.pageSize).toBe(5);
  });

  it("B2: listPublicMovies builds normalized Vietnamese search params and forwards combined showtime filters", async () => {
    const { createPublicDiscoveryService } = await loadPublicDiscoveryService();
    const repo = createRepositoryMock({
      listPublicMovies: vi.fn().mockResolvedValue({
        items: [],
        totalItems: 0,
      }),
    });

    const service = createPublicDiscoveryService({
      publicDiscoveryRepository: repo,
    });
    const result = await service.listPublicMovies({
      q: "  Đào Phở  ",
      cinemaClusterId: CINEMA_ID_1,
      date: "2026-12-25",
      format: "imax",
      timeSlot: "late",
      sort: "title",
    });

    expect(repo.listPublicMovies).toHaveBeenCalledWith({
      page: 1,
      pageSize: 20,
      sort: "title",
      search: expect.objectContaining({
        rawTrimmed: "Đào Phở",
        normalizedQuery: "dao pho",
        tsQueryText: "dao:* & pho:*",
        hasWildcardChars: false,
      }),
      cinemaClusterId: CINEMA_ID_1,
      date: "2026-12-25",
      format: "imax",
      timeSlot: "late",
    });
    expect(result).toEqual({
      items: [],
      page: 1,
      pageSize: 20,
      totalItems: 0,
    });
  });

  it("B3: listSuggestions builds normalized search params, prioritizes movie before showtime up to limit, and formats ICT labels", async () => {
    const { createPublicDiscoveryService } = await loadPublicDiscoveryService();
    const scheduledStart = new Date("2026-12-25T12:30:00.000Z"); // 19:30 ICT

    const repo = createRepositoryMock({
      listSuggestions: vi.fn().mockResolvedValue({
        movies: [
          {
            id: MOVIE_ID_1,
            title: "Đào, Phở và Piano",
          },
        ],
        showtimes: [
          {
            id: SHOWTIME_ID_1,
            movie_id: MOVIE_ID_1,
            movie_title: "Đào, Phở và Piano",
            cinema_id: CINEMA_ID_1,
            cinema_name: "Cinema Quận 1",
            room_name: "Phòng 01",
            scheduled_start: scheduledStart,
            format: "2d",
            bookable: true,
          },
          {
            id: "92222222-2222-4222-8222-222222222222",
            movie_id: MOVIE_ID_1,
            movie_title: "Đào, Phở và Piano",
            cinema_id: CINEMA_ID_1,
            cinema_name: "Cinema Quận 1",
            room_name: "Phòng 02",
            scheduled_start: new Date("2026-12-25T14:00:00.000Z"),
            format: "imax",
            bookable: true,
          },
        ],
      }),
    });

    const service = createPublicDiscoveryService({
      publicDiscoveryRepository: repo,
    });
    const result = await service.listSuggestions({
      q: "  Đào Phở  ",
      limit: 2,
      cinemaClusterId: CINEMA_ID_1,
      format: "2d",
    });

    expect(repo.listSuggestions).toHaveBeenCalledWith({
      search: expect.objectContaining({
        rawTrimmed: "Đào Phở",
        normalizedQuery: "dao pho",
        tsQueryText: "dao:* & pho:*",
      }),
      limit: 2,
      cinemaClusterId: CINEMA_ID_1,
      date: undefined,
      format: "2d",
      timeSlot: undefined,
    });

    expect(result).toEqual({
      items: [
        {
          kind: "movie",
          id: MOVIE_ID_1,
          movieId: MOVIE_ID_1,
          label: "Đào, Phở và Piano",
          showtime: null,
        },
        {
          kind: "showtime",
          id: SHOWTIME_ID_1,
          movieId: MOVIE_ID_1,
          label: "Đào, Phở và Piano — Cinema Quận 1 (19:30 · 2D)",
          showtime: {
            id: SHOWTIME_ID_1,
            movieId: MOVIE_ID_1,
            movieTitle: "Đào, Phở và Piano",
            cinema: { id: CINEMA_ID_1, name: "Cinema Quận 1" },
            roomName: "Phòng 01",
            scheduledStart: "2026-12-25T12:30:00.000Z",
            format: "2d",
            bookable: true,
          },
        },
      ],
    });
  });

  it("B4: listPublicCinemaClusters forwards pagination/q and maps allowlisted CinemaOption DTOs ({ id, name } only)", async () => {
    const { createPublicDiscoveryService } = await loadPublicDiscoveryService();
    const repo = createRepositoryMock({
      listPublicCinemaClusters: vi.fn().mockResolvedValue({
        items: [
          {
            id: CINEMA_ID_1,
            name: "Cinema Quận 1",
            location: "123 Lê Lợi",
            is_active: true,
            created_at: new Date(),
          },
        ],
        totalItems: 1,
      }),
    });

    const service = createPublicDiscoveryService({
      publicDiscoveryRepository: repo,
    });
    const result = await service.listPublicCinemaClusters({
      page: 1,
      pageSize: 10,
      q: "Quận 1",
    });

    expect(repo.listPublicCinemaClusters).toHaveBeenCalledWith({
      page: 1,
      pageSize: 10,
      q: "Quận 1",
    });
    expect(result).toEqual({
      items: [{ id: CINEMA_ID_1, name: "Cinema Quận 1" }],
      page: 1,
      pageSize: 10,
      totalItems: 1,
    });
    expect("location" in result.items[0]).toBe(false);
    expect("is_active" in result.items[0]).toBe(false);
    expect("created_at" in result.items[0]).toBe(false);
  });

  it("B6: listPublicShowtimes forwards filters/pagination and maps allowlisted ShowtimeCard DTOs preserving bookable cutoff", async () => {
    const { createPublicDiscoveryService } = await loadPublicDiscoveryService();
    const SHOWTIME_ID_2 = "92222222-2222-4222-8222-222222222222";
    const repo = createRepositoryMock({
      listPublicShowtimes: vi.fn().mockResolvedValue({
        items: [
          {
            id: SHOWTIME_ID_1,
            movie_id: MOVIE_ID_1,
            movie_title: "Đào, Phở và Piano",
            cinema_id: CINEMA_ID_1,
            cinema_name: "Cinema Quận 1",
            room_name: "Phòng 01",
            scheduled_start: new Date("2026-12-27T15:30:00.000Z"),
            format: "imax",
            bookable: true,
            status: "on_sale",
            seat_map_version_id: "should-not-leak",
          },
          {
            id: SHOWTIME_ID_2,
            movie_id: MOVIE_ID_1,
            movie_title: "Đào, Phở và Piano",
            cinema_id: CINEMA_ID_1,
            cinema_name: "Cinema Quận 1",
            room_name: "Phòng 02",
            scheduled_start: new Date("2026-12-26T10:00:00.000Z"),
            format: "2d",
            bookable: false,
            status: "completed",
          },
        ],
        totalItems: 2,
      }),
    });

    const service = createPublicDiscoveryService({
      publicDiscoveryRepository: repo,
    });
    const result = await service.listPublicShowtimes({
      movieId: MOVIE_ID_1,
      cinemaClusterId: CINEMA_ID_1,
      date: "2026-12-27",
      format: "imax",
      timeSlot: "late",
    });

    expect(repo.listPublicShowtimes).toHaveBeenCalledWith({
      page: 1,
      pageSize: 20,
      movieId: MOVIE_ID_1,
      cinemaClusterId: CINEMA_ID_1,
      date: "2026-12-27",
      format: "imax",
      timeSlot: "late",
    });
    expect(result).toEqual({
      items: [
        {
          id: SHOWTIME_ID_1,
          movieId: MOVIE_ID_1,
          movieTitle: "Đào, Phở và Piano",
          cinema: { id: CINEMA_ID_1, name: "Cinema Quận 1" },
          roomName: "Phòng 01",
          scheduledStart: "2026-12-27T15:30:00.000Z",
          format: "imax",
          bookable: true,
        },
        {
          id: SHOWTIME_ID_2,
          movieId: MOVIE_ID_1,
          movieTitle: "Đào, Phở và Piano",
          cinema: { id: CINEMA_ID_1, name: "Cinema Quận 1" },
          roomName: "Phòng 02",
          scheduledStart: "2026-12-26T10:00:00.000Z",
          format: "2d",
          bookable: false,
        },
      ],
      page: 1,
      pageSize: 20,
      totalItems: 2,
    });
    expect("status" in result.items[0]).toBe(false);
    expect("seat_map_version_id" in result.items[0]).toBe(false);
  });

  it("B5: getPublicMovieById returns allowlisted MovieDetail DTO for active movie", async () => {
    const { createPublicDiscoveryService } = await loadPublicDiscoveryService();
    const repo = createRepositoryMock({
      findPublicMovieById: vi.fn().mockResolvedValue({
        id: MOVIE_ID_1,
        title: "Đào, Phở và Piano",
        poster_url: null,
        description: "Historical drama",
        duration_minutes: 100,
        is_active: true,
        status: "active",
        genres: [{ id: GENRE_ID_1, name: "Tâm lý", created_at: new Date() }],
      }),
    });

    const service = createPublicDiscoveryService({
      publicDiscoveryRepository: repo,
    });
    const detail = await service.getPublicMovieById(MOVIE_ID_1);

    expect(repo.findPublicMovieById).toHaveBeenCalledWith(MOVIE_ID_1);
    expect(detail).toEqual({
      id: MOVIE_ID_1,
      title: "Đào, Phở và Piano",
      posterUrl: null,
      genres: [{ id: GENRE_ID_1, name: "Tâm lý" }],
      description: "Historical drama",
      durationMinutes: 100,
    });
    expect("is_active" in detail).toBe(false);
    expect("status" in detail).toBe(false);
  });

  it("B5: getPublicMovieById throws 404 RESOURCE_NOT_FOUND when repository returns null", async () => {
    const { createPublicDiscoveryService } = await loadPublicDiscoveryService();
    const repo = createRepositoryMock({
      findPublicMovieById: vi.fn().mockResolvedValue(null),
    });

    const service = createPublicDiscoveryService({
      publicDiscoveryRepository: repo,
    });

    await expect(service.getPublicMovieById(MOVIE_ID_1)).rejects.toMatchObject({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
    });
  });

  it("B7: toShowtimeCardDto normalizes ISO strings and listPublicShowtimes handles default empty args", async () => {
    const { createPublicDiscoveryService, toShowtimeCardDto } =
      await loadPublicDiscoveryService();
    const card = toShowtimeCardDto({
      id: SHOWTIME_ID_1,
      movie_id: MOVIE_ID_1,
      movie_title: "River",
      cinema_id: CINEMA_ID_1,
      cinema_name: "Riverside",
      room_name: "Room 1",
      scheduled_start: "2026-12-20T12:00:00+00:00",
      format: "2d",
      bookable: false,
    });

    expect(card).toEqual({
      id: SHOWTIME_ID_1,
      movieId: MOVIE_ID_1,
      movieTitle: "River",
      cinema: { id: CINEMA_ID_1, name: "Riverside" },
      roomName: "Room 1",
      scheduledStart: "2026-12-20T12:00:00.000Z",
      format: "2d",
      bookable: false,
    });

    const repo = createRepositoryMock({
      listPublicShowtimes: vi.fn().mockResolvedValue({ items: [], totalItems: 0 }),
    });
    const service = createPublicDiscoveryService({
      publicDiscoveryRepository: repo,
    });
    const emptyPage = await service.listPublicShowtimes();

    expect(repo.listPublicShowtimes).toHaveBeenCalledWith({
      page: 1,
      pageSize: 20,
      movieId: undefined,
      cinemaClusterId: undefined,
      date: undefined,
      format: undefined,
      timeSlot: undefined,
    });
    expect(emptyPage).toEqual({
      items: [],
      page: 1,
      pageSize: 20,
      totalItems: 0,
    });
  });

  it("B8 (hide-past-showtimes): repository filter builder restricts default PUB-05 & filtered PUB-01/PUB-02 to Asia/Ho_Chi_Minh today onwards while keeping explicit date and default lookups unbounded", async () => {
    const repoMod = await import(
      "../../src/repositories/public-discovery-repository.js"
    );

    expect(typeof repoMod.START_OF_TODAY_ICT_SQL).toBe("string");
    expect(repoMod.START_OF_TODAY_ICT_SQL).toContain("Asia/Ho_Chi_Minh");
    expect(repoMod.START_OF_TODAY_ICT_SQL).toContain("clock_timestamp()");

    const defaultClause = repoMod.buildShowtimeFilterClause(
      {},
      "s",
      "cc",
      { fromTodayIfNoDate: true },
    );
    expect(defaultClause.sql).toContain("s.scheduled_start >=");
    expect(defaultClause.sql).toContain(repoMod.START_OF_TODAY_ICT_SQL);
    expect(defaultClause.bindings).toEqual([]);

    const filterNoDateClause = repoMod.buildShowtimeFilterClause(
      { format: "2d", cinemaClusterId: CINEMA_ID_1 },
      "s",
      "cc",
      { fromTodayIfNoDate: true },
    );
    expect(filterNoDateClause.sql).toContain("s.scheduled_start >=");
    expect(filterNoDateClause.sql).toContain("s.format = ?");
    expect(filterNoDateClause.bindings).toEqual([CINEMA_ID_1, "2d"]);

    const explicitDateClause = repoMod.buildShowtimeFilterClause(
      { date: "2026-12-20", format: "2d" },
      "s",
      "cc",
      { fromTodayIfNoDate: true },
    );
    expect(explicitDateClause.sql).not.toContain("clock_timestamp()");
    expect(explicitDateClause.bindings).toHaveLength(3);

    const singleLookupClause = repoMod.buildShowtimeFilterClause({}, "s", "cc");
    expect(singleLookupClause.sql).toBe("");
    expect(singleLookupClause.bindings).toEqual([]);
  });
});
