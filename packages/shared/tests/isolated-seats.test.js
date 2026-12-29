import { describe, expect, it } from "vitest";
import { createsIsolatedSeat } from "../src/index.js";

const unit = (unitId, start, end = start, extra = {}) => ({
  unitId, status: "available", seatType: end === start ? "regular" : "couple",
  slots: Array.from({ length: end - start + 1 }, (_, index) => ({
    rowLabel: "A", gridX: start + index, gridY: 0, segmentIndex: 0,
    ...extra,
  })),
});

describe("isolated seat selection", () => {
  const row = [unit("a", 0), unit("b", 1), unit("c", 2), unit("d", 3)];

  it.each([
    ["permits holding a row edge with three remaining seats", row, ["a"], [], false],
    ["rejects a newly isolated edge seat", row, ["b"], [], true],
    ["allows either end of a four-seat row for three adjacent guests", row, ["a", "b", "c"], [], false],
    ["allows the opposite end for three adjacent guests", row, ["d", "b", "c"], [], false],
    ["allows four adjacent guests in a five-seat row", [...row, unit("e", 4)], ["b", "c", "d", "e"], [], false],
    ["rejects two new isolated edges", [...row, unit("e", 4)], ["b", "c", "d"], [], true],
    ["rejects an edge gap when the same two guests can sit at the edge", [...row, unit("e", 4)], ["b", "c"], [], true],
    ["rejects a new interior gap", row, ["a", "b", "d"], [], true],
    ["can leave a pre-existing gap while using the exception", [...row, unit("existing", 6)], ["b", "c", "d"], [], false],
    ["allows a released owned edge to become isolated on replacement", row.map((seat, i) => i < 2 ? { ...seat, status: "held" } : seat), ["b", "c", "d"], ["a", "b"], false],
    ["uses owned held units when looking for an alternative", [{ ...row[0], status: "held" }, ...row.slice(1), unit("e", 4)], ["b", "c"], ["a"], true],
    ["rejects a contiguous selection leaving a new interior unit beside another hold", [...row, { ...unit("e", 4), status: "held" }], ["a", "b", "c"], [], true],
    ["does not count unavailable units as alternative placements", [...row.slice(0, 3), { ...row[3], status: "held" }, { ...unit("e", 4), status: "booked" }], ["b", "c"], [], false],
    ["does not extend the exception to bookings spanning segments", [...row, unit("e", 4, 4, { segmentIndex: 1 })], ["b", "c", "d", "e"], [], true],
    ["considers only alternatives with the same seat types", [{ ...row[0], seatType: "vip" }, { ...row[1], seatType: "vip" }, ...row.slice(2), unit("e", 4)], ["b", "c"], [], false],
    ["accepts a complete Couple and adjacent single as a three-person group", [unit("a", 0), unit("pair", 1, 2), unit("d", 3)], ["pair", "d"], [], false],
    ["allows a complete Couple when its only placement leaves an edge unit", [unit("pair", 0, 1), unit("c", 2)], ["pair"], [], false],
    ["takes an alternative at the aisle boundary in the same segment", [...row, unit("e", 4), unit("f", 5, 5, { segmentIndex: 1 })], ["b", "c"], [], true],
    ["ignores gap-free placements in a different segment", [...row, unit("e", 4, 4, { segmentIndex: 1 }), unit("f", 5, 5, { segmentIndex: 1 }), unit("g", 6, 6, { segmentIndex: 1 })], ["b", "c", "d"], [], false],
    ["permits filling an existing isolated seat", [unit("a", 0)], ["a"], [], false],
    ["separates units across gaps", [unit("a", 0), unit("b", 2)], ["a"], [], false],
    ["keeps aisle segments independent", [unit("a", 0), unit("b", 1, 1, { segmentIndex: 1 })], ["a"], [], false],
    ["keeps different physical rows independent", [unit("a", 0), unit("b", 1, 1, { gridY: 1 })], ["a"], [], false],
    ["counts an unselected Couple as one isolated unit", [unit("a", 0), unit("pair", 1, 2), unit("d", 3)], ["a", "d"], [], true],
    ["evaluates seats released by the owner's replacement", [{ ...row[0], status: "held" }, ...row.slice(1)], ["b"], ["a"], true],
    ["excludes seats held by other bookings", [{ ...row[0], status: "held" }, ...row.slice(1)], ["b"], [], false],
  ])("%s", (_name, units, requestedIds, ownedIds, expected) => {
    expect(createsIsolatedSeat(units, requestedIds, ownedIds)).toBe(expected);
  });
});
