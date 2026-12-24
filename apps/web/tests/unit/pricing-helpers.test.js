import { pendingCreates } from "../../src/features/pricing/pending-create.js";
import {
  planPatch,
  pendingPatch,
  confirmsPatch,
} from "../../src/features/pricing/editor-consistency.js";
import { describe, expect, it, vi } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { ApiError } from "../../src/features/auth/api.js";
import {
  buildCombosQueryString,
  buildPriceTablesQueryString,
  createPricingAdminApi,
} from "../../src/features/pricing/api.js";
import {
  buildReturnListPath,
  comboFormSchema,
  describeCriteriaSummary,
  formatDayTypeLabel,
  formatScreeningFormatLabel,
  formatTimeSlotLabel,
  localizePricingFieldError,
  mapPricingApiError,
  matchesSubmittedCombo,
  matchesSubmittedPriceTable,
  parseComboFormToPayload,
  parsePriceTableFormToPayload,
  reconcileCreatedRecord,
  toSafeSearchQuery,
} from "../../src/features/pricing/helpers.js";

describe("apps/web pricing & combo helper functions", () => {
  it.each(["price", "combo"])(
    "normalizes valid UUIDs and rejects incomplete or mismatched %s detail reads and updates",
    async (kind) => {
      const id = "00000000-0000-4000-8000-000000000001";
      const other = "00000000-0000-4000-8000-000000000002";
      const row =
        kind === "combo"
          ? {
              id: other,
              name: "C",
              unitPriceVnd: 1,
              description: null,
              status: "active",
            }
          : {
              id: other,
              name: "A",
              criteria: {
                cinemaClusterId: null,
                format: null,
                dayType: null,
                timeSlot: null,
                validFrom: null,
                validTo: null,
              },
              priority: 0,
              regularPriceVnd: 1,
              vipPriceVnd: 2,
              couplePriceVnd: 3,
              active: true,
              conflictingTableIds: [],
            };
      const canonical = "abcdefab-1111-4111-8111-111111111111";
      const mixed = createPricingAdminApi(async () => ({
        ...row,
        id: canonical.toUpperCase(),
      }));
      const read = kind === "combo" ? mixed.getCombo : mixed.getPriceTable;
      await expect(read(canonical)).resolves.toMatchObject({ id: canonical });
      for (const data of [{ id }, row]) {
        const api = createPricingAdminApi(async () => data);
        const get = kind === "combo" ? api.getCombo : api.getPriceTable;
        const update =
          kind === "combo" ? api.updateCombo : api.updatePriceTable;
        await expect(get(id)).rejects.toBeInstanceOf(ApiError);
        await expect(update(id, {})).rejects.toMatchObject({ status: 0 });
      }
    },
  );

  it.each([null, {}, { id: "00000000-0000-4000-8000-000000000001" }])(
    "treats an incomplete successful write response as uncertain (%j)",
    async (body) => {
      const api = createPricingAdminApi(async () => body);
      for (const response of [
        api.createPriceTable({}),
        api.updatePriceTable("test", {}),
        api.createCombo({}),
        api.updateCombo("test", {}),
      ]) {
        await expect(response).rejects.toMatchObject({ status: 0, code: "NETWORK_ERROR" });
      }
    },
  );

  it("builds clean query strings omitting blank or empty optional filters for ADM-17", () => {
    expect(
      buildPriceTablesQueryString({
        page: 2,
        pageSize: 20,
        q: "   ",
        active: "",
        cinemaClusterId: "",
        format: "imax",
        dayType: "holiday",
        timeSlot: "",
        previewShowtimeId: "",
      }),
    ).toBe("?page=2&pageSize=20&format=imax&dayType=holiday");

    expect(
      buildPriceTablesQueryString({
        page: 1,
        pageSize: 20,
        q: "  Cuối tuần ",
        active: "true",
        previewShowtimeId: "00000000-0000-4000-8000-000000000005",
      }),
    ).toBe(
      "?page=1&pageSize=20&q=Cu%E1%BB%91i+tu%E1%BA%A7n&active=true&previewShowtimeId=00000000-0000-4000-8000-000000000005",
    );
  });

  it("builds clean query strings omitting blank filters for ADM-21", () => {
    expect(buildCombosQueryString({ page: 1, pageSize: 20, q: "", status: "" })).toBe(
      "?page=1&pageSize=20",
    );
    expect(
      buildCombosQueryString({
        page: 2,
        pageSize: 10,
        q: "  Bắp ",
        status: "archived",
      }),
    ).toBe("?page=2&pageSize=10&q=B%E1%BA%AFp&status=archived");
  });

  it("converts SCR-ADM-10 form values into strict ADM-18/ADM-20 payloads with null wildcards", () => {
    const payload = parsePriceTableFormToPayload({
      name: "  Cuối tuần tối  ",
      cinemaClusterId: "",
      format: "2d",
      dayType: "weekend",
      timeSlot: "evening",
      validFrom: "2026-12-01",
      validTo: "",
      priority: "10",
      regularPriceVnd: "90000",
      vipPriceVnd: "120000",
      couplePriceVnd: "170000",
      active: true,
    });

    expect(payload).toEqual({
      name: "Cuối tuần tối",
      criteria: {
        cinemaClusterId: null,
        format: "2d",
        dayType: "weekend",
        timeSlot: "evening",
        validFrom: "2026-12-01",
        validTo: null,
      },
      priority: 10,
      regularPriceVnd: 90000,
      vipPriceVnd: 120000,
      couplePriceVnd: 170000,
      active: true,
    });
  });

  it("converts SCR-ADM-12 form values into strict ADM-22/ADM-24 payloads mapping blank description to null", () => {
    expect(
      parseComboFormToPayload({
        name: "  Combo Solo ",
        description: "   ",
        unitPriceVnd: "65000",
      }),
    ).toEqual({
      name: "Combo Solo",
      description: null,
      unitPriceVnd: 65000,
    });

    expect(
      parseComboFormToPayload({
        name: "Combo Đôi",
        description: "  1 Bắp lớn + 2 Nước lớn  ",
        unitPriceVnd: "95000",
      }),
    ).toEqual({
      name: "Combo Đôi",
      description: "1 Bắp lớn + 2 Nước lớn",
      unitPriceVnd: 95000,
    });
  });

  it("renders readable Vietnamese labels for formats, day types, time slots, and criteria summary", () => {
    expect(formatScreeningFormatLabel("imax")).toBe("IMAX");
    expect(formatDayTypeLabel("holiday")).toBe("Ngày lễ");
    expect(formatTimeSlotLabel("evening")).toContain("Tối");

    const summary = describeCriteriaSummary(
      {
        cinemaClusterId: "11111111-1111-4111-8111-111111111111",
        format: "3d",
        dayType: "weekend",
        timeSlot: "evening",
        validFrom: "2026-12-01",
        validTo: "2026-12-31",
      },
      new Map([["11111111-1111-4111-8111-111111111111", "Cinema Quận 1"]]),
    );
    expect(summary).toContain("Cinema Quận 1");
    expect(summary).toContain("3D");
    expect(summary).toContain("Cuối tuần");
    expect(summary).toContain("01/12/2026");
    expect(summary).toContain("31/12/2026");
  });

  it("summarizes global wildcard criteria cleanly in Vietnamese", () => {
    const summary = describeCriteriaSummary({
      cinemaClusterId: null,
      format: null,
      dayType: null,
      timeSlot: null,
      validFrom: null,
      validTo: null,
    });
    expect(summary).toContain("Toàn hệ thống");
  });

  it("localizes Zod/server validation error messages into Vietnamese", () => {
    expect(
      localizePricingFieldError("criteria.validTo", "validTo must be on or after validFrom"),
    ).toContain("Ngày kết thúc");
    expect(
      localizePricingFieldError("criteria.cinemaClusterId", "Cinema cluster does not exist"),
    ).toContain("cụm rạp");
    expect(
      localizePricingFieldError("regularPriceVnd", "Amount must be at least 0 VND"),
    ).toContain("0");
  });

  it("maps API errors to safe Vietnamese feedback without exposing internals", () => {
    const rateLimited = mapPricingApiError(
      new ApiError({
        status: 429,
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
        message: "Too many",
        retryAfterSeconds: 30,
      }),
    );
    expect(rateLimited.variant).toBe("warning");
    expect(rateLimited.message).toContain("30");

    const notFound = mapPricingApiError(
      new ApiError({
        status: 404,
        code: ERROR_CODES.RESOURCE_NOT_FOUND,
        message: "Missing",
      }),
    );
    expect(notFound.variant).toBe("error");
    expect(notFound.message).toContain("Không tìm thấy");

    const network = mapPricingApiError(
      new ApiError({
        status: 0,
        code: "NETWORK_ERROR",
        message: "Offline",
      }),
    );
    expect(network.variant).toBe("error");
    expect(network.message).toContain("kết nối");
    expect(network.uncertainOutcome).toBeFalsy();

    // COMMON-13: uncertain write outcome must warn to verify list before retrying
    const uncertainCreate = mapPricingApiError(
      new ApiError({
        status: 0,
        code: "NETWORK_ERROR",
        message: "Connection reset",
      }),
      { operation: "create" },
    );
    expect(uncertainCreate.variant).toBe("warning");
    expect(uncertainCreate.uncertainOutcome).toBe(true);
    expect(uncertainCreate.title).toMatch(/chưa xác định được kết quả/i);
    expect(uncertainCreate.message).toMatch(/kiểm tra lại danh sách/i);

    const uncertainTimeout = mapPricingApiError(
      new ApiError({
        status: 504,
        code: ERROR_CODES.INTERNAL_ERROR,
        message: "Gateway timeout",
      }),
      { operation: "update" },
    );
    expect(uncertainTimeout.variant).toBe("warning");
    expect(uncertainTimeout.uncertainOutcome).toBe(true);
  });

  it("preserves safe list query strings in buildReturnListPath and accepts long TEXT descriptions", () => {
    expect(
      buildReturnListPath("/admin/combos", "?status=archived&q=Popcorn&page=2"),
    ).toBe("/admin/combos?status=archived&q=Popcorn&page=2");
    expect(buildReturnListPath("/admin/prices", "")).toBe("/admin/prices");
    expect(buildReturnListPath("/admin/prices", "https://evil.example")).toBe(
      "/admin/prices",
    );
    expect(buildReturnListPath("/admin/prices", "/other-route")).toBe(
      "/admin/prices",
    );

    expect(
      comboFormSchema.safeParse({
        name: "Combo Đại Tiệc",
        description: "Mô tả dài ".repeat(300),
        unitPriceVnd: "199000",
      }).success,
    ).toBe(true);
  });

  it("sends only approved OPS-01 query parameters for listPreviewShowtimes and never sends unapproved q", async () => {
    const requestSpy = vi.fn().mockResolvedValue({ items: [], totalItems: 0 });
    const api = createPricingAdminApi(requestSpy);

    await api.listPreviewShowtimes(
      /** @type {any} */ ({
        page: 2,
        pageSize: 50,
        q: "River",
        cinemaClusterId: "11111111-1111-4111-8111-111111111111",
      }),
    );

    expect(requestSpy).toHaveBeenCalledTimes(1);
    const requestedPath = String(requestSpy.mock.calls[0][0]);
    const url = new URL(`http://local${requestedPath}`);
    expect(url.pathname).toBe("/operations/showtimes");
    expect(url.searchParams.has("q")).toBe(false);
    expect(url.searchParams.get("page")).toBe("2");
    expect(url.searchParams.get("pageSize")).toBe("50");
    expect(url.searchParams.get("cinemaClusterId")).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
  });

  it("clamps reconciliation search query q to at most 100 UTF-16 chars per api-design.md §2", () => {
    expect(toSafeSearchQuery("  Combo Solo  ")).toBe("Combo Solo");
    expect(toSafeSearchQuery("   ")).toBe("");

    const long110 = "A".repeat(110);
    const clamped = toSafeSearchQuery(long110);
    expect(clamped.length).toBe(100);
    expect(long110.startsWith(clamped)).toBe(true);

    // Trailing space right at boundary 100 must be trimmed without exceeding 100
    const boundarySpace = `${"B".repeat(99)} ${"C".repeat(20)}`;
    expect(toSafeSearchQuery(boundarySpace)).toBe("B".repeat(99));

    // Must not split a UTF-16 surrogate pair across index 100
    const emojiAtBoundary = `${"X".repeat(99)}🍿extra`;
    const emojiSafe = toSafeSearchQuery(emojiAtBoundary);
    expect(emojiSafe.length).toBeLessThanOrEqual(100);
    expect(emojiSafe).toBe("X".repeat(99));
  });

  it("matches created combo and price table records by full payload attributes", () => {
    expect(
      matchesSubmittedCombo(
        {
          id: "1",
          name: "Combo Đôi",
          description: "1 Bắp + 2 Nước",
          unitPriceVnd: 95000,
          status: "active",
        },
        {
          name: "Combo Đôi",
          description: "1 Bắp + 2 Nước",
          unitPriceVnd: 95000,
        },
      ),
    ).toBe(true);

    // Different price or archived status must not falsely match a newly created combo
    expect(
      matchesSubmittedCombo(
        {
          id: "2",
          name: "Combo Đôi",
          description: "1 Bắp + 2 Nước",
          unitPriceVnd: 85000,
          status: "active",
        },
        {
          name: "Combo Đôi",
          description: "1 Bắp + 2 Nước",
          unitPriceVnd: 95000,
        },
      ),
    ).toBe(false);
    expect(
      matchesSubmittedCombo(
        {
          id: "3",
          name: "Combo Đôi",
          description: "1 Bắp + 2 Nước",
          unitPriceVnd: 95000,
          status: "archived",
        },
        {
          name: "Combo Đôi",
          description: "1 Bắp + 2 Nước",
          unitPriceVnd: 95000,
        },
      ),
    ).toBe(false);

    const pricePayload = {
      name: "Cuối tuần tối",
      criteria: {
        cinemaClusterId: null,
        format: "2d",
        dayType: "weekend",
        timeSlot: "evening",
        validFrom: "2026-12-01",
        validTo: null,
      },
      priority: 10,
      regularPriceVnd: 90000,
      vipPriceVnd: 120000,
      couplePriceVnd: 170000,
      active: true,
    };
    const cluster = "abcdefab-1111-4111-8111-111111111111";
    const withCluster = (cinemaClusterId) => ({
      ...pricePayload,
      criteria: { ...pricePayload.criteria, cinemaClusterId },
    });
    expect(
      matchesSubmittedPriceTable(
        withCluster(cluster.toUpperCase()),
        withCluster(cluster),
      ),
    ).toBe(true);
    expect(
      matchesSubmittedPriceTable(
        withCluster(cluster),
        withCluster("bcdefabc-1111-4111-8111-111111111111"),
      ),
    ).toBe(false);
    expect(
      matchesSubmittedPriceTable({ id: "pt-1", ...pricePayload }, pricePayload),
    ).toBe(true);
    expect(
      matchesSubmittedPriceTable(
        { id: "pt-2", ...pricePayload, priority: 20 },
        pricePayload,
      ),
    ).toBe(false);
    expect(
      matchesSubmittedPriceTable(
        {
          id: "pt-3",
          ...pricePayload,
          criteria: { ...pricePayload.criteria, format: "3d" },
        },
        pricePayload,
      ),
    ).toBe(false);
  });

  it.each([
    [[{id:"a"}, {id:"a"}], 2],
    [[{id:"a"}, {id:"b"}], 2],
    [[{id:"x"}], 0],
    [[], undefined],
  ])("keeps incomplete or ambiguous create reconciliation locked (%j)", async (items, totalItems) => {
    const result = await reconcileCreatedRecord({
      fetchPage: async () => ({items, totalItems, page:1, pageSize:20}),
      matches: (item) => item.id !== "x",
    });
    expect(result.status).toBe("inconclusive");
  });
  it("paginates reconciliation across multiple pages and fails closed when scan cap or inconsistent totals are hit", async () => {
    const pagesFetched = [];
    const found = await reconcileCreatedRecord({
      fetchPage: async ({ page }) => {
        pagesFetched.push(page);
        if (page === 1) {
          return {
            items: Array.from({ length: 20 }, (_, idx) => ({ id: String(idx), tag: "other" })),
            page: 1,
            pageSize: 20,
            totalItems: 21,
          };
        }
        return {
          items: [{ id: "20", tag: "target" }],
          page: 2,
          pageSize: 20,
          totalItems: 21,
        };
      },
      matches: (item) => item.tag === "target",
    });
    expect(found).toEqual({ status: "found", match: { id: "20", tag: "target" } });
    expect(pagesFetched).toEqual([1, 2]);

    const notFound = await reconcileCreatedRecord({
      fetchPage: async () => ({
        items: [{ id: "1", tag: "other" }],
        page: 1,
        pageSize: 100,
        totalItems: 1,
      }),
      matches: (item) => item.tag === "target",
    });
    expect(notFound).toEqual({ status: "not_found" });

    // Exceeding maxPages with remaining totalItems MUST fail closed as inconclusive
    const capped = await reconcileCreatedRecord({
      maxPages: 2,
      pageSize: 100,
      fetchPage: async ({ page }) => ({
        items: Array.from({ length: 100 }, (_, idx) => ({ id: `${page}-${idx}`, tag: "other" })),
        page,
        pageSize: 100,
        totalItems: 350,
      }),
      matches: (item) => item.tag === "target",
    });
    expect(capped).toEqual({
      status: "inconclusive",
      scannedCount: 200,
      totalItems: 350,
    });
  });
});

