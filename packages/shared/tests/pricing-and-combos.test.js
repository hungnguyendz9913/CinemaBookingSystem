import { describe, expect, it } from "vitest";
import {
  CATALOG_STATUSES,
  CATALOG_STATUS_LIST,
  DAY_TYPES,
  DAY_TYPE_LIST,
  ERROR_CODES,
  INT32_BOUNDS,
  PRICE_RESOLUTION_STATUSES,
  PRICE_RESOLUTION_STATUS_LIST,
  SCREENING_FORMATS,
  SCREENING_FORMAT_LIST,
  SEAT_TYPES,
  SEAT_TYPE_LIST,
  TIME_SLOTS,
  TIME_SLOT_LIST,
} from "@cinema-booking-system/shared/contracts";
import {
  formatDateTimeVn,
  formatDateVn,
  formatTimeVn,
  formatVnd,
  isValidCalendarDate,
} from "@cinema-booking-system/shared/formatters";
import {
  comboCreateSchema,
  comboDtoSchema,
  comboIdParamSchema,
  comboPatchSchema,
  listCombosQuerySchema,
  listPriceTablesQuerySchema,
  priceCriteriaSchema,
  priceTableDtoSchema,
  priceTableIdParamSchema,
  priceTablePageResponseSchema,
  priceTablePatchSchema,
  priceTableWriteSchema,
} from "@cinema-booking-system/shared/schemas";

const VALID_CLUSTER_ID = "11111111-1111-4111-8111-111111111111";
const VALID_TABLE_ID = "00000000-0000-4000-8000-000000000010";
const VALID_COMBO_ID = "00000000-0000-4000-8000-000000000009";
const VALID_SHOWTIME_ID = "00000000-0000-4000-8000-000000000005";

describe("packages/shared pricing & combo contracts", () => {
  it("exposes frozen canonical enums matching doc/api-design.md §5.3", () => {
    expect(CATALOG_STATUSES).toEqual({ ACTIVE: "active", ARCHIVED: "archived" });
    expect(CATALOG_STATUS_LIST).toEqual(["active", "archived"]);
    expect(SCREENING_FORMATS).toEqual({
      TWO_D: "2d",
      THREE_D: "3d",
      IMAX: "imax",
    });
    expect(SCREENING_FORMAT_LIST).toEqual(["2d", "3d", "imax"]);
    expect(DAY_TYPES).toEqual({
      WEEKDAY: "weekday",
      WEEKEND: "weekend",
      HOLIDAY: "holiday",
    });
    expect(DAY_TYPE_LIST).toEqual(["weekday", "weekend", "holiday"]);
    expect(TIME_SLOTS).toEqual({
      MORNING: "morning",
      AFTERNOON: "afternoon",
      EVENING: "evening",
      LATE: "late",
    });
    expect(TIME_SLOT_LIST).toEqual(["morning", "afternoon", "evening", "late"]);
    expect(SEAT_TYPES).toEqual({
      REGULAR: "regular",
      VIP: "vip",
      COUPLE: "couple",
    });
    expect(SEAT_TYPE_LIST).toEqual(["regular", "vip", "couple"]);
    expect(PRICE_RESOLUTION_STATUSES).toEqual({
      RESOLVED: "resolved",
      NO_MATCH: "no_match",
      AMBIGUOUS: "ambiguous",
    });
    expect(PRICE_RESOLUTION_STATUS_LIST).toEqual([
      "resolved",
      "no_match",
      "ambiguous",
    ]);
    expect(INT32_BOUNDS).toEqual({
      MIN: -2147483648,
      MAX: 2147483647,
    });
  });

  it("includes pricing and concession error codes from doc/api-design.md §2", () => {
    expect(ERROR_CODES.PRICE_TABLE_UNAVAILABLE).toBe("PRICE_TABLE_UNAVAILABLE");
    expect(ERROR_CODES.PRICE_TABLE_CONFLICT).toBe("PRICE_TABLE_CONFLICT");
    expect(ERROR_CODES.COMBO_UNAVAILABLE).toBe("COMBO_UNAVAILABLE");
  });
});

