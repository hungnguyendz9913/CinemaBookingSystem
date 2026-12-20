import { describe, expect, it } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import {
  calculateBookingPriceQuote,
  computeConflictingTableIds,
  deriveShowtimePricingContext,
  doPriceTablesConflict,
  doesPriceTableMatchContext,
  getUnitPriceForSeatType,
  resolveTicketPricing,
} from "../../src/services/pricing-engine.js";

const CLUSTER_Q1 = "11111111-1111-4111-8111-111111111111";
const CLUSTER_TD = "22222222-2222-4222-8222-222222222222";

function makeTable(overrides = {}) {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Base table",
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
    ...overrides,
  };
}

describe("pricing-engine — Asia/Ho_Chi_Minh context (DB-REV-01)", () => {
  it("evaluates morning, afternoon, evening, and late time-slot half-open boundaries accurately", () => {
    // 04:59 local = 21:59 UTC previous day -> late
    expect(deriveShowtimePricingContext("2026-12-20T21:59:00Z", new Set())).toEqual({
      localDate: "2026-12-21",
      dayType: "weekday",
      timeSlot: "late",
    });

    // 05:00 local = 22:00 UTC previous day -> morning
    expect(deriveShowtimePricingContext("2026-12-20T22:00:00Z", new Set())).toEqual({
      localDate: "2026-12-21",
      dayType: "weekday",
      timeSlot: "morning",
    });

    // 11:59 local -> morning; 12:00 local -> afternoon
    expect(deriveShowtimePricingContext("2026-12-21T04:59:59Z", new Set()).timeSlot).toBe("morning");
    expect(deriveShowtimePricingContext("2026-12-21T05:00:00Z", new Set()).timeSlot).toBe("afternoon");

    // 16:59 local -> afternoon; 17:00 local -> evening
    expect(deriveShowtimePricingContext("2026-12-21T09:59:59Z", new Set()).timeSlot).toBe("afternoon");
    expect(deriveShowtimePricingContext("2026-12-21T10:00:00Z", new Set()).timeSlot).toBe("evening");

    // 21:59 local -> evening; 22:00 local -> late
    expect(deriveShowtimePricingContext("2026-12-21T14:59:59Z", new Set()).timeSlot).toBe("evening");
    expect(deriveShowtimePricingContext("2026-12-21T15:00:00Z", new Set()).timeSlot).toBe("late");
  });

  it("uses actual calendar date after midnight (00:00–04:59 local) for late shows", () => {
    // Saturday 2026-12-19 23:30+07:00 -> weekend late on 2026-12-19
    expect(deriveShowtimePricingContext("2026-12-19T16:30:00Z", new Set())).toEqual({
      localDate: "2026-12-19",
      dayType: "weekend",
      timeSlot: "late",
    });

    // Monday 2026-12-21 00:15+07:00 (after Sunday night) -> weekday late on 2026-12-21
    expect(deriveShowtimePricingContext("2026-12-20T17:15:00Z", new Set())).toEqual({
      localDate: "2026-12-21",
      dayType: "weekday",
      timeSlot: "late",
    });
  });

  it("prioritizes active holiday_dates over weekend and weekday", () => {
    // 2026-09-02 is Wednesday; 2026-12-20 is Sunday
    const holidays = new Set(["2026-09-02", "2026-12-20"]);
    expect(deriveShowtimePricingContext("2026-09-02T12:00:00Z", holidays).dayType).toBe("holiday");
    expect(deriveShowtimePricingContext("2026-12-20T12:00:00Z", holidays).dayType).toBe("holiday");
    // Unconfigured Sunday remains weekend
    expect(deriveShowtimePricingContext("2026-12-27T12:00:00Z", holidays).dayType).toBe("weekend");
  });
});