describe("Pricing consistency (#57)", () => {
  it("R1 treats criteria as one atomic field", () => {
    const a = { criteria: { format: "2d", dayType: null }, active: true };
    const b = { criteria: { format: "3d", dayType: null }, active: true };
    expect(planPatch(a, b, { ...a, active: false })).toEqual({
      criteria: b.criteria,
    });
    expect(
      planPatch(a, b, { criteria: { format: "2d", dayType: "weekday" } }),
    ).toBeNull();
  });
  it("R6 refuses a stale completion after reconciliation and a subsequent edit", () => {
    const key = "test:patch:late";
    const first = pendingPatch(key);
    const second = pendingPatch(key);
    try {
      first.save({ name: "Earlier" });
      expect(confirmsPatch(second.read(), { name: "Old" })).toBe(false);
      second.save(null);
      second.save({ name: "Later" });
      first.save(null);
      expect(second.read()).toEqual({ name: "Later" });
    } finally {
      localStorage.removeItem(key);
    }
  });
});

describe("Pending create migration (#57)", () => {
  const a = { name: "First", description: "", unitPriceVnd: "70000" },
    b = { ...a, name: "Second" };
  const store = (key) =>
    pendingCreates(
      key,
      comboFormSchema,
      parseComboFormToPayload,
      matchesSubmittedCombo,
    );
  it.each(["first", "second"])(
    "R6 deduplicates across stores and retires only the %s attempt",
    (which) => {
      const key = "pending-" + which;
      sessionStorage.setItem(
        key,
        JSON.stringify([a, { ...b, name: " second " }]),
      );
      localStorage.setItem(key, JSON.stringify([b]));
      const attempts = store(key);
      expect(attempts.find(parseComboFormToPayload(a))).toBeTruthy();
      attempts.remove(parseComboFormToPayload(which === "first" ? a : b));
      expect(JSON.parse(localStorage.getItem(key))).toEqual([
        which === "first" ? b : a,
      ]);
      expect(sessionStorage.getItem(key)).toBeNull();
      localStorage.removeItem(key);
    },
  );
  it("R6 reads the legacy form even when the newer store is malformed", () => {
    const key = "pending-corrupt";
    sessionStorage.setItem(key, JSON.stringify(a));
    localStorage.setItem(key, "{");
    expect(store(key).latest()).toEqual(parseComboFormToPayload(a));
    sessionStorage.removeItem(key);
    localStorage.removeItem(key);
  });
  it("R6 retains the legacy copy if persisting the combined list fails", () => {
    const key = "pending-quota";
    sessionStorage.setItem(key, JSON.stringify(a));
    localStorage.setItem(key, JSON.stringify([b]));
    const spy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("Quota");
      });
    try {
      store(key).add({ ...a, name: "Third" });
      expect(sessionStorage.getItem(key)).not.toBeNull();
      expect(store(key).find(parseComboFormToPayload(a))).toBeTruthy();
      expect(store(key).find(parseComboFormToPayload(b))).toBeTruthy();
    } finally {
      spy.mockRestore();
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    }
  });
  it("R6 keeps removed attempts retired when localStorage writes fail", () => {
    const key = "pending-remove-quota";
    sessionStorage.setItem(key, JSON.stringify(a));
    localStorage.setItem(key, JSON.stringify([b]));
    const setSpy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("Quota");
      });
    const removeSpy = vi
      .spyOn(Storage.prototype, "removeItem")
      .mockImplementation(() => {
        throw new Error("Blocked");
      });
    try {
      const attempts = store(key);
      attempts.remove(parseComboFormToPayload(a));
      expect(attempts.find(parseComboFormToPayload(a))).toBeNull();
      expect(attempts.find(parseComboFormToPayload(b))).toBeTruthy();
      attempts.remove(parseComboFormToPayload(b));
      expect(attempts.find(parseComboFormToPayload(b))).toBeNull();
      expect(attempts.latest()).toBeNull();
    } finally {
      setSpy.mockRestore();
      removeSpy.mockRestore();
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    }
  });
  it("R6 ignores malformed pendingPatch entries instead of blocking saves", () => {
    const key = "test:patch:malformed";
    try {
      localStorage.setItem(key, "{}");
      const attempt = pendingPatch(key);
      expect(attempt.read()).toBeNull();
      expect(attempt.save({ name: "Fresh" })).toBe(true);
      expect(attempt.read()).toEqual({ name: "Fresh" });
    } finally {
      localStorage.removeItem(key);
    }
  });
});
