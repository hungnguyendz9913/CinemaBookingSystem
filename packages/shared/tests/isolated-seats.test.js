import { describe, expect, it } from "vitest";
import { createsIsolatedSeat } from "../src/index.js";

const unit = (unitId, start, end = start, extra = {}) => ({
  unitId, status: "available",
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
    ["permits filling an existing isolated seat", [unit("a", 0)], ["a"], [], false],
    ["separates units across gaps", [unit("a", 0), unit("b", 2)], ["a"], [], false],
    ["keeps aisle segments independent", [unit("a", 0), unit("b", 1, 1, { segmentIndex: 1 })], ["a"], [], false],
    ["keeps different physical rows independent", [unit("a", 0), unit("b", 1, 1, { gridY: 1 })], ["a"], [], false],
    ["counts a Couple as one unit spanning both slots", [unit("a", 0, 1), unit("b", 2)], ["a"], [], true],
    ["evaluates seats released by the owner's replacement", [{ ...row[0], status: "held" }, ...row.slice(1)], ["b"], ["a"], true],
    ["excludes seats held by other bookings", [{ ...row[0], status: "held" }, ...row.slice(1)], ["b"], [], false],
  ])("%s", (_name, units, requestedIds, ownedIds, expected) => {
    expect(createsIsolatedSeat(units, requestedIds, ownedIds)).toBe(expected);
  });
});
