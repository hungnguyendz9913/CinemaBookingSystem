import {
  ERROR_CODES,
  REPORT_GROUP_BY,
  REPORT_TIME_ZONE,
  ROLES,
} from "@cinema-booking-system/shared/contracts";
import {
  operationsReportOptionsResponseSchema,
  operationsReportResponseSchema,
} from "@cinema-booking-system/shared/schemas";
import { describe, expect, it, vi } from "vitest";
import { buildCoreOpenApiDocument } from "../../src/openapi/spec.js";
import { createReportingService } from "../../src/services/reporting-service.js";

const CLUSTER_Q1 = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Cinema Quận 1",
  status: /** @type {"active"} */ ("active"),
};
const CLUSTER_TD = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Cinema Thủ Đức",
  status: /** @type {"active"} */ ("active"),
};
const MOVIE_1 = {
  id: "cccc1111-1111-4111-8111-111111111111",
  title: "Dòng Sông Ký Ức",
  status: /** @type {"active"} */ ("active"),
};

function makeRepoMock(overrides = {}) {
  return {
    findCinemaClusterById: vi.fn(async (id) => {
      if (id === CLUSTER_Q1.id) return CLUSTER_Q1;
      if (id === CLUSTER_TD.id) return CLUSTER_TD;
      return null;
    }),
    listCinemaClusters: vi.fn(async () => ({
      items: [CLUSTER_Q1, CLUSTER_TD],
      page: 1,
      pageSize: 20,
      totalItems: 2,
    })),
    listMoviesForOptions: vi.fn(async () => ({
      items: [MOVIE_1],
      page: 1,
      pageSize: 20,
      totalItems: 1,
    })),
    getReportSnapshot: vi.fn(async () => ({
      totals: {
        showtimeCount: 2,
        grossRevenueVnd: 300_000,
        completedRefundsVnd: 100_000,
        pendingRefundsVnd: 0,
        netTicketsSold: 1,
        bookedPhysicalSeats: 2,
        sellablePhysicalSeats: 30,
      },
      items: [
        {
          key: MOVIE_1.id,
          label: MOVIE_1.title,
          date: null,
          movie: MOVIE_1,
          cinema: null,
          showtimeCount: 2,
          grossRevenueVnd: 300_000,
          completedRefundsVnd: 100_000,
          pendingRefundsVnd: 0,
          netTicketsSold: 1,
          bookedPhysicalSeats: 2,
          sellablePhysicalSeats: 30,
        },
      ],
      totalItems: 1,
    })),
    ...overrides,
  };
}

