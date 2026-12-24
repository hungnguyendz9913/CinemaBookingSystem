import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import {
  listPriceTablesQuerySchema,
  priceTableIdParamSchema,
} from "@cinema-booking-system/shared/schemas";
import { createConcessionComboController } from "../../src/controllers/concession-combo-controller.js";
import { createPricingController } from "../../src/controllers/pricing-controller.js";
import { errorHandler } from "../../src/middlewares/error-handler.js";
import { validateParams, validateQuery } from "../../src/middlewares/validate.js";
import { buildCoreOpenApiDocument } from "../../src/openapi/spec.js";
import {
  createPriceTableRepository,
  escapeLikePattern,
} from "../../src/repositories/price-table-repository.js";
import { createConcessionComboService } from "../../src/services/concession-combo-service.js";
import { createPricingService } from "../../src/services/pricing-service.js";

const CLUSTER_Q1 = "11111111-1111-4111-8111-111111111111";
const TABLE_1 = "00000000-0000-4000-8000-000000000010";
const TABLE_2 = "00000000-0000-4000-8000-000000000011";
const COMBO_1 = "00000000-0000-4000-8000-000000000009";
const SHOWTIME_1 = "00000000-0000-4000-8000-000000000005";

function makePriceRow(overrides = {}) {
  return {
    id: TABLE_1,
    name: "Weekend evenings",
    cinema_cluster_id: null,
    format: null,
    day_type: "weekend",
    time_slot: "evening",
    regular_price_vnd: 90000,
    vip_price_vnd: 120000,
    couple_price_vnd: 170000,
    priority: 10,
    valid_from: null,
    valid_to: null,
    is_active: true,
    ...overrides,
  };
}

function makeComboRow(overrides = {}) {
  return {
    id: COMBO_1,
    name: "Popcorn",
    description: null,
    unit_price_vnd: 50000,
    is_active: true,
    ...overrides,
  };
}

describe("validateQuery & validateParams Express 5 middlewares", () => {
  it("stores parsed query on req.validatedQuery without mutating req.query getter", () => {
    const middleware = validateQuery(listPriceTablesQuerySchema);
    const req = {};
    Object.defineProperty(req, "query", {
      get: () => ({ active: "true", page: "2" }),
    });
    const next = vi.fn();

    middleware(/** @type {any} */ (req), /** @type {any} */ ({}), next);
    expect(next).toHaveBeenCalledWith();
    expect(/** @type {any} */ (req).validatedQuery).toEqual({
      active: true,
      page: 2,
      pageSize: 20,
    });
  });

  it("forwards ZodError from validateParams on invalid UUID", () => {
    const middleware = validateParams(priceTableIdParamSchema);
    const req = { params: { priceTableId: "invalid-id" } };
    const next = vi.fn();

    middleware(/** @type {any} */ (req), /** @type {any} */ ({}), next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0]).toBeInstanceOf(Error);
  });
});