describe("pricing-engine — criteria matching & resolution (BR-81..83)", () => {
  it("matches inclusive validFrom/validTo boundaries and treats null criteria as wildcard", () => {
    const table = makeTable({
      criteria: {
        cinemaClusterId: CLUSTER_Q1,
        format: "imax",
        dayType: "weekend",
        timeSlot: "evening",
        validFrom: "2026-12-19",
        validTo: "2026-12-20",
      },
    });

    expect(
      doesPriceTableMatchContext(table, {
        cinemaClusterId: CLUSTER_Q1,
        format: "imax",
        dayType: "weekend",
        timeSlot: "evening",
        localDate: "2026-12-19",
      }),
    ).toBe(true);

    expect(
      doesPriceTableMatchContext(table, {
        cinemaClusterId: CLUSTER_Q1,
        format: "imax",
        dayType: "weekend",
        timeSlot: "evening",
        localDate: "2026-12-20",
      }),
    ).toBe(true);

    expect(
      doesPriceTableMatchContext(table, {
        cinemaClusterId: CLUSTER_Q1,
        format: "imax",
        dayType: "weekend",
        timeSlot: "evening",
        localDate: "2026-12-18",
      }),
    ).toBe(false);

    expect(
      doesPriceTableMatchContext(table, {
        cinemaClusterId: CLUSTER_Q1,
        format: "imax",
        dayType: "weekend",
        timeSlot: "evening",
        localDate: "2026-12-21",
      }),
    ).toBe(false);
  });

  it("ignores inactive price tables during resolution and returns no_match when zero active match (BR-82)", () => {
    const inactive = makeTable({
      id: "00000000-0000-4000-8000-000000000001",
      active: false,
    });
    const wrongFormat = makeTable({
      id: "00000000-0000-4000-8000-000000000002",
      criteria: { ...makeTable().criteria, format: "imax" },
    });

    const result = resolveTicketPricing({
      showtime: {
        cinemaClusterId: CLUSTER_Q1,
        format: "2d",
        scheduledStart: "2026-12-20T12:00:00Z",
      },
      activePriceTables: [inactive, wrongFormat],
      holidayDates: [],
    });

    expect(result.status).toBe("no_match");
    expect(result.tableIds).toEqual([]);
    expect(result.prices).toBeNull();
  });

  it("selects the single highest-priority matching active table (BR-81)", () => {
    const base = makeTable({
      id: "00000000-0000-4000-8000-000000000001",
      name: "Base",
      priority: 0,
      regularPriceVnd: 75000,
    });
    const weekendEvening = makeTable({
      id: "00000000-0000-4000-8000-000000000002",
      name: "Weekend evenings",
      criteria: {
        ...makeTable().criteria,
        dayType: "weekend",
        timeSlot: "evening",
      },
      priority: 10,
      regularPriceVnd: 90000,
      vipPriceVnd: 120000,
      couplePriceVnd: 170000,
    });

    const result = resolveTicketPricing({
      showtime: {
        cinemaClusterId: CLUSTER_Q1,
        format: "2d",
        // 2026-12-20T12:00:00Z = Sunday 19:00 Asia/Ho_Chi_Minh (weekend evening)
        scheduledStart: "2026-12-20T12:00:00Z",
      },
      activePriceTables: [base, weekendEvening],
      holidayDates: [],
    });

    expect(result.status).toBe("resolved");
    expect(result.tableIds).toEqual([weekendEvening.id]);
    expect(result.prices).toEqual({
      regularPriceVnd: 90000,
      vipPriceVnd: 120000,
      couplePriceVnd: 170000,
    });
  });

  it("returns ambiguous with stable-ordered tableIds when multiple highest-priority tables tie (BR-83)", () => {
    const tableZ = makeTable({
      id: "00000000-0000-4000-8000-000000000020",
      name: "Zebra rule",
      priority: 10,
      regularPriceVnd: 50000, // Cheaper, MUST NOT be silently chosen!
    });
    const tableA = makeTable({
      id: "00000000-0000-4000-8000-000000000010",
      name: "Alpha rule",
      priority: 10,
      regularPriceVnd: 95000,
    });
    const lower = makeTable({
      id: "00000000-0000-4000-8000-000000000005",
      name: "Lower rule",
      priority: 5,
    });

    const result = resolveTicketPricing({
      showtime: {
        cinemaClusterId: CLUSTER_Q1,
        format: "2d",
        scheduledStart: "2026-12-20T12:00:00Z",
      },
      activePriceTables: [tableZ, lower, tableA],
      holidayDates: [],
    });

    expect(result.status).toBe("ambiguous");
    expect(result.tableIds).toEqual([tableA.id, tableZ.id]);
    expect(result.prices).toBeNull();
  });
});

