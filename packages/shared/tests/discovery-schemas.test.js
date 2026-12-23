import { describe, expect, it } from "vitest";
import * as sharedRoot from "@cinema-booking-system/shared";
import * as contracts from "@cinema-booking-system/shared/contracts";
import * as domain from "@cinema-booking-system/shared/domain";
import * as formatters from "@cinema-booking-system/shared/formatters";
import * as schemas from "@cinema-booking-system/shared/schemas";

const VALID_MOVIE_ID = "00000000-0000-4000-8000-000000000001";
const VALID_CINEMA_ID = "00000000-0000-4000-8000-000000000002";
const VALID_GENRE_ID = "00000000-0000-4000-8000-000000000003";
const VALID_SHOWTIME_ID = "00000000-0000-4000-8000-000000000005";

const SAMPLE_SHOWTIME_CARD = {
  id: VALID_SHOWTIME_ID,
  movieId: VALID_MOVIE_ID,
  movieTitle: "River",
  cinema: { id: VALID_CINEMA_ID, name: "Riverside" },
  roomName: "Room 1",
  scheduledStart: "2026-12-20T12:00:00Z",
  format: "2d",
  bookable: true,
};

describe("packages/shared discovery contracts", () => {
  it("exposes frozen canonical showtime statuses, formats, time slots, and sort options", () => {
    expect(contracts.SHOWTIME_STATUSES).toEqual({
      DRAFT: "draft",
      ON_SALE: "on_sale",
      STARTED: "started",
      COMPLETED: "completed",
    });
    expect(contracts.SHOWTIME_STATUS_LIST).toEqual([
      "draft",
      "on_sale",
      "started",
      "completed",
    ]);
    expect(Object.isFrozen(contracts.SHOWTIME_STATUSES)).toBe(true);
    expect(Object.isFrozen(contracts.SHOWTIME_STATUS_LIST)).toBe(true);

    expect(contracts.SHOWTIME_FORMATS).toEqual({
      TWO_D: "2d",
      THREE_D: "3d",
      IMAX: "imax",
    });
    expect(contracts.SHOWTIME_FORMAT_LIST).toEqual(["2d", "3d", "imax"]);
    expect(Object.isFrozen(contracts.SHOWTIME_FORMATS)).toBe(true);

    expect(contracts.TIME_SLOTS).toEqual({
      MORNING: "morning",
      AFTERNOON: "afternoon",
      EVENING: "evening",
      LATE: "late",
    });
    expect(contracts.TIME_SLOT_LIST).toEqual([
      "morning",
      "afternoon",
      "evening",
      "late",
    ]);
    expect(Object.isFrozen(contracts.TIME_SLOTS)).toBe(true);

    expect(contracts.DISCOVERY_SORT_OPTIONS).toEqual({
      NEXT_SHOWTIME: "nextShowtime",
      TITLE: "title",
    });
    expect(contracts.DISCOVERY_SORT_OPTION_LIST).toEqual([
      "nextShowtime",
      "title",
    ]);
    expect(Object.isFrozen(contracts.DISCOVERY_SORT_OPTIONS)).toBe(true);
  });
});

