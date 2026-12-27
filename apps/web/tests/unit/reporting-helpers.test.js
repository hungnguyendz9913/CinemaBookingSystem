import {
  ERROR_CODES,
  REPORT_GROUP_BY,
  ROLES,
} from "@cinema-booking-system/shared/contracts";
import { describe, expect, it } from "vitest";
import {
  buildReportOptionsApiPath,
  buildReportsApiPath,
  formatCompactVndTick,
  formatReportPeriodLabel,
  formatRetryButtonLabel,
  getAvailableGroupTabs,
  getClampedReportPage,
  getDefaultGroupByForRole,
  getGroupTabMeta,
  getRateLimitCooldownSeconds,
  mergeReportOptionPages,
  normalizeReportFilterId,
  parseReportSearchParams,
  resolveAppliedCinemaLabel,
  resolveAppliedMovieLabel,
  serializeReportSearchParams,
  validateReportDraftFilters,
} from "../../src/features/reports/helpers.js";

const DEFAULT_RANGE = { dateFrom: "2026-12-01", dateTo: "2026-12-20" };

describe("SCR-OPS-07 reporting frontend helpers (T-047-04)", () => {
  it("selects role-appropriate default grouping (Manager -> movie, Admin -> cinema_movie)", () => {
    expect(getDefaultGroupByForRole(ROLES.MANAGER)).toBe(REPORT_GROUP_BY.MOVIE);
    expect(getDefaultGroupByForRole(ROLES.ADMIN)).toBe(
      REPORT_GROUP_BY.CINEMA_MOVIE,
    );
  });

  it("restricts available dimension tabs by role so Manager has no cross-cluster comparisons", () => {
    const managerTabs = getAvailableGroupTabs(ROLES.MANAGER).map((t) => t.id);
    const adminTabs = getAvailableGroupTabs(ROLES.ADMIN).map((t) => t.id);

    expect(managerTabs).toEqual([REPORT_GROUP_BY.MOVIE, REPORT_GROUP_BY.DATE]);
    expect(adminTabs).toEqual([
      REPORT_GROUP_BY.CINEMA_MOVIE,
      REPORT_GROUP_BY.MOVIE,
      REPORT_GROUP_BY.CINEMA,
      REPORT_GROUP_BY.DATE,
    ]);
  });

  it("parses valid URLSearchParams and falls back safely for invalid groupBy or page", () => {
    const params = new URLSearchParams(
      "dateFrom=2026-12-05&dateTo=2026-12-18&movieId=cccc1111-1111-4111-8111-111111111111&groupBy=cinema&page=3",
    );

    const adminParsed = parseReportSearchParams(params, {
      role: ROLES.ADMIN,
      defaultRange: DEFAULT_RANGE,
    });
    expect(adminParsed).toEqual({
      dateFrom: "2026-12-05",
      dateTo: "2026-12-18",
      movieId: "cccc1111-1111-4111-8111-111111111111",
      cinemaId: "",
      groupBy: REPORT_GROUP_BY.CINEMA,
      page: 3,
    });

    // Manager URL asking for disallowed cross-cluster groupBy=cinema falls back to movie
    const managerParsed = parseReportSearchParams(params, {
      role: ROLES.MANAGER,
      defaultRange: DEFAULT_RANGE,
    });
    expect(managerParsed.groupBy).toBe(REPORT_GROUP_BY.MOVIE);

    // Invalid page & missing dates fall back cleanly
    const fallback = parseReportSearchParams(
      new URLSearchParams("page=-2&groupBy=unknown"),
      { role: ROLES.MANAGER, defaultRange: DEFAULT_RANGE },
    );
    expect(fallback).toEqual({
      dateFrom: "2026-12-01",
      dateTo: "2026-12-20",
      movieId: "",
      cinemaId: "",
      groupBy: REPORT_GROUP_BY.MOVIE,
      page: 1,
    });
  });

  it("serializes URLSearchParams cleanly omitting empty optional filters and default page 1", () => {
    const serialized = serializeReportSearchParams(
      {
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
        movieId: "",
        cinemaId: "11111111-1111-4111-8111-111111111111",
        groupBy: REPORT_GROUP_BY.MOVIE,
        page: 1,
      },
      ROLES.ADMIN,
    );

    expect(serialized.get("dateFrom")).toBe("2026-12-01");
    expect(serialized.get("dateTo")).toBe("2026-12-20");
    expect(serialized.get("cinemaId")).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
    expect(serialized.get("movieId")).toBeNull();
    expect(serialized.get("page")).toBeNull();
    expect(serialized.get("groupBy")).toBe("movie");
  });

  it("validates reversed dates and impossible calendar dates before API submission (REPORT-04)", () => {
    expect(
      validateReportDraftFilters({
        dateFrom: "2026-12-20",
        dateTo: "2026-12-01",
      }),
    ).toEqual({
      valid: false,
      field: "dateTo",
      message: "Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu",
    });

    expect(
      validateReportDraftFilters({
        dateFrom: "2026-02-30",
        dateTo: "2026-03-01",
      }),
    ).toEqual({
      valid: false,
      field: "dateFrom",
      message: "Ngày bắt đầu không hợp lệ",
    });

    expect(
      validateReportDraftFilters({
        dateFrom: "",
        dateTo: "2026-12-20",
      }).valid,
    ).toBe(false);

    expect(
      validateReportDraftFilters({
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
      }),
    ).toEqual({ valid: true, field: null, message: null });
  });

  it("formats compact Vietnamese Y-axis VND ticks and DD/MM/YYYY period labels", () => {
    expect(formatCompactVndTick(0)).toBe("0");
    expect(formatCompactVndTick(500_000)).toBe("500K");
    expect(formatCompactVndTick(15_000_000)).toBe("15M");
    expect(formatCompactVndTick(1_500_000_000)).toBe("1,5B");
    expect(formatReportPeriodLabel("2026-12-01", "2026-12-20")).toBe(
      "01/12/2026 – 20/12/2026",
    );
  });

  it("builds OPS-12 and OPS-13 API paths accurately", () => {
    expect(
      buildReportsApiPath({
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
        movieId: "cccc1111-1111-4111-8111-111111111111",
        cinemaId: "11111111-1111-4111-8111-111111111111",
        groupBy: REPORT_GROUP_BY.MOVIE,
        page: 2,
        pageSize: 20,
      }),
    ).toBe(
      "/operations/reports?dateFrom=2026-12-01&dateTo=2026-12-20&groupBy=movie&page=2&pageSize=20&cinemaId=11111111-1111-4111-8111-111111111111&movieId=cccc1111-1111-4111-8111-111111111111",
    );

    expect(buildReportOptionsApiPath()).toBe("/operations/reports/options");
    expect(
      buildReportOptionsApiPath({
        cinemaId: "11111111-1111-4111-8111-111111111111",
      }),
    ).toBe(
      "/operations/reports/options?cinemaId=11111111-1111-4111-8111-111111111111",
    );
  });

  it("strips cinemaId when serializing Manager filters while preserving Admin cinemaId and page > 1", () => {
    const managerParams = serializeReportSearchParams(
      {
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
        cinemaId: "22222222-2222-4222-8222-222222222222",
        movieId: "cccc1111-1111-4111-8111-111111111111",
        groupBy: REPORT_GROUP_BY.MOVIE,
        page: 2,
      },
      ROLES.MANAGER,
    );
    expect(managerParams.get("cinemaId")).toBeNull();
    expect(managerParams.get("movieId")).toBe(
      "cccc1111-1111-4111-8111-111111111111",
    );
    expect(managerParams.get("page")).toBe("2");

    const adminParams = serializeReportSearchParams(
      {
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
        cinemaId: "22222222-2222-4222-8222-222222222222",
        groupBy: REPORT_GROUP_BY.CINEMA,
        page: 3,
      },
      ROLES.ADMIN,
    );
    expect(adminParams.get("cinemaId")).toBe(
      "22222222-2222-4222-8222-222222222222",
    );
    expect(adminParams.get("page")).toBe("3");
  });

  it("resolves applied movie labels from options, breakdown items, or safe fallback (REPORT-01)", () => {
    expect(resolveAppliedMovieLabel({ movieId: null })).toBe("Tất cả phim");
    expect(
      resolveAppliedMovieLabel({
        movieId: "m-1",
        movies: [{ id: "m-1", title: "Dòng Sông Ký Ức" }],
      }),
    ).toBe("Dòng Sông Ký Ức");
    expect(
      resolveAppliedMovieLabel({
        movieId: "m-2",
        movies: [],
        breakdownItems: [{ movie: { id: "m-2", title: "Biệt Đội Ánh Sáng" } }],
      }),
    ).toBe("Biệt Đội Ánh Sáng");
    expect(resolveAppliedMovieLabel({ movieId: "m-missing" })).toBe(
      "Phim đã chọn",
    );
  });

  it("extracts rate-limit Retry-After cooldown seconds and formats retry labels (COMMON-11)", () => {
    expect(
      getRateLimitCooldownSeconds({
        status: 429,
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
        retryAfterSeconds: 60,
      }),
    ).toBe(60);
    expect(
      getRateLimitCooldownSeconds({
        status: 429,
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
      }),
    ).toBe(1);
    expect(
      getRateLimitCooldownSeconds({
        status: 500,
        code: ERROR_CODES.INTERNAL_ERROR,
      }),
    ).toBe(0);
    expect(formatRetryButtonLabel("Thử lại", 60)).toBe("Thử lại (sau 60s)");
    expect(formatRetryButtonLabel("Thử lại", 0)).toBe("Thử lại");
  });

  it("returns localized dimension metadata for every groupBy option and falls back safely", () => {
    expect(getGroupTabMeta(REPORT_GROUP_BY.CINEMA_MOVIE).itemLabel).toBe(
      "dòng",
    );
    expect(getGroupTabMeta(REPORT_GROUP_BY.CINEMA).itemLabel).toBe("cụm rạp");
    expect(getGroupTabMeta(REPORT_GROUP_BY.DATE).itemLabel).toBe("ngày chiếu");
    expect(getGroupTabMeta("unsupported").id).toBe(REPORT_GROUP_BY.MOVIE);
  });

  it("normalizes uppercase UUID filter IDs in URL parsing, serialization, and OPS-13 pagination paths", () => {
    const upperMovie = "CCCC1111-1111-4111-8111-111111111111";
    const upperCinema = "22222222-2222-4222-8222-222222222222";

    expect(normalizeReportFilterId(`  ${upperMovie}  `)).toBe(
      upperMovie.toLowerCase(),
    );
    expect(normalizeReportFilterId("  not-a-uuid  ")).toBe("not-a-uuid");

    const parsed = parseReportSearchParams(
      new URLSearchParams(
        `dateFrom=2026-12-01&dateTo=2026-12-20&movieId=${upperMovie}&cinemaId=${upperCinema}`,
      ),
      { role: ROLES.ADMIN, defaultRange: DEFAULT_RANGE },
    );
    expect(parsed.movieId).toBe(upperMovie.toLowerCase());
    expect(parsed.cinemaId).toBe(upperCinema.toLowerCase());

    const serialized = serializeReportSearchParams(
      {
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
        movieId: upperMovie,
        cinemaId: upperCinema,
        groupBy: REPORT_GROUP_BY.MOVIE,
      },
      ROLES.ADMIN,
    );
    expect(serialized.get("movieId")).toBe(upperMovie.toLowerCase());
    expect(serialized.get("cinemaId")).toBe(upperCinema.toLowerCase());

    expect(buildReportOptionsApiPath({ page: 1 })).toBe(
      "/operations/reports/options",
    );
    expect(
      buildReportOptionsApiPath({ cinemaId: upperCinema, page: 2, pageSize: 20 }),
    ).toBe(
      `/operations/reports/options?cinemaId=${upperCinema.toLowerCase()}&page=2&pageSize=20`,
    );
  });

  it("clamps out-of-range breakdown pages, merges paginated options without duplicates, and resolves cinema fallback labels", () => {
    expect(
      getClampedReportPage({ page: 2, pageSize: 20, totalItems: 2 }),
    ).toBe(1);
    expect(
      getClampedReportPage({ page: 4, pageSize: 10, totalItems: 25 }),
    ).toBe(3);
    expect(
      getClampedReportPage({ page: 1, pageSize: 20, totalItems: 2 }),
    ).toBeNull();
    expect(
      getClampedReportPage({ page: 2, pageSize: 20, totalItems: 0 }),
    ).toBeNull();

    const merged = mergeReportOptionPages([
      {
        scope: { role: "admin", isSystemWide: true, cinema: null },
        cinemas: {
          items: [{ id: "c1", name: "Cinema Quận 1", status: "active" }],
          page: 1,
          pageSize: 1,
          totalItems: 2,
        },
        movies: {
          items: [{ id: "m1", title: "Phim 1", status: "active" }],
          page: 1,
          pageSize: 1,
          totalItems: 2,
        },
      },
      {
        scope: { role: "admin", isSystemWide: true, cinema: null },
        cinemas: {
          items: [
            { id: "c1", name: "Cinema Quận 1", status: "active" },
            { id: "c2", name: "Cinema Thủ Đức", status: "active" },
          ],
          page: 2,
          pageSize: 1,
          totalItems: 2,
        },
        movies: {
          items: [{ id: "m2", title: "Phim 2", status: "archived" }],
          page: 2,
          pageSize: 1,
          totalItems: 2,
        },
      },
    ]);
    expect(merged.cinemas.map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(merged.movies.map((m) => m.id)).toEqual(["m1", "m2"]);

    expect(
      resolveAppliedCinemaLabel({
        cinemaId: "22222222-2222-4222-8222-222222222222".toUpperCase(),
        scopeCinema: {
          id: "22222222-2222-4222-8222-222222222222",
          name: "Cinema Thủ Đức",
        },
      }),
    ).toBe("Cinema Thủ Đức");
    expect(
      resolveAppliedCinemaLabel({
        cinemaId: "99999999-9999-4999-8999-999999999999",
      }),
    ).toBe("Cụm rạp đã chọn");
  });
});