describe("pricing-engine — pairwise equal-priority conflict detection", () => {
  it("detects equal-priority active overlaps including wildcard and inclusive date boundaries", () => {
    const globalWeekend = makeTable({
      id: "00000000-0000-4000-8000-000000000001",
      name: "Global Weekend",
      priority: 10,
      criteria: {
        cinemaClusterId: null,
        format: null,
        dayType: "weekend",
        timeSlot: null,
        validFrom: "2026-12-01",
        validTo: "2026-12-20",
      },
    });
    const clusterImaxBoundary = makeTable({
      id: "00000000-0000-4000-8000-000000000002",
      name: "Cluster IMAX",
      priority: 10,
      criteria: {
        cinemaClusterId: CLUSTER_Q1,
        format: "imax",
        dayType: null,
        timeSlot: "evening",
        validFrom: "2026-12-20", // Inclusive single-day intersection on 2026-12-20
        validTo: "2026-12-31",
      },
    });

    expect(doPriceTablesConflict(globalWeekend, clusterImaxBoundary)).toBe(true);
    expect(
      computeConflictingTableIds(globalWeekend, [
        globalWeekend,
        clusterImaxBoundary,
      ]),
    ).toEqual([clusterImaxBoundary.id]);
  });

  it("excludes different priorities, disjoint dimensions, disjoint dates, and inactive tables from conflicts", () => {
    const base = makeTable({
      id: "00000000-0000-4000-8000-000000000001",
      priority: 10,
      criteria: {
        cinemaClusterId: CLUSTER_Q1,
        format: "2d",
        dayType: "weekend",
        timeSlot: "evening",
        validFrom: "2026-12-01",
        validTo: "2026-12-19",
      },
    });

    const higherPriority = makeTable({
      id: "00000000-0000-4000-8000-000000000002",
      priority: 20,
      criteria: base.criteria,
    });
    const differentCluster = makeTable({
      id: "00000000-0000-4000-8000-000000000003",
      priority: 10,
      criteria: { ...base.criteria, cinemaClusterId: CLUSTER_TD },
    });
    const differentFormat = makeTable({
      id: "00000000-0000-4000-8000-000000000004",
      priority: 10,
      criteria: { ...base.criteria, format: "3d" },
    });
    const disjointDates = makeTable({
      id: "00000000-0000-4000-8000-000000000005",
      priority: 10,
      criteria: {
        ...base.criteria,
        validFrom: "2026-12-20",
        validTo: "2026-12-31",
      },
    });
    const inactiveClone = makeTable({
      id: "00000000-0000-4000-8000-000000000006",
      priority: 10,
      criteria: base.criteria,
      active: false,
    });

    const all = [
      base,
      higherPriority,
      differentCluster,
      differentFormat,
      disjointDates,
      inactiveClone,
    ];

    expect(computeConflictingTableIds(base, all)).toEqual([]);
    expect(computeConflictingTableIds(inactiveClone, all)).toEqual([]);
  });
});

