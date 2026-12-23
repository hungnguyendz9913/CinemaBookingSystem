import { describe, it, expect } from "vitest";
import * as checkout from "../../src/services/checkout.js";
import { createPricingService } from "../../src/services/pricing-service.js";

describe("BKG-04/06 eligibility", () => {
  const now = new Date("2030-01-01T00:00:00Z");
  const future = new Date(now.getTime() + 1);
  const s = {
    status: "on_sale",
    scheduled_start: future,
    movie_active: true,
    room_active: true,
    cinema_active: true,
  };
  const hold = { status: "active", expires_at: future };
  const input = { showtime: s, hold, now, held: true, status: "pending" };
  it("permits an active hold one millisecond before cutoff", () => {
    expect(checkout.reviewEligibility(input)).toEqual({
      eligible: true,
      bookable: true,
    });
  });
  it.each([
    ["expired at equality", { hold: { ...hold, expires_at: now } }, true],
    [
      "started at equality",
      { showtime: { ...s, scheduled_start: now } },
      false,
    ],
    ["lost seat", { held: false }, true],
    ["released", { hold: { ...hold, status: "released" } }, true],
    ["confirmed", { status: "confirmed" }, true],
    ["cancelled", { status: "cancelled" }, true],
    ["not on sale", { showtime: { ...s, status: "draft" } }, false],
    ["archived cinema", { showtime: { ...s, cinema_active: false } }, false],
    ["archived room", { showtime: { ...s, room_active: false } }, false],
    ["archived movie", { showtime: { ...s, movie_active: false } }, false],
  ])("rejects %s", (_, change, bookable) => {
    expect(checkout.reviewEligibility({ ...input, ...change })).toEqual({
      eligible: false,
      bookable,
    });
  });
});

describe("quoteBookingPricing single-client transaction safety (pg@9.0)", () => {
  it("runs repository reads sequentially on a shared transaction client without overlapping queries", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const track = async (value) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 10));
      inFlight -= 1;
      return value;
    };
    const comboId = "00000000-0000-4000-8000-000000000009";
    const service = createPricingService({
      priceTableRepository: /** @type {any} */ ({
        findShowtimeForPricing: () =>
          track({
            cinema_cluster_id: "00000000-0000-4000-8000-000000000002",
            format: "2d",
            scheduled_start: new Date("2030-01-01T12:00:00Z"),
          }),
        listAllActivePriceTables: () =>
          track([
            {
              id: "00000000-0000-4000-8000-000000000010",
              name: "Default",
              cinema_cluster_id: null,
              format: null,
              day_type: null,
              time_slot: null,
              valid_from: null,
              valid_to: null,
              priority: 10,
              regular_price_vnd: 90000,
              vip_price_vnd: 120000,
              couple_price_vnd: 170000,
              is_active: true,
            },
          ]),
        listActiveHolidayDates: () => track([]),
      }),
      concessionComboRepository: /** @type {any} */ ({
        findCombosByIds: () =>
          track([
            {
              id: comboId,
              name: "Popcorn",
              description: null,
              unit_price_vnd: 50000,
              is_active: true,
            },
          ]),
      }),
    });

    const quote = await service.quoteBookingPricing({
      showtimeId: "00000000-0000-4000-8000-000000000005",
      seats: [
        {
          unitId: "00000000-0000-4000-8000-000000000008",
          seatLabels: ["A1"],
          seatType: "regular",
        },
      ],
      concessionRequests: [{ comboId, quantity: 1 }],
    });

    expect(quote.totalVnd).toBe(140000);
    expect(maxInFlight).toBe(1);
  });
});
