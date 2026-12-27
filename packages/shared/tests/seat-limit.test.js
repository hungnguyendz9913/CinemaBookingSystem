import { describe, expect, it } from "vitest";
import { countPhysicalSeats, MAX_PHYSICAL_SEATS_PER_BOOKING } from "../src/index.js";

const unit = (unitId, size = 1) => ({ unitId, slots: Array.from({ length: size }, () => ({})) });

describe("physical seat limit", () => {
  const units = [unit("regular"), unit("vip"), unit("couple", 2)];

  it("allows eight physical seats per booking", () => {
    expect(MAX_PHYSICAL_SEATS_PER_BOOKING).toBe(8);
  });

  it.each([
    [[], 0], [["regular", "vip"], 2], [["couple"], 2], [["regular", "couple"], 3], [["missing", "vip"], 1],
  ])("counts %j as %d seats", (ids, expected) => {
    expect(countPhysicalSeats(units, ids)).toBe(expected);
  });
});