describe("pricing-engine — reusable booking pricing & snapshot immutability (BR-20..24, BR-84, BR-108)", () => {
  it("maps seat types to integer VND unit prices (Couple priced per selectable pair)", () => {
    const prices = {
      regularPriceVnd: 75000,
      vipPriceVnd: 100000,
      couplePriceVnd: 190000,
    };
    expect(getUnitPriceForSeatType(prices, "regular")).toBe(75000);
    expect(getUnitPriceForSeatType(prices, "vip")).toBe(100000);
    expect(getUnitPriceForSeatType(prices, "couple")).toBe(190000);
    expect(() => getUnitPriceForSeatType(prices, "invalid")).toThrow();
  });

  it("calculates server-side booking totals (BR-23) and preserves frozen snapshots after config edits (BR-24/84)", () => {
    const table = makeTable({
      id: "00000000-0000-4000-8000-000000000010",
      regularPriceVnd: 75000,
      vipPriceVnd: 100000,
      couplePriceVnd: 190000,
    });
    /** @type {{ id: string, name: string, description: string | null, unitPriceVnd: number, status: "active" | "archived" }} */
    const combo = {
      id: "00000000-0000-4000-8000-000000000009",
      name: "Combo Solo",
      description: null,
      unitPriceVnd: 65000,
      status: "active",
    };

    const quote = calculateBookingPriceQuote({
      showtime: {
        cinemaClusterId: CLUSTER_Q1,
        format: "2d",
        scheduledStart: "2026-12-20T12:00:00Z",
      },
      seats: [
        { unitId: "u-1", seatLabels: ["A1"], seatType: "regular" },
        { unitId: "u-2", seatLabels: ["A2"], seatType: "regular" },
        { unitId: "u-3", seatLabels: ["B1"], seatType: "vip" },
        { unitId: "u-4", seatLabels: ["C1", "C2"], seatType: "couple" },
      ],
      concessionRequests: [{ comboId: combo.id, quantity: 2 }],
      activePriceTables: [table],
      holidayDates: [],
      concessionCombos: [combo],
    });

    // 75000*2 + 100000 + 190000 = 440000; combos: 65000*2 = 130000; total = 570000
    expect(quote.priceTableId).toBe(table.id);
    expect(quote.seatSubtotalVnd).toBe(440000);
    expect(quote.concessionSubtotalVnd).toBe(130000);
    expect(quote.totalVnd).toBe(570000);
    expect(Object.isFrozen(quote)).toBe(true);
    expect(Object.isFrozen(quote.seats[0])).toBe(true);
    expect(Object.isFrozen(quote.concessions[0])).toBe(true);

    // Mutating source configuration objects afterwards must not affect the snapshot
    table.regularPriceVnd = 999000;
    combo.unitPriceVnd = 999000;
    combo.status = "archived";
    expect(quote.seatSubtotalVnd).toBe(440000);
    expect(quote.concessionSubtotalVnd).toBe(130000);
    expect(quote.totalVnd).toBe(570000);
  });

  it("rejects unresolved pricing (PRICE_TABLE_UNAVAILABLE / PRICE_TABLE_CONFLICT) and archived combos (COMBO_UNAVAILABLE)", () => {
    /** @type {{ cinemaClusterId: string, format: "2d" | "3d" | "imax", scheduledStart: string }} */
    const showtime = {
      cinemaClusterId: CLUSTER_Q1,
      format: "2d",
      scheduledStart: "2026-12-20T12:00:00Z",
    };

    expect(() =>
      calculateBookingPriceQuote({
        showtime,
        seats: [{ unitId: "u-1", seatLabels: ["A1"], seatType: "regular" }],
        concessionRequests: [],
        activePriceTables: [],
        holidayDates: [],
        concessionCombos: [],
      }),
    ).toThrow(
      expect.objectContaining({
        statusCode: 409,
        code: ERROR_CODES.PRICE_TABLE_UNAVAILABLE,
      }),
    );

    expect(() =>
      calculateBookingPriceQuote({
        showtime,
        seats: [{ unitId: "u-1", seatLabels: ["A1"], seatType: "regular" }],
        concessionRequests: [],
        activePriceTables: [
          makeTable({ id: "00000000-0000-4000-8000-000000000001", priority: 5 }),
          makeTable({ id: "00000000-0000-4000-8000-000000000002", priority: 5 }),
        ],
        holidayDates: [],
        concessionCombos: [],
      }),
    ).toThrow(
      expect.objectContaining({
        statusCode: 409,
        code: ERROR_CODES.PRICE_TABLE_CONFLICT,
      }),
    );

    const archivedComboId = "00000000-0000-4000-8000-000000000009";
    expect(() =>
      calculateBookingPriceQuote({
        showtime,
        seats: [{ unitId: "u-1", seatLabels: ["A1"], seatType: "regular" }],
        concessionRequests: [{ comboId: archivedComboId, quantity: 1 }],
        activePriceTables: [makeTable()],
        holidayDates: [],
        concessionCombos: [
          {
            id: archivedComboId,
            name: "Archived",
            description: null,
            unitPriceVnd: 50000,
            status: "archived",
          },
        ],
      }),
    ).toThrow(
      expect.objectContaining({
        statusCode: 409,
        code: ERROR_CODES.COMBO_UNAVAILABLE,
      }),
    );
  });

  it("rejects concession line subtotal overflow (> INT32_MAX) with 422 VALIDATION_ERROR", () => {
    const comboId = "00000000-0000-4000-8000-000000000009";
    expect(() =>
      calculateBookingPriceQuote({
        showtime: {
          cinemaClusterId: CLUSTER_Q1,
          format: "2d",
          scheduledStart: "2026-12-20T12:00:00Z",
        },
        seats: [{ unitId: "u-1", seatLabels: ["A1"], seatType: "regular" }],
        concessionRequests: [{ comboId, quantity: 3 }],
        activePriceTables: [makeTable()],
        holidayDates: [],
        concessionCombos: [
          {
            id: comboId,
            name: "Expensive Combo",
            description: null,
            unitPriceVnd: 1000000000,
            status: "active",
          },
        ],
      }),
    ).toThrow(
      expect.objectContaining({
        statusCode: 422,
        code: ERROR_CODES.VALIDATION_ERROR,
      }),
    );
  });
});