describe("Core reporting service (OPS-12, OPS-13) — unit tests", () => {
  it("scopes Manager requests without cinemaId strictly to server-assigned cluster", async () => {
    const repo = makeRepoMock();
    const service = createReportingService(repo);

    const result = await service.getBusinessReport({
      auth: { role: ROLES.MANAGER, cinemaClusterId: CLUSTER_Q1.id },
      scope: { isSystemWide: false, cinemaClusterId: CLUSTER_Q1.id },
      query: {
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
        groupBy: REPORT_GROUP_BY.MOVIE,
        page: 1,
        pageSize: 20,
      },
    });

    expect(repo.getReportSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        cinemaClusterId: CLUSTER_Q1.id,
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
        groupBy: REPORT_GROUP_BY.MOVIE,
      }),
    );
    expect(result.scope).toEqual({
      role: "manager",
      isSystemWide: false,
      cinema: CLUSTER_Q1,
    });
    expect(result.filters.cinemaId).toBe(CLUSTER_Q1.id);
    expect(result.filters.timezone).toBe(REPORT_TIME_ZONE);
    expect(result.totals.netRevenueVnd).toBe(200_000);
    expect(result.totals.occupancyPercent).toBe(6.67);
    expect(operationsReportResponseSchema.safeParse(result).success).toBe(true);
  });

  it("allows Manager to explicitly specify their own assigned cinemaId", async () => {
    const repo = makeRepoMock();
    const service = createReportingService(repo);

    const result = await service.getBusinessReport({
      auth: { role: ROLES.MANAGER, cinemaClusterId: CLUSTER_Q1.id },
      scope: { isSystemWide: false, cinemaClusterId: CLUSTER_Q1.id },
      query: {
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
        cinemaId: CLUSTER_Q1.id,
        groupBy: REPORT_GROUP_BY.DATE,
        page: 1,
        pageSize: 20,
      },
    });

    expect(result.filters.cinemaId).toBe(CLUSTER_Q1.id);
    expect(repo.getReportSnapshot).toHaveBeenCalledTimes(1);
  });

  it("rejects Manager requesting a foreign cinemaId with 404 RESOURCE_NOT_FOUND without reading metrics (BR-92, AVS-07)", async () => {
    const repo = makeRepoMock();
    const service = createReportingService(repo);

    await expect(
      service.getBusinessReport({
        auth: { role: ROLES.MANAGER, cinemaClusterId: CLUSTER_Q1.id },
        scope: { isSystemWide: false, cinemaClusterId: CLUSTER_Q1.id },
        query: {
          dateFrom: "2026-12-01",
          dateTo: "2026-12-20",
          cinemaId: CLUSTER_TD.id,
          groupBy: REPORT_GROUP_BY.MOVIE,
          page: 1,
          pageSize: 20,
        },
      }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
    });

    expect(repo.getReportSnapshot).not.toHaveBeenCalled();
  });

  it("rejects Manager requesting foreign cinemaId on OPS-13 options with 404 RESOURCE_NOT_FOUND", async () => {
    const repo = makeRepoMock();
    const service = createReportingService(repo);

    await expect(
      service.getReportOptions({
        auth: { role: ROLES.MANAGER, cinemaClusterId: CLUSTER_Q1.id },
        scope: { isSystemWide: false, cinemaClusterId: CLUSTER_Q1.id },
        query: { page: 1, pageSize: 20, cinemaId: CLUSTER_TD.id },
      }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
    });

    expect(repo.listCinemaClusters).not.toHaveBeenCalled();
  });

  it("rejects mismatched role and scope invariants with 403 AUTH_FORBIDDEN before reading data", async () => {
    const repo = makeRepoMock();
    const service = createReportingService(repo);

    await expect(
      service.getBusinessReport({
        auth: { role: ROLES.MANAGER, cinemaClusterId: CLUSTER_Q1.id },
        scope: { isSystemWide: true, cinemaClusterId: null },
        query: {
          dateFrom: "2026-12-01",
          dateTo: "2026-12-20",
          groupBy: REPORT_GROUP_BY.MOVIE,
          page: 1,
          pageSize: 20,
        },
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.AUTH_FORBIDDEN,
    });

    await expect(
      service.getReportOptions({
        auth: { role: ROLES.STAFF, cinemaClusterId: CLUSTER_Q1.id },
        scope: { isSystemWide: false, cinemaClusterId: CLUSTER_Q1.id },
        query: { page: 1, pageSize: 20 },
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.AUTH_FORBIDDEN,
    });

    expect(repo.findCinemaClusterById).not.toHaveBeenCalled();
    expect(repo.getReportSnapshot).not.toHaveBeenCalled();
    expect(repo.listMoviesForOptions).not.toHaveBeenCalled();
  });

  it("returns only the Manager's assigned cinema in OPS-13 options (never leaks other clusters)", async () => {
    const repo = makeRepoMock();
    const service = createReportingService(repo);

    const options = await service.getReportOptions({
      auth: { role: ROLES.MANAGER, cinemaClusterId: CLUSTER_Q1.id },
      scope: { isSystemWide: false, cinemaClusterId: CLUSTER_Q1.id },
      query: { page: 1, pageSize: 20 },
    });

    expect(options.scope).toEqual({
      role: "manager",
      isSystemWide: false,
      cinema: CLUSTER_Q1,
    });
    expect(options.cinemas).toEqual({
      items: [CLUSTER_Q1],
      page: 1,
      pageSize: 20,
      totalItems: 1,
    });
    expect(repo.listCinemaClusters).not.toHaveBeenCalled();
    expect(repo.listMoviesForOptions).toHaveBeenCalledWith({
      page: 1,
      pageSize: 20,
      q: undefined,
      cinemaClusterId: CLUSTER_Q1.id,
    });
    expect(operationsReportOptionsResponseSchema.safeParse(options).success).toBe(true);

    const page2Options = await service.getReportOptions({
      auth: { role: ROLES.MANAGER, cinemaClusterId: CLUSTER_Q1.id },
      scope: { isSystemWide: false, cinemaClusterId: CLUSTER_Q1.id },
      query: { page: 2, pageSize: 20 },
    });
    expect(page2Options.cinemas).toEqual({
      items: [],
      page: 2,
      pageSize: 20,
      totalItems: 1,
    });
  });

  it("passes cinemaClusterId=null for system-wide Admin OPS-13 options and forwards cinemaId when filtered", async () => {
    const repo = makeRepoMock();
    const service = createReportingService(repo);

    const allOptions = await service.getReportOptions({
      auth: { role: ROLES.ADMIN, cinemaClusterId: null },
      scope: { isSystemWide: true, cinemaClusterId: null },
      query: { page: 1, pageSize: 20, q: "Ký Ức" },
    });
    expect(allOptions.cinemas.items).toEqual([CLUSTER_Q1, CLUSTER_TD]);
    expect(repo.listMoviesForOptions).toHaveBeenLastCalledWith({
      page: 1,
      pageSize: 20,
      q: "Ký Ức",
      cinemaClusterId: null,
    });

    await service.getReportOptions({
      auth: { role: ROLES.ADMIN, cinemaClusterId: null },
      scope: { isSystemWide: true, cinemaClusterId: null },
      query: { page: 1, pageSize: 20, cinemaId: CLUSTER_TD.id },
    });
    expect(repo.listMoviesForOptions).toHaveBeenLastCalledWith({
      page: 1,
      pageSize: 20,
      q: undefined,
      cinemaClusterId: CLUSTER_TD.id,
    });
  });

  it("supports system-wide Admin queries and optional single-cluster Admin filtering", async () => {
    const repo = makeRepoMock();
    const service = createReportingService(repo);

    const systemWide = await service.getBusinessReport({
      auth: { role: ROLES.ADMIN, cinemaClusterId: null },
      scope: { isSystemWide: true, cinemaClusterId: null },
      query: {
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
        groupBy: REPORT_GROUP_BY.CINEMA_MOVIE,
        page: 1,
        pageSize: 20,
      },
    });

    expect(systemWide.scope).toEqual({
      role: "admin",
      isSystemWide: true,
      cinema: null,
    });
    expect(systemWide.filters.cinemaId).toBeNull();
    expect(repo.getReportSnapshot).toHaveBeenLastCalledWith(
      expect.objectContaining({ cinemaClusterId: null }),
    );

    const filtered = await service.getBusinessReport({
      auth: { role: ROLES.ADMIN, cinemaClusterId: null },
      scope: { isSystemWide: true, cinemaClusterId: null },
      query: {
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
        cinemaId: CLUSTER_TD.id,
        groupBy: REPORT_GROUP_BY.MOVIE,
        page: 2,
        pageSize: 10,
      },
    });

    expect(filtered.scope).toEqual({
      role: "admin",
      isSystemWide: true,
      cinema: CLUSTER_TD,
    });
    expect(filtered.filters.cinemaId).toBe(CLUSTER_TD.id);
    expect(filtered.breakdown.page).toBe(2);
    expect(filtered.breakdown.pageSize).toBe(10);
  });

  it("returns 404 RESOURCE_NOT_FOUND when Admin filters by a nonexistent cinemaId", async () => {
    const repo = makeRepoMock();
    const service = createReportingService(repo);

    await expect(
      service.getBusinessReport({
        auth: { role: ROLES.ADMIN, cinemaClusterId: null },
        scope: { isSystemWide: true, cinemaClusterId: null },
        query: {
          dateFrom: "2026-12-01",
          dateTo: "2026-12-20",
          cinemaId: "99999999-9999-4999-8999-999999999999",
          groupBy: REPORT_GROUP_BY.MOVIE,
          page: 1,
          pageSize: 20,
        },
      }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
    });
  });

  it("normalizes zero-capacity rows to occupancyPercent: null and positive-capacity zero-booking rows to 0 (BR-97)", async () => {
    const repo = makeRepoMock({
      getReportSnapshot: vi.fn(async () => ({
        totals: {
          showtimeCount: 1,
          grossRevenueVnd: 0,
          completedRefundsVnd: 0,
          pendingRefundsVnd: 0,
          netTicketsSold: 0,
          bookedPhysicalSeats: 0,
          sellablePhysicalSeats: 20,
        },
        items: [
          {
            key: MOVIE_1.id,
            label: MOVIE_1.title,
            date: null,
            movie: MOVIE_1,
            cinema: null,
            showtimeCount: 1,
            grossRevenueVnd: 0,
            completedRefundsVnd: 0,
            pendingRefundsVnd: 0,
            netTicketsSold: 0,
            bookedPhysicalSeats: 0,
            sellablePhysicalSeats: 20,
          },
        ],
        totalItems: 1,
      })),
    });
    const service = createReportingService(repo);

    const zeroBooked = await service.getBusinessReport({
      auth: { role: ROLES.ADMIN, cinemaClusterId: null },
      scope: { isSystemWide: true, cinemaClusterId: null },
      query: {
        dateFrom: "2026-12-01",
        dateTo: "2026-12-01",
        groupBy: REPORT_GROUP_BY.MOVIE,
        page: 1,
        pageSize: 20,
      },
    });
    expect(zeroBooked.totals.occupancyPercent).toBe(0);
    expect(zeroBooked.breakdown.items[0].occupancyPercent).toBe(0);

    repo.getReportSnapshot.mockResolvedValueOnce({
      totals: {
        showtimeCount: 0,
        grossRevenueVnd: 0,
        completedRefundsVnd: 0,
        pendingRefundsVnd: 0,
        netTicketsSold: 0,
        bookedPhysicalSeats: 0,
        sellablePhysicalSeats: 0,
      },
      items: [],
      totalItems: 0,
    });

    const empty = await service.getBusinessReport({
      auth: { role: ROLES.ADMIN, cinemaClusterId: null },
      scope: { isSystemWide: true, cinemaClusterId: null },
      query: {
        dateFrom: "2026-12-01",
        dateTo: "2026-12-01",
        groupBy: REPORT_GROUP_BY.MOVIE,
        page: 1,
        pageSize: 20,
      },
    });
    expect(empty.totals.occupancyPercent).toBeNull();
    expect(empty.breakdown.items).toEqual([]);
  });

  it("documents OPS-12 and OPS-13 in Core OpenAPI 3.1 with Cache-Control: no-store and valid schema examples", () => {
    const document = buildCoreOpenApiDocument();

    const reportsOp = document.paths?.["/api/v1/operations/reports"]?.get;
    expect(reportsOp).toBeDefined();
    expect(reportsOp.summary).toContain("OPS-12");
    expect(reportsOp.responses[200]?.headers?.["Cache-Control"]?.schema).toMatchObject({
      type: "string",
      enum: ["no-store"],
    });
    const reportExample =
      reportsOp.responses[200]?.content?.["application/json"]?.example;
    expect(operationsReportResponseSchema.safeParse(reportExample).success).toBe(
      true,
    );
    for (const status of [401, 403, 404, 422, 429, 500]) {
      expect(reportsOp.responses[status]).toBeDefined();
    }

    const optionsOp =
      document.paths?.["/api/v1/operations/reports/options"]?.get;
    expect(optionsOp).toBeDefined();
    for (const op of [reportsOp, optionsOp]) {
      expect(op.responses[429].headers).toMatchObject({
        "Cache-Control": { schema: { enum: ["no-store"] } },
        "Retry-After": { schema: { type: "integer", minimum: 1 } },
      });
    }
    expect(optionsOp.summary).toContain("OPS-13");
    expect(optionsOp.responses[200]?.headers?.["Cache-Control"]?.schema).toMatchObject({
      type: "string",
      enum: ["no-store"],
    });
    const optionsExample =
      optionsOp.responses[200]?.content?.["application/json"]?.example;
    expect(
      operationsReportOptionsResponseSchema.safeParse(optionsExample).success,
    ).toBe(true);
    for (const status of [401, 403, 404, 422, 429, 500]) {
      expect(optionsOp.responses[status]).toBeDefined();
    }
  });
});