describe("packages/shared discovery DTO schemas", () => {
  it("validates CinemaOption, MovieCard, ShowtimeCard, DiscoveryMovie, MovieDetail, and Suggestion strictly", () => {
    expect(
      schemas.cinemaOptionSchema.parse({
        id: VALID_CINEMA_ID,
        name: "Riverside",
      }),
    ).toEqual({ id: VALID_CINEMA_ID, name: "Riverside" });
    expect(
      schemas.cinemaOptionSchema.safeParse({
        id: VALID_CINEMA_ID,
        name: "Riverside",
        location: "Q1",
      }).success,
    ).toBe(false);

    const movieCard = {
      id: VALID_MOVIE_ID,
      title: "River",
      posterUrl: null,
      genres: [{ id: VALID_GENRE_ID, name: "Drama" }],
    };
    expect(schemas.movieCardSchema.parse(movieCard)).toEqual(movieCard);

    expect(schemas.showtimeCardSchema.parse(SAMPLE_SHOWTIME_CARD)).toEqual(
      SAMPLE_SHOWTIME_CARD,
    );
    expect(
      schemas.showtimeCardSchema.safeParse({
        ...SAMPLE_SHOWTIME_CARD,
        format: "4dx",
      }).success,
    ).toBe(false);

    const discoveryMovie = {
      ...movieCard,
      upcomingShowtimes: [SAMPLE_SHOWTIME_CARD],
    };
    expect(schemas.discoveryMovieSchema.parse(discoveryMovie)).toEqual(
      discoveryMovie,
    );
    expect(
      schemas.discoveryMovieSchema.safeParse({
        ...discoveryMovie,
        durationMinutes: 105,
      }).success,
    ).toBe(false);
    expect(
      schemas.discoveryMovieSchema.safeParse({
        ...movieCard,
        upcomingShowtimes: [
          SAMPLE_SHOWTIME_CARD,
          SAMPLE_SHOWTIME_CARD,
          SAMPLE_SHOWTIME_CARD,
          SAMPLE_SHOWTIME_CARD,
        ],
      }).success,
    ).toBe(false);

    const movieDetail = {
      ...movieCard,
      description: "A return to the river",
      durationMinutes: 105,
    };
    expect(schemas.movieDetailSchema.parse(movieDetail)).toEqual(movieDetail);
    expect(
      schemas.movieDetailSchema.safeParse({
        ...movieDetail,
        status: "active",
      }).success,
    ).toBe(false);

    expect(
      schemas.suggestionSchema.parse({
        kind: "movie",
        id: VALID_MOVIE_ID,
        movieId: VALID_MOVIE_ID,
        label: "River",
        showtime: null,
      }),
    ).toEqual({
      kind: "movie",
      id: VALID_MOVIE_ID,
      movieId: VALID_MOVIE_ID,
      label: "River",
      showtime: null,
    });
    expect(
      schemas.suggestionSchema.parse({
        kind: "showtime",
        id: VALID_SHOWTIME_ID,
        movieId: VALID_MOVIE_ID,
        label: "River — Riverside (19:00)",
        showtime: SAMPLE_SHOWTIME_CARD,
      }).kind,
    ).toBe("showtime");
    expect(
      schemas.suggestionSchema.safeParse({
        kind: "showtime",
        id: VALID_SHOWTIME_ID,
        movieId: VALID_MOVIE_ID,
        label: "Invalid",
        showtime: null,
      }).success,
    ).toBe(false);
  });
});