describe("packages/shared VND and Asia/Ho_Chi_Minh formatters", () => {
  it("formats VND amounts with Intl vi-VN currency", () => {
    const formatted = formatVnd(95000);
    expect(formatted).toContain("95.000");
    expect(formatted).toContain("₫");
    expect(formatVnd(0)).toContain("0");
  });

  it("formats ISO UTC timestamps consistently in Asia/Ho_Chi_Minh (UTC+7)", () => {
    // 2026-12-20T12:30:00Z -> 19:30 on 20/12/2026 in Asia/Ho_Chi_Minh
    expect(formatDateVn("2026-12-20T12:30:00Z")).toBe("20/12/2026");
    expect(formatTimeVn("2026-12-20T12:30:00Z")).toBe("19:30");
    expect(formatDateTimeVn("2026-12-20T12:30:00Z")).toBe("20/12/2026 19:30");

    // 2026-12-20T17:15:00Z -> 00:15 on 21/12/2026 in Asia/Ho_Chi_Minh
    expect(formatDateVn("2026-12-20T17:15:00Z")).toBe("21/12/2026");
    expect(formatTimeVn("2026-12-20T17:15:00Z")).toBe("00:15");
  });

  it("formats YYYY-MM-DD calendar date strings directly without timezone shift", () => {
    expect(formatDateVn("2026-09-02")).toBe("02/09/2026");
    expect(formatDateVn("2026-12-31")).toBe("31/12/2026");
  });

  it("validates strict YYYY-MM-DD real calendar dates including leap years", () => {
    expect(isValidCalendarDate("2026-12-20")).toBe(true);
    expect(isValidCalendarDate("2028-02-29")).toBe(true);
    expect(isValidCalendarDate("2026-02-29")).toBe(false);
    expect(isValidCalendarDate("2026-02-30")).toBe(false);
    expect(isValidCalendarDate("2026-13-01")).toBe(false);
    expect(isValidCalendarDate("20-12-2026")).toBe(false);
    expect(isValidCalendarDate("")).toBe(false);
  });
});