describe("pricing-service unit tests", () => {
  it("lists price tables with conflict warnings computed across ALL active tables and resolves previewShowtimeId", async () => {
    const row1 = makePriceRow({ id: TABLE_1, name: "Weekend A", priority: 10 });
    const row2 = makePriceRow({ id: TABLE_2, name: "Weekend B", priority: 10 });

    const repo = {
      transaction(work) {
        return work(this);
      },
      listPriceTables: vi.fn().mockResolvedValue({ rows: [row1], totalItems: 1 }),
      listAllActivePriceTables: vi.fn().mockResolvedValue([row1, row2]),
      listActiveHolidayDates: vi.fn().mockResolvedValue([]),
      findShowtimeForPricing: vi.fn().mockResolvedValue({
        id: SHOWTIME_1,
        cinema_cluster_id: CLUSTER_Q1,
        format: "2d",
        scheduled_start: "2026-12-20T12:00:00Z", // Sunday 19:00 VN
      }),
      cinemaClusterExists: vi.fn().mockResolvedValue(true),
      createPriceTable: vi.fn(),
      findPriceTableById: vi.fn(),
      updatePriceTable: vi.fn(),
    };

    const service = createPricingService({ priceTableRepository: repo });
    const result = await service.listPriceTables({
      page: 1,
      pageSize: 20,
      q: "Weekend A",
      previewShowtimeId: SHOWTIME_1,
    });

    // Even though only row1 matched filter q="Weekend A", conflict & resolution inspect BOTH persisted active tables
    expect(result.items).toHaveLength(1);
    expect(result.items[0].conflictingTableIds).toEqual([TABLE_2]);
    expect(result.resolution).toEqual({
      status: "ambiguous",
      tableIds: [TABLE_1, TABLE_2],
    });
  });

  it("throws 404 RESOURCE_NOT_FOUND when previewShowtimeId does not exist", async () => {
    const repo = {
      transaction(work) {
        return work(this);
      },
      listPriceTables: vi.fn().mockResolvedValue({ rows: [], totalItems: 0 }),
      listAllActivePriceTables: vi.fn().mockResolvedValue([]),
      listActiveHolidayDates: vi.fn().mockResolvedValue([]),
      findShowtimeForPricing: vi.fn().mockResolvedValue(null),
      cinemaClusterExists: vi.fn(),
      createPriceTable: vi.fn(),
      findPriceTableById: vi.fn(),
      updatePriceTable: vi.fn(),
    };

    const service = createPricingService({ priceTableRepository: repo });
    await expect(
      service.listPriceTables({
        page: 1,
        pageSize: 20,
        previewShowtimeId: SHOWTIME_1,
      }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
    });
  });

  it("throws 422 VALIDATION_ERROR on create/update when criteria.cinemaClusterId does not exist", async () => {
    const repo = {
      transaction(work) {
        return work(this);
      },
      listPriceTables: vi.fn(),
      listAllActivePriceTables: vi.fn().mockResolvedValue([]),
      listActiveHolidayDates: vi.fn().mockResolvedValue([]),
      findShowtimeForPricing: vi.fn(),
      cinemaClusterExists: vi.fn().mockResolvedValue(false),
      createPriceTable: vi.fn(),
      findPriceTableById: vi.fn().mockResolvedValue(makePriceRow()),
      updatePriceTable: vi.fn(),
    };

    const service = createPricingService({ priceTableRepository: repo });
    await expect(
      service.createPriceTable({
        name: "Cluster special",
        criteria: {
          cinemaClusterId: CLUSTER_Q1,
          format: null,
          dayType: null,
          timeSlot: null,
          validFrom: null,
          validTo: null,
        },
        priority: 10,
        regularPriceVnd: 80000,
        vipPriceVnd: 100000,
        couplePriceVnd: 180000,
        active: true,
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
      details: [expect.objectContaining({ field: "criteria.cinemaClusterId" })],
    });
    expect(repo.createPriceTable).not.toHaveBeenCalled();

    await expect(
      service.updatePriceTable(TABLE_1, {
        criteria: {
          cinemaClusterId: CLUSTER_Q1,
          format: null,
          dayType: null,
          timeSlot: null,
          validFrom: null,
          validTo: null,
        },
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
    });
    expect(repo.updatePriceTable).not.toHaveBeenCalled();
  });

  it("throws 404 RESOURCE_NOT_FOUND on get/update of missing price table", async () => {
    const repo = {
      transaction(work) {
        return work(this);
      },
      listPriceTables: vi.fn(),
      listAllActivePriceTables: vi.fn().mockResolvedValue([]),
      listActiveHolidayDates: vi.fn(),
      findShowtimeForPricing: vi.fn(),
      cinemaClusterExists: vi.fn(),
      createPriceTable: vi.fn(),
      findPriceTableById: vi.fn().mockResolvedValue(null),
      updatePriceTable: vi.fn().mockResolvedValue(null),
    };

    const service = createPricingService({ priceTableRepository: repo });
    await expect(service.getPriceTableById(TABLE_1)).rejects.toMatchObject({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
    });
    await expect(
      service.updatePriceTable(TABLE_1, { priority: 20 }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
    });
  });

  it("recomputes conflicts on create and clears them after priority update", async () => {
    const existing = makePriceRow({ id: TABLE_2, name: "Rule B", priority: 10 });
    const created = makePriceRow({ id: TABLE_1, name: "Rule A", priority: 10 });
    const bumped = makePriceRow({ id: TABLE_1, name: "Rule A", priority: 20 });

    const repo = {
      transaction(work) {
        return work(this);
      },
      listPriceTables: vi.fn(),
      listAllActivePriceTables: vi
        .fn()
        .mockResolvedValueOnce([existing, created])
        .mockResolvedValueOnce([existing, bumped]),
      listActiveHolidayDates: vi.fn(),
      findShowtimeForPricing: vi.fn(),
      cinemaClusterExists: vi.fn().mockResolvedValue(true),
      createPriceTable: vi.fn().mockResolvedValue(created),
      findPriceTableById: vi.fn().mockResolvedValue(created),
      updatePriceTable: vi.fn().mockResolvedValue(bumped),
    };

    const service = createPricingService({ priceTableRepository: repo });
    const createdDto = await service.createPriceTable({
      name: "Rule A",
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
    });
    expect(createdDto.conflictingTableIds).toEqual([TABLE_2]);

    const updatedDto = await service.updatePriceTable(TABLE_1, { priority: 20 });
    expect(updatedDto.priority).toBe(20);
    expect(updatedDto.conflictingTableIds).toEqual([]);
  });

  it("exposes reusable resolvePricingForShowtime and quoteBookingPricing for downstream booking (#41)", async () => {
    const table = makePriceRow({ id: TABLE_1, priority: 10 });
    const id = "abcdefab-1111-4111-8111-111111111111";
    const comboRow = makeComboRow({ id, unit_price_vnd: 50000 });
    const priceTableRepository = {
      transaction(work) {
        return work(this);
      },
      listPriceTables: vi.fn(),
      listAllActivePriceTables: vi.fn().mockResolvedValue([table]),
      listActiveHolidayDates: vi.fn().mockResolvedValue([]),
      findShowtimeForPricing: vi.fn().mockResolvedValue({
        id: SHOWTIME_1,
        cinema_cluster_id: CLUSTER_Q1,
        format: "2d",
        scheduled_start: "2026-12-20T12:00:00Z",
      }),
      cinemaClusterExists: vi.fn(),
      createPriceTable: vi.fn(),
      findPriceTableById: vi.fn(),
      updatePriceTable: vi.fn(),
    };
    const concessionComboRepository = {
      listCombos: vi.fn(),
      findCombosByIds: vi.fn().mockResolvedValue([comboRow]),
      createCombo: vi.fn(),
      findComboById: vi.fn(),
      updateCombo: vi.fn(),
    };

    const service = createPricingService({
      priceTableRepository,
      concessionComboRepository,
    });

    const resolved = await service.resolvePricingForShowtime(SHOWTIME_1);
    expect(resolved.status).toBe("resolved");
    expect(resolved.prices?.regularPriceVnd).toBe(90000);

    const quote = await service.quoteBookingPricing({
      showtimeId: SHOWTIME_1,
      seats: [{ unitId: "u1", seatLabels: ["A1"], seatType: "regular" }],
      concessionRequests: [{ comboId: id.toUpperCase(), quantity: 2 }],
    });
    expect(quote.seatSubtotalVnd).toBe(90000);
    expect(quote.concessionSubtotalVnd).toBe(100000);
    expect(quote.totalVnd).toBe(190000);
    expect(concessionComboRepository.findCombosByIds).toHaveBeenCalledWith([
      id,
    ]);
    concessionComboRepository.findCombosByIds.mockClear();
    for (const comboId of [id.toUpperCase(), "invalid"]) {
      await expect(
        service.quoteBookingPricing({
          showtimeId: SHOWTIME_1,
          seats: [],
          concessionRequests: [
            { comboId: id, quantity: 1 },
            { comboId, quantity: 1 },
          ],
        }),
      ).rejects.toMatchObject({
        statusCode: 422,
        code: ERROR_CODES.VALIDATION_ERROR,
      });
    }
    expect(concessionComboRepository.findCombosByIds).not.toHaveBeenCalled();
  });

  it("R4 runs ADM-17 snapshot reads sequentially without overlapping queries on one transaction", async () => {
    const table = makePriceRow({ id: TABLE_1, priority: 10 });
    let inFlight = 0;
    let maxInFlight = 0;
    const track = (value) => async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return value;
    };
    const txOptions = [];
    const priceTableRepository = {
      transaction(work, opts) {
        txOptions.push(opts);
        return work(this);
      },
      listPriceTables: vi.fn(track({ rows: [table], totalItems: 1 })),
      listAllActivePriceTables: vi.fn(track([table])),
      listActiveHolidayDates: vi.fn(track([])),
      findShowtimeForPricing: vi.fn(
        track({
          id: SHOWTIME_1,
          cinema_cluster_id: CLUSTER_Q1,
          format: "2d",
          scheduled_start: "2026-12-20T12:00:00Z",
        }),
      ),
      cinemaClusterExists: vi.fn(),
      createPriceTable: vi.fn(),
      findPriceTableById: vi.fn(),
      updatePriceTable: vi.fn(),
    };

    const service = createPricingService({ priceTableRepository });
    await service.listPriceTables({
      page: 1,
      pageSize: 20,
      previewShowtimeId: SHOWTIME_1,
    });

    expect(maxInFlight).toBe(1);
    expect(txOptions).toEqual([{ snapshot: true }]);
  });
});

describe("concession-combo-service unit tests", () => {
  it("lists, creates, retrieves, archives, and restores combos with allowlisted DTOs", async () => {
    const activeRow = makeComboRow({ is_active: true });
    const archivedRow = makeComboRow({ is_active: false });
    const repo = {
      listCombos: vi
        .fn()
        .mockResolvedValue({ rows: [activeRow], totalItems: 1 }),
      findCombosByIds: vi.fn(),
      createCombo: vi.fn().mockResolvedValue(activeRow),
      findComboById: vi.fn().mockResolvedValue(activeRow),
      updateCombo: vi
        .fn()
        .mockResolvedValueOnce(archivedRow)
        .mockResolvedValueOnce(activeRow),
    };

    const service = createConcessionComboService({
      concessionComboRepository: repo,
    });

    const page = await service.listCombos({ page: 1, pageSize: 20 });
    expect(page).toEqual({
      items: [
        {
          id: COMBO_1,
          name: "Popcorn",
          description: null,
          unitPriceVnd: 50000,
          status: "active",
        },
      ],
      page: 1,
      pageSize: 20,
      totalItems: 1,
    });

    const created = await service.createCombo({
      name: "Popcorn",
      unitPriceVnd: 50000,
    });
    expect(created.status).toBe("active");
    expect(created.description).toBeNull();

    const archived = await service.updateCombo(COMBO_1, { status: "archived" });
    expect(archived.status).toBe("archived");

    const restored = await service.updateCombo(COMBO_1, { status: "active" });
    expect(restored.status).toBe("active");
  });

  it("throws 404 RESOURCE_NOT_FOUND when getting or updating a nonexistent combo", async () => {
    const repo = {
      listCombos: vi.fn(),
      findCombosByIds: vi.fn(),
      createCombo: vi.fn(),
      findComboById: vi.fn().mockResolvedValue(null),
      updateCombo: vi.fn().mockResolvedValue(null),
    };
    const service = createConcessionComboService({
      concessionComboRepository: repo,
    });

    await expect(service.getComboById(COMBO_1)).rejects.toMatchObject({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
    });
    await expect(
      service.updateCombo(COMBO_1, { unitPriceVnd: 60000 }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
    });
  });

  it("escapes SQL ILIKE wildcard characters safely (SEC-04)", () => {
    expect(escapeLikePattern("50% off_combo\\special")).toBe(
      "50\\% off\\_combo\\\\special",
    );
  });

  it("does not invoke db.raw eagerly when constructing createPriceTableRepository", () => {
    const rawSpy = vi.fn(() => {
      throw new Error("db.raw must not be called at construction time");
    });
    const fakeDb = /** @type {any} */ ({ raw: rawSpy });
    expect(() => createPriceTableRepository(fakeDb)).not.toThrow();
    expect(rawSpy).not.toHaveBeenCalled();
  });

  it("pricing and combo controllers emit Cache-Control: no-store and expected HTTP status codes", async () => {
    const pricingService = {
      listPriceTables: vi.fn().mockResolvedValue({
        items: [],
        page: 1,
        pageSize: 20,
        totalItems: 0,
        resolution: null,
      }),
      createPriceTable: vi.fn().mockResolvedValue({ id: TABLE_1 }),
      getPriceTableById: vi.fn().mockResolvedValue({ id: TABLE_1 }),
      updatePriceTable: vi.fn().mockResolvedValue({ id: TABLE_1, priority: 20 }),
      resolvePricingForShowtime: vi.fn(),
      quoteBookingPricing: vi.fn(),
    };
    const comboService = {
      listCombos: vi.fn().mockResolvedValue({
        items: [],
        page: 1,
        pageSize: 20,
        totalItems: 0,
      }),
      createCombo: vi.fn().mockResolvedValue({ id: COMBO_1, status: "active" }),
      getComboById: vi.fn().mockResolvedValue({ id: COMBO_1, status: "active" }),
      updateCombo: vi.fn().mockResolvedValue({ id: COMBO_1, status: "archived" }),
    };

    const pricingCtrl = createPricingController({ pricingService });
    const comboCtrl = createConcessionComboController({
      concessionComboService: comboService,
    });

    const app = express();
    app.use(express.json());
    app.get("/p", validateQuery(listPriceTablesQuerySchema), pricingCtrl.list);
    app.post("/p", pricingCtrl.create);
    app.get("/p/:priceTableId", validateParams(priceTableIdParamSchema), pricingCtrl.getById);
    app.patch("/p/:priceTableId", validateParams(priceTableIdParamSchema), pricingCtrl.update);
    app.get("/c", (req, res, next) => {
      /** @type {any} */ (req).validatedQuery = { page: 1, pageSize: 20 };
      next();
    }, comboCtrl.list);
    app.post("/c", comboCtrl.create);
    app.get("/c/:comboId", (req, res, next) => {
      /** @type {any} */ (req).validatedParams = { comboId: req.params.comboId };
      next();
    }, comboCtrl.getById);
    app.patch("/c/:comboId", (req, res, next) => {
      /** @type {any} */ (req).validatedParams = { comboId: req.params.comboId };
      next();
    }, comboCtrl.update);
    app.use(errorHandler);

    const pList = await request(app).get("/p");
    expect(pList.status).toBe(200);
    expect(pList.headers["cache-control"]).toBe("no-store");

    const pCreate = await request(app).post("/p").send({});
    expect(pCreate.status).toBe(201);
    expect(pCreate.headers["cache-control"]).toBe("no-store");

    const pGet = await request(app).get(`/p/${TABLE_1}`);
    expect(pGet.status).toBe(200);

    const pPatch = await request(app).patch(`/p/${TABLE_1}`).send({ priority: 20 });
    expect(pPatch.status).toBe(200);

    const cList = await request(app).get("/c");
    expect(cList.status).toBe(200);
    expect(cList.headers["cache-control"]).toBe("no-store");

    const cCreate = await request(app).post("/c").send({});
    expect(cCreate.status).toBe(201);

    const cGet = await request(app).get(`/c/${COMBO_1}`);
    expect(cGet.status).toBe(200);

    const cPatch = await request(app).patch(`/c/${COMBO_1}`).send({ status: "archived" });
    expect(cPatch.status).toBe(200);
  });

  it("emits OpenAPI 3.1 BearerAuth and all 8 ADM-17..ADM-24 operations", () => {
    const doc = buildCoreOpenApiDocument();
    expect(doc.components?.securitySchemes?.BearerAuth).toMatchObject({
      type: "http",
      scheme: "bearer",
    });
    expect(doc.paths?.["/api/v1/admin/price-tables"]?.get?.operationId).toBe(
      "listAdminPriceTables",
    );
    expect(doc.paths?.["/api/v1/admin/price-tables"]?.post?.operationId).toBe(
      "createAdminPriceTable",
    );
    expect(
      doc.paths?.["/api/v1/admin/price-tables/{priceTableId}"]?.get?.operationId,
    ).toBe("getAdminPriceTable");
    expect(
      doc.paths?.["/api/v1/admin/price-tables/{priceTableId}"]?.patch
        ?.operationId,
    ).toBe("updateAdminPriceTable");
    expect(
      doc.paths?.["/api/v1/admin/concession-combos"]?.get?.operationId,
    ).toBe("listAdminConcessionCombos");
    expect(
      doc.paths?.["/api/v1/admin/concession-combos"]?.post?.operationId,
    ).toBe("createAdminConcessionCombo");
    expect(
      doc.paths?.["/api/v1/admin/concession-combos/{comboId}"]?.get?.operationId,
    ).toBe("getAdminConcessionCombo");
    expect(
      doc.paths?.["/api/v1/admin/concession-combos/{comboId}"]?.patch
        ?.operationId,
    ).toBe("updateAdminConcessionCombo");
    expect(doc.components?.schemas?.PriceTablePatch).toMatchObject({
      minProperties: 1,
    });
    expect(doc.components?.schemas?.ComboPatch).toMatchObject({
      minProperties: 1,
    });
  });
});