describe("packages/shared discovery query and param schemas (PUB-01..05)", () => {
  it("validates PUB-01 movies query defaults, filters, and rejects invalid fields or bounds", () => {
    expect(schemas.publicMoviesQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
      sort: "nextShowtime",
    });

    expect(
      schemas.publicMoviesQuerySchema.parse({
        page: "2",
        pageSize: "100",
        q: "  Mai  ",
        cinemaClusterId: VALID_CINEMA_ID,
        date: "2026-12-20",
        format: "imax",
        timeSlot: "late",
        sort: "title",
      }),
    ).toEqual({
      page: 2,
      pageSize: 100,
      q: "Mai",
      cinemaClusterId: VALID_CINEMA_ID,
      date: "2026-12-20",
      format: "imax",
      timeSlot: "late",
      sort: "title",
    });

    expect(
      schemas.publicMoviesQuerySchema.safeParse({ pageSize: "101" }).success,
    ).toBe(false);
    expect(
      schemas.publicMoviesQuerySchema.safeParse({ q: "   " }).success,
    ).toBe(false);
    expect(
      schemas.publicMoviesQuerySchema.safeParse({ q: "a".repeat(101) }).success,
    ).toBe(false);
    expect(
      schemas.publicMoviesQuerySchema.safeParse({ sort: "popular" }).success,
    ).toBe(false);
    expect(
      schemas.publicMoviesQuerySchema.safeParse({ date: "2026-02-30" }).success,
    ).toBe(false);
    expect(
      schemas.publicMoviesQuerySchema.safeParse({ date: "2026-04-31" }).success,
    ).toBe(false);
    expect(
      schemas.publicMoviesQuerySchema.safeParse({
        cinemaClusterId: "not-a-uuid",
      }).success,
    ).toBe(false);
    expect(
      schemas.publicMoviesQuerySchema.safeParse({ movieId: VALID_MOVIE_ID })
        .success,
    ).toBe(false);
  });

  it("validates PUB-02 suggestions query (trimmed q 2-100, limit 1-10 default 8, no sort/page)", () => {
    expect(
      schemas.publicSuggestionsQuerySchema.parse({ q: "  Ma  " }),
    ).toEqual({
      q: "Ma",
      limit: 8,
    });
    expect(
      schemas.publicSuggestionsQuerySchema.parse({
        q: "River",
        limit: "10",
        format: "2d",
        timeSlot: "evening",
      }),
    ).toEqual({
      q: "River",
      limit: 10,
      format: "2d",
      timeSlot: "evening",
    });

    expect(
      schemas.publicSuggestionsQuerySchema.safeParse({ q: " a " }).success,
    ).toBe(false);
    expect(
      schemas.publicSuggestionsQuerySchema.safeParse({ q: "a".repeat(101) })
        .success,
    ).toBe(false);
    expect(
      schemas.publicSuggestionsQuerySchema.safeParse({ q: "Mai", limit: "0" })
        .success,
    ).toBe(false);
    expect(
      schemas.publicSuggestionsQuerySchema.safeParse({ q: "Mai", limit: "11" })
        .success,
    ).toBe(false);
    expect(
      schemas.publicSuggestionsQuerySchema.safeParse({
        q: "Mai",
        sort: "title",
      }).success,
    ).toBe(false);
    expect(
      schemas.publicSuggestionsQuerySchema.safeParse({ q: "Mai", page: "1" })
        .success,
    ).toBe(false);
  });

  it("validates PUB-03 cinema clusters, PUB-04 movieId param, and PUB-05 showtimes query", () => {
    expect(schemas.publicCinemaClustersQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
    });
    expect(
      schemas.publicCinemaClustersQuerySchema.safeParse({ status: "active" })
        .success,
    ).toBe(false);

    expect(
      schemas.publicMovieIdParamSchema.parse({ movieId: VALID_MOVIE_ID }),
    ).toEqual({ movieId: VALID_MOVIE_ID });
    expect(
      schemas.publicMovieIdParamSchema.safeParse({ movieId: "bad" }).success,
    ).toBe(false);

    expect(
      schemas.publicShowtimesQuerySchema.parse({
        movieId: VALID_MOVIE_ID,
        cinemaClusterId: VALID_CINEMA_ID,
        date: "2026-12-20",
        format: "3d",
        timeSlot: "morning",
      }),
    ).toEqual({
      page: 1,
      pageSize: 20,
      movieId: VALID_MOVIE_ID,
      cinemaClusterId: VALID_CINEMA_ID,
      date: "2026-12-20",
      format: "3d",
      timeSlot: "morning",
    });
    expect(
      schemas.publicShowtimesQuerySchema.safeParse({ sort: "title" }).success,
    ).toBe(false);
    expect(
      schemas.publicShowtimesQuerySchema.safeParse({ date: "2026-02-29" })
        .success,
    ).toBe(false);
  });
});