describe("packages/shared pricing & combo Zod 4 schemas", () => {
  const validWritePayload = {
    name: "  Weekend evenings  ",
    criteria: {
      cinemaClusterId: null,
      format: null,
      dayType: "weekend",
      timeSlot: "evening",
      validFrom: "2026-12-01",
      validTo: "2026-12-31",
    },
    priority: 10,
    regularPriceVnd: 90000,
    vipPriceVnd: 120000,
    couplePriceVnd: 170000,
    active: true,
  };

  it("accepts valid PriceTableWrite and trims name", () => {
    const parsed = priceTableWriteSchema.parse(validWritePayload);
    expect(parsed.name).toBe("Weekend evenings");
    expect(parsed.priority).toBe(10);
  });

  it("rejects reversed validFrom > validTo and impossible calendar dates", () => {
    const reversed = priceCriteriaSchema.safeParse({
      ...validWritePayload.criteria,
      validFrom: "2026-12-31",
      validTo: "2026-12-01",
    });
    expect(reversed.success).toBe(false);
    if (!reversed.success) {
      expect(reversed.error.issues[0].path).toEqual(["validTo"]);
    }

    const impossible = priceCriteriaSchema.safeParse({
      ...validWritePayload.criteria,
      validFrom: "2026-02-30",
      validTo: null,
    });
    expect(impossible.success).toBe(false);
  });

  it("rejects negative, float, string, or > INT32_MAX VND prices and out-of-range priority", () => {
    expect(
      priceTableWriteSchema.safeParse({
        ...validWritePayload,
        regularPriceVnd: -1,
      }).success,
    ).toBe(false);

    expect(
      priceTableWriteSchema.safeParse({
        ...validWritePayload,
        vipPriceVnd: 95000.5,
      }).success,
    ).toBe(false);

    expect(
      priceTableWriteSchema.safeParse({
        ...validWritePayload,
        couplePriceVnd: 2147483648,
      }).success,
    ).toBe(false);

    expect(
      priceTableWriteSchema.safeParse({
        ...validWritePayload,
        priority: 2147483648,
      }).success,
    ).toBe(false);

    expect(
      priceTableWriteSchema.safeParse({
        ...validWritePayload,
        priority: -2147483649,
      }).success,
    ).toBe(false);

    // Zero VND and negative int32 priority are valid per doc/api-design.md §2
    expect(
      priceTableWriteSchema.safeParse({
        ...validWritePayload,
        regularPriceVnd: 0,
        priority: -10,
      }).success,
    ).toBe(true);
  });

  it("rejects unknown fields in write payloads and rejects empty PATCH", () => {
    expect(
      priceTableWriteSchema.safeParse({
        ...validWritePayload,
        extraField: "hack",
      }).success,
    ).toBe(false);

    expect(priceTablePatchSchema.safeParse({}).success).toBe(false);
    expect(priceTablePatchSchema.safeParse({ priority: 20 }).success).toBe(true);
    expect(comboPatchSchema.safeParse({}).success).toBe(false);
    expect(
      comboPatchSchema.safeParse({ description: null, status: "archived" })
        .success,
    ).toBe(true);
  });

  it("validates listPriceTablesQuerySchema defaults, filters, and rejects unsupported params", () => {
    expect(listPriceTablesQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
    });

    expect(
      listPriceTablesQuerySchema.parse({
        page: "2",
        pageSize: "50",
        q: "  Weekend  ",
        active: "true",
        cinemaClusterId: VALID_CLUSTER_ID,
        format: "imax",
        dayType: "holiday",
        timeSlot: "late",
        previewShowtimeId: VALID_SHOWTIME_ID,
      }),
    ).toEqual({
      page: 2,
      pageSize: 50,
      q: "Weekend",
      active: true,
      cinemaClusterId: VALID_CLUSTER_ID,
      format: "imax",
      dayType: "holiday",
      timeSlot: "late",
      previewShowtimeId: VALID_SHOWTIME_ID,
    });

    // Reject sort, pageSize > 100, invalid active, empty q
    expect(listPriceTablesQuerySchema.safeParse({ sort: "name" }).success).toBe(
      false,
    );
    expect(listPriceTablesQuerySchema.safeParse({ pageSize: "101" }).success).toBe(
      false,
    );
    expect(listPriceTablesQuerySchema.safeParse({ active: "yes" }).success).toBe(
      false,
    );
    expect(listPriceTablesQuerySchema.safeParse({ q: "   " }).success).toBe(false);
  });

  it("validates ComboCreate, ComboPatch, listCombosQuerySchema, DTOs, and path params", () => {
    expect(
      comboCreateSchema.parse({
        name: "  Popcorn  ",
        unitPriceVnd: 50000,
      }),
    ).toEqual({
      name: "Popcorn",
      unitPriceVnd: 50000,
    });

    // Blank string description must fail (use null to clear)
    expect(
      comboCreateSchema.safeParse({
        name: "Popcorn",
        description: "   ",
        unitPriceVnd: 50000,
      }).success,
    ).toBe(false);

    expect(
      comboCreateSchema.safeParse({
        name: "Popcorn",
        description: null,
        unitPriceVnd: 50000,
      }).success,
    ).toBe(true);

    // TEXT NULL per database-design.md §2.4 has no artificial 2000-char ceiling
    expect(
      comboCreateSchema.safeParse({
        name: "Popcorn",
        description: "A".repeat(2500),
        unitPriceVnd: 50000,
      }).success,
    ).toBe(true);

    expect(
      listCombosQuerySchema.parse({ status: "archived", q: "Combo" }),
    ).toEqual({
      page: 1,
      pageSize: 20,
      status: "archived",
      q: "Combo",
    });

    expect(listCombosQuerySchema.safeParse({ sort: "price" }).success).toBe(
      false,
    );

    expect(
      priceTableIdParamSchema.safeParse({ priceTableId: VALID_TABLE_ID }).success,
    ).toBe(true);
    expect(
      priceTableIdParamSchema.safeParse({ priceTableId: "not-a-uuid" }).success,
    ).toBe(false);

    expect(comboIdParamSchema.safeParse({ comboId: VALID_COMBO_ID }).success).toBe(
      true,
    );

    expect(
      priceTablePageResponseSchema.safeParse({
        items: [
          priceTableDtoSchema.parse({
            ...validWritePayload,
            name: "Weekend evenings",
            id: VALID_TABLE_ID,
            conflictingTableIds: [],
          }),
        ],
        page: 1,
        pageSize: 20,
        totalItems: 1,
        resolution: { status: "resolved", tableIds: [VALID_TABLE_ID] },
      }).success,
    ).toBe(true);

    expect(
      comboDtoSchema.safeParse({
        id: VALID_COMBO_ID,
        name: "Popcorn",
        description: null,
        unitPriceVnd: 50000,
        status: "active",
      }).success,
    ).toBe(true);
  });
});
