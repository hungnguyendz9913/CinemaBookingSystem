import { describe, expect, it } from "vitest";
import { toPublicSeatUnits } from "../../src/repositories/showtime-repository.js";

function seat(number, overrides = {}) {
  return {
    inventory_id: `seat-${number}`, row_label: "A", seat_number: number,
    seat_label: `A${number}`, segment_index: 0, segment_order: number - 1,
    grid_x: number - 1, grid_y: 0, seat_type: "regular",
    couple_group_key: null, seat_status: "available", ...overrides,
  };
}

const couple = (number, overrides = {}) => seat(number, {
  seat_type: "couple", couple_group_key: "A-couple", ...overrides,
});

describe("Public seat units", () => {
  it.each(["regular", "vip"])("renders %s as one seat unit", (seatType) => {
    expect(toPublicSeatUnits([seat(1, { seat_type: seatType })])).toEqual([{
      unitId: "seat-1", seatType, status: "available",
      slots: [{ rowLabel: "A", seatNumber: 1, label: "A1", segmentIndex: 0, segmentOrder: 0, gridX: 0, gridY: 0, seatType, coupleGroup: null }],
    }]);
  });

  it.each(["available", "held", "booked"])("represents a complete %s Couple with one ID", (status) => {
    expect(toPublicSeatUnits([couple(1, { seat_status: status }), couple(2, { seat_status: status })])).toMatchObject([
      { unitId: "seat-1", seatType: "couple", status, slots: [{ label: "A1" }, { label: "A2" }] },
    ]);
  });

  it("keeps a Couple unavailable when one slot is occupied", () => {
    expect(toPublicSeatUnits([couple(1), couple(2, { seat_status: "held" })])).toMatchObject([{ status: "held" }]);
  });

  it("does not expose an incomplete Couple as selectable", () => {
    expect(toPublicSeatUnits([couple(1)])).toEqual([]);
  });

  it("does not group a malformed Couple across physical rows", () => {
    expect(toPublicSeatUnits([couple(1), couple(2, { grid_y: 1 })])).toEqual([]);
  });
});