describe("packages/shared discovery domain helpers and cinema formatters", () => {
  it("evaluates isShowtimeBookable strictly before scheduledStart and only for on_sale (BR-56)", () => {
    const start = new Date("2026-12-20T12:00:00.000Z");
    const before = new Date("2026-12-20T11:59:59.999Z");
    const atCutoff = new Date("2026-12-20T12:00:00.000Z");
    const after = new Date("2026-12-20T12:00:01.000Z");

    expect(
      sharedRoot.isShowtimeBookable(
        { status: "on_sale", scheduledStart: start },
        before,
      ),
    ).toBe(true);
    expect(
      sharedRoot.isShowtimeBookable(
        { status: "on_sale", scheduledStart: start.toISOString() },
        atCutoff,
      ),
    ).toBe(false);
    expect(
      sharedRoot.isShowtimeBookable(
        { status: "on_sale", scheduledStart: start },
        after,
      ),
    ).toBe(false);
    expect(
      sharedRoot.isShowtimeBookable(
        { status: "draft", scheduledStart: start },
        before,
      ),
    ).toBe(false);
    expect(
      sharedRoot.isShowtimeBookable(
        { status: "started", scheduledStart: start },
        before,
      ),
    ).toBe(false);
    expect(
      sharedRoot.isShowtimeBookable(
        { status: "completed", scheduledStart: start },
        before,
      ),
    ).toBe(false);
  });

  it("resolves all four DB-REV-01 time slots in Asia/Ho_Chi_Minh including split late window (M-02)", () => {
    const morning = sharedRoot.resolveTimeSlotWindow("morning", "2026-12-20");
    expect(morning.intervals).toEqual([
      {
        start: new Date("2026-12-19T22:00:00.000Z"),
        end: new Date("2026-12-20T05:00:00.000Z"),
      },
    ]);

    const afternoon = sharedRoot.resolveTimeSlotWindow(
      "afternoon",
      "2026-12-20",
    );
    expect(afternoon.intervals).toEqual([
      {
        start: new Date("2026-12-20T05:00:00.000Z"),
        end: new Date("2026-12-20T10:00:00.000Z"),
      },
    ]);

    const evening = sharedRoot.resolveTimeSlotWindow("evening", "2026-12-20");
    expect(evening.intervals).toEqual([
      {
        start: new Date("2026-12-20T10:00:00.000Z"),
        end: new Date("2026-12-20T15:00:00.000Z"),
      },
    ]);

    const late = sharedRoot.resolveTimeSlotWindow("late", "2026-12-20");
    expect(late.intervals).toEqual([
      {
        start: new Date("2026-12-19T17:00:00.000Z"),
        end: new Date("2026-12-19T22:00:00.000Z"),
      },
      {
        start: new Date("2026-12-20T15:00:00.000Z"),
        end: new Date("2026-12-20T17:00:00.000Z"),
      },
    ]);
    expect(late.localRanges).toEqual([
      { startTime: "00:00:00", endTime: "05:00:00" },
      { startTime: "22:00:00", endTime: "24:00:00" },
    ]);

    const lateNoDate = sharedRoot.resolveTimeSlotWindow("late");
    expect(lateNoDate.intervals).toEqual([]);
    expect(lateNoDate.localRanges).toEqual([
      { startTime: "00:00:00", endTime: "05:00:00" },
      { startTime: "22:00:00", endTime: "24:00:00" },
    ]);
  });

  it("formats cinema-local dates and times in Asia/Ho_Chi_Minh", () => {
    expect(formatters.formatCinemaDate("2026-12-20T12:00:00Z")).toBe(
      "20/12/2026",
    );
    expect(formatters.formatCinemaTime("2026-12-20T12:00:00Z")).toBe("19:00");
    expect(formatters.formatCinemaDate("2026-12-20T17:30:00Z")).toBe(
      "21/12/2026",
    );
    expect(formatters.formatCinemaTime("2026-12-20T17:30:00Z")).toBe("00:30");

    expect(formatters.formatCinemaIsoDate("2026-12-21T17:30:00Z")).toBe(
      "2026-12-22",
    );
    expect(formatters.formatCinemaIsoDate("2026-12-21T16:59:59Z")).toBe(
      "2026-12-21",
    );
    expect(formatters.formatCinemaIsoDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(sharedRoot.formatCinemaIsoDate).toBe(formatters.formatCinemaIsoDate);
  });

  it("exposes domain helpers via @cinema-booking-system/shared/domain and rejects invalid domain/formatter inputs", () => {
    expect(domain.isShowtimeBookable).toBe(sharedRoot.isShowtimeBookable);
    expect(domain.resolveTimeSlotWindow).toBe(sharedRoot.resolveTimeSlotWindow);
    expect(domain.isValidCalendarDate("2026-12-20")).toBe(true);
    expect(domain.isValidCalendarDate("2026-02-30")).toBe(false);

    expect(() => domain.resolveTimeSlotWindow("midnight", "2026-12-20")).toThrow(
      RangeError,
    );
    expect(() => domain.resolveTimeSlotWindow("morning", "2026-02-30")).toThrow(
      RangeError,
    );
    expect(() => formatters.formatCinemaDate("invalid-date")).toThrow(
      RangeError,
    );
    expect(() => formatters.formatCinemaIsoDate("invalid-date")).toThrow(
      RangeError,
    );
    expect(() => formatters.formatCinemaTime("invalid-date")).toThrow(
      RangeError,
    );
    expect(
      schemas.publicMoviesQuerySchema.safeParse({ page: "1.5" }).success,
    ).toBe(false);
    expect(
      schemas.publicSuggestionsQuerySchema.safeParse({ q: "Mai", limit: "abc" })
        .success,
    ).toBe(false);
  });
});