describe("BKG-05 combo identity and quantity validation", () => {
  const id = "abcdefab-1111-4111-8111-111111111111";
  const other = "abcdefab-2222-4222-8222-222222222222";
  const showtime = {
    cinemaClusterId: id,
    format: /** @type {const} */ ("2d"),
    scheduledStart: "2026-12-20T12:00:00Z",
  };
  function quote(concessionRequests) {
    return calculateBookingPriceQuote({
      showtime,
      seats: [],
      activePriceTables: [makeTable()],
      concessionRequests,
      concessionCombos: [
        {
          id,
          name: "One",
          unitPriceVnd: 65000,
          status: "active",
          description: null,
        },
        {
          id: other.toUpperCase(),
          name: "Two",
          unitPriceVnd: 35000,
          status: "active",
          description: null,
        },
      ],
    });
  }
  it("matches UUIDs in either case and preserves input order and original values", () => {
    const request = Object.freeze({ comboId: id.toUpperCase(), quantity: 2 });
    const result = quote([request, { comboId: other, quantity: 1 }]);
    expect(result.concessions.map((item) => item.comboId)).toEqual([id, other]);
    expect(result.concessionSubtotalVnd).toBe(165000);
    expect(request.comboId).toBe(id.toUpperCase());
  });
  it.each([
    [id, 1, 2],
    [id.toUpperCase(), 1, 1],
    [id.toUpperCase(), 0, 1],
    [id, 1, 0],
    [id, 0, 0],
  ])(
    "rejects a repeated ID %s with quantities %i and %i before removing zeros",
    (second, a, b) => {
      expect(() =>
        quote([
          { comboId: id, quantity: a },
          { comboId: second, quantity: b },
        ]),
      ).toThrow(
        expect.objectContaining({
          statusCode: 422,
          code: ERROR_CODES.VALIDATION_ERROR,
        }),
      );
    },
  );
  it.each([-1, 0.5, 2147483648, "1", null])(
    "rejects invalid quantity %s",
    (quantity) => {
      expect(() => quote([{ comboId: id, quantity }])).toThrow(
        expect.objectContaining({
          statusCode: 422,
          code: ERROR_CODES.VALIDATION_ERROR,
        }),
      );
    },
  );
  it("rejects an invalid UUID even at zero and omits valid removals", () => {
    expect(() => quote([{ comboId: "invalid", quantity: 0 }])).toThrow(
      expect.objectContaining({
        statusCode: 422,
        code: ERROR_CODES.VALIDATION_ERROR,
      }),
    );
    expect(quote([{ comboId: id, quantity: 0 }]).concessions).toEqual([]);
  });
  it("compares table and cluster identifiers by UUID value without changing wildcard semantics", () => {
    const base = makeTable({ id });
    const table = makeTable({
      id,
      criteria: { ...base.criteria, cinemaClusterId: id.toUpperCase() },
    });
    expect(
      resolveTicketPricing({ showtime, activePriceTables: [table] }).status,
    ).toBe("resolved");
    expect(
      doPriceTablesConflict(table, { ...base, id: id.toUpperCase() }),
    ).toBe(false);
    expect(
      doPriceTablesConflict(table, {
        ...base,
        id: other,
        criteria: { ...base.criteria, cinemaClusterId: id },
      }),
    ).toBe(true);
    expect(doPriceTablesConflict(table, { ...base, id: other })).toBe(true);
  });
});
