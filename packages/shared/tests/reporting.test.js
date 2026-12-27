import { describe, expect, it } from "vitest";
import {
  REPORT_GROUP_BY,
  REPORT_GROUP_BY_LIST,
  REPORT_INCLUDED_SHOWTIME_STATUSES,
  REPORT_TIME_ZONE,
} from "../src/contracts/index.js";
import {
  addCalendarDays,
  calculateOccupancyPercent,
  calculateReportMetrics,
  formatOccupancyPercent,
  getDefaultReportDateRange,
} from "../src/domain/index.js";
import {
  operationsReportOptionsQuerySchema,
  operationsReportOptionsResponseSchema,
  operationsReportQuerySchema,
  operationsReportResponseSchema,
} from "../src/schemas/index.js";

const VALID_MOVIE_ID = "cccc1111-1111-4111-8111-111111111111";
const VALID_CINEMA_ID = "11111111-1111-4111-8111-111111111111";

describe("packages/shared reporting contracts, schemas, and pure formulas (FR-18, BR-94..97)", () => {
  it("exports canonical reporting constants", () => {
    expect(REPORT_TIME_ZONE).toBe("Asia/Ho_Chi_Minh");
    expect(REPORT_GROUP_BY_LIST).toEqual([
      "movie",
      "cinema",
      "date",
      "cinema_movie",
    ]);
    expect(REPORT_GROUP_BY.CINEMA_MOVIE).toBe("cinema_movie");
    expect(REPORT_INCLUDED_SHOWTIME_STATUSES).toEqual([
      "on_sale",
      "started",
      "completed",
    ]);
  });

  it("accepts valid OPS-12 query filters and normalizes defaults and UUID casing", () => {
    const parsed = operationsReportQuerySchema.parse({
      dateFrom: "2026-12-01",
      dateTo: "2026-12-20",
      movieId: VALID_MOVIE_ID.toUpperCase(),
      cinemaId: VALID_CINEMA_ID.toUpperCase(),
    });

    expect(parsed).toEqual({
      dateFrom: "2026-12-01",
      dateTo: "2026-12-20",
      movieId: VALID_MOVIE_ID,
      cinemaId: VALID_CINEMA_ID,
      groupBy: "movie",
      page: 1,
      pageSize: 20,
    });
  });

  it("accepts inclusive single-day range (dateFrom === dateTo) and explicit pagination/groupBy", () => {
    const parsed = operationsReportQuerySchema.parse({
      dateFrom: "2026-12-20",
      dateTo: "2026-12-20",
      groupBy: "cinema_movie",
      page: "2",
      pageSize: "50",
    });

    expect(parsed).toEqual({
      dateFrom: "2026-12-20",
      dateTo: "2026-12-20",
      groupBy: "cinema_movie",
      page: 2,
      pageSize: 50,
    });
  });

  it("rejects reversed date ranges with field error on dateTo", () => {
    const result = operationsReportQuerySchema.safeParse({
      dateFrom: "2026-12-20",
      dateTo: "2026-12-01",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.includes("dateTo"))).toBe(true);
    }
  });

  it("rejects impossible calendar dates such as 2026-02-30 and missing dates", () => {
    expect(
      operationsReportQuerySchema.safeParse({
        dateFrom: "2026-02-30",
        dateTo: "2026-03-01",
      }).success,
    ).toBe(false);

    expect(
      operationsReportQuerySchema.safeParse({
        dateFrom: "2026-12-01",
      }).success,
    ).toBe(false);
  });

  it("rejects unknown query keys, unsupported groupBy, and pageSize > 100 (SEC-04, SEC-06)", () => {
    expect(
      operationsReportQuerySchema.safeParse({
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
        cinemaClusterId: VALID_CINEMA_ID,
      }).success,
    ).toBe(false);

    expect(
      operationsReportQuerySchema.safeParse({
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
        groupBy: "room",
      }).success,
    ).toBe(false);

    expect(
      operationsReportQuerySchema.safeParse({
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
        pageSize: "101",
      }).success,
    ).toBe(false);

    expect(
      operationsReportQuerySchema.safeParse({
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
        page: "0",
      }).success,
    ).toBe(false);
  });

  it("validates OPS-13 report options query strictly", () => {
    expect(
      operationsReportOptionsQuerySchema.parse({
        cinemaId: VALID_CINEMA_ID.toUpperCase(),
        q: "  Dòng Sông  ",
      }),
    ).toEqual({
      cinemaId: VALID_CINEMA_ID,
      q: "Dòng Sông",
      page: 1,
      pageSize: 20,
    });

    expect(
      operationsReportOptionsQuerySchema.safeParse({
        extraField: "nope",
      }).success,
    ).toBe(false);
  });

  it("bounds both OPS-13 lists with strict positive page parameters", () => {
    expect(
      operationsReportOptionsQuerySchema.parse({
        page: "2",
        pageSize: "100",
      }),
    ).toEqual({ page: 2, pageSize: 100 });

    for (const query of [
      { page: 0 },
      { page: "1.5" },
      { pageSize: 101 },
      { pageSize: "0" },
    ]) {
      expect(operationsReportOptionsQuerySchema.safeParse(query).success).toBe(
        false,
      );
    }
  });

  it("calculates weighted occupancy per BR-97 including zero capacity null, 0% zero bookings, and Couple 2-seat rounding", () => {
    // Zero capacity -> null (unavailable, never 0 or NaN)
    expect(calculateOccupancyPercent(0, 0)).toBeNull();
    expect(calculateOccupancyPercent(2, 0)).toBeNull();

    // Positive capacity with zero bookings -> 0
    expect(calculateOccupancyPercent(0, 30)).toBe(0);

    // database-design.md §5.3 verification example: 1 Couple pair (2 physical seats) / (10 + 20) = 6.67%
    expect(calculateOccupancyPercent(2, 30)).toBe(6.67);

    // Exact whole percentage and 100%
    expect(calculateOccupancyPercent(18, 25)).toBe(72);
    expect(calculateOccupancyPercent(30, 30)).toBe(100);
  });

  it("computes BR-95..97 metric aggregates accurately for pending vs completed refunds", () => {
    // Before refund completes: gross=300k, completed=0, pending=100k => net=300k
    const pending = calculateReportMetrics({
      showtimeCount: 2,
      grossRevenueVnd: 300000,
      completedRefundsVnd: 0,
      pendingRefundsVnd: 100000,
      netTicketsSold: 1,
      bookedPhysicalSeats: 2,
      sellablePhysicalSeats: 30,
    });
    expect(pending).toEqual({
      showtimeCount: 2,
      grossRevenueVnd: 300000,
      completedRefundsVnd: 0,
      pendingRefundsVnd: 100000,
      netRevenueVnd: 300000,
      netTicketsSold: 1,
      bookedPhysicalSeats: 2,
      sellablePhysicalSeats: 30,
      occupancyPercent: 6.67,
    });

    // After refund completes: gross=300k, completed=100k, pending=0 => net=200k
    const completed = calculateReportMetrics({
      showtimeCount: 2,
      grossRevenueVnd: 300000,
      completedRefundsVnd: 100000,
      pendingRefundsVnd: 0,
      netTicketsSold: 1,
      bookedPhysicalSeats: 2,
      sellablePhysicalSeats: 30,
    });
    expect(completed.netRevenueVnd).toBe(200000);
    expect(completed.completedRefundsVnd).toBe(100000);
    expect(completed.pendingRefundsVnd).toBe(0);
    expect(completed.occupancyPercent).toBe(6.67);
  });

  it("formats occupancy percentages in vi-VN Intl and renders — for unavailable null capacity", () => {
    expect(formatOccupancyPercent(null)).toBe("—");
    expect(formatOccupancyPercent(undefined)).toBe("—");
    expect(formatOccupancyPercent(0)).toBe("0%");
    expect(formatOccupancyPercent(72)).toBe("72%");
    expect(formatOccupancyPercent(6.67)).toBe("6,67%");
  });

  it("computes timezone-safe Asia/Ho_Chi_Minh calendar day shifts and default date window", () => {
    // 2026-12-20T17:30:00Z is 2026-12-21 00:30 in Asia/Ho_Chi_Minh -> trailing 30-day window
    const range = getDefaultReportDateRange(new Date("2026-12-20T17:30:00Z"));
    expect(range).toEqual({
      dateFrom: "2026-11-22",
      dateTo: "2026-12-21",
    });

    expect(addCalendarDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addCalendarDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("validates OPS-12 and OPS-13 response envelopes strictly", () => {
    const reportPayload = {
      filters: {
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
        timezone: "Asia/Ho_Chi_Minh",
        movieId: null,
        cinemaId: VALID_CINEMA_ID,
        groupBy: "movie",
      },
      scope: {
        role: "manager",
        isSystemWide: false,
        cinema: {
          id: VALID_CINEMA_ID,
          name: "Cinema Quận 1",
          status: "active",
        },
      },
      totals: calculateReportMetrics({
        showtimeCount: 0,
        grossRevenueVnd: 0,
        completedRefundsVnd: 0,
        pendingRefundsVnd: 0,
        netTicketsSold: 0,
        bookedPhysicalSeats: 0,
        sellablePhysicalSeats: 0,
      }),
      breakdown: {
        items: [],
        page: 1,
        pageSize: 20,
        totalItems: 0,
      },
    };
    expect(operationsReportResponseSchema.parse(reportPayload)).toEqual(
      reportPayload,
    );

    const optionsPayload = {
      scope: reportPayload.scope,
      cinemas: {
        items: [reportPayload.scope.cinema],
        page: 1,
        pageSize: 20,
        totalItems: 1,
      },
      movies: {
        items: [
          { id: VALID_MOVIE_ID, title: "Dòng Sông Ký Ức", status: "active" },
        ],
        page: 1,
        pageSize: 20,
        totalItems: 1,
      },
    };
    expect(operationsReportOptionsResponseSchema.parse(optionsPayload)).toEqual(
      optionsPayload,
    );
  });
});
