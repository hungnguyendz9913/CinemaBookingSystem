import { it, expect } from "vitest";
import * as shared from "../src/index.js";
it.each([
  [0, 90000, 0],
  [2, 30000, 60000],
  [1, 2147483647, 2147483647],
  [2, 1100000000, null],
  [-1, 1000, null],
  [0.5, 1000, null],
  [2147483648, 0, null],
  [1, -1, null],
  [1, 0, 0],
  [null, 25000, null],
])("checks draft quantity %s at %s VND", (quantity, price, total) => {
  expect(
    shared.previewConcessions([{ id: "c", unitPriceVnd: price }], {
      c: quantity,
    }),
  ).toBe(total);
});

it("counts duplicate combo IDs across shifted pages at most once", () => {
  expect(
    shared.previewConcessions(
      [
        { id: "c", unitPriceVnd: 30000 },
        { id: "c", unitPriceVnd: 30000 },
        { id: "d", unitPriceVnd: 50000 },
      ],
      { c: 1, d: 2 },
    ),
  ).toBe(130000);
});

it("returns null when duplicate combo IDs carry conflicting unit prices", () => {
  expect(
    shared.previewConcessions(
      [
        { id: "c", unitPriceVnd: 30000 },
        { id: "c", unitPriceVnd: 35000 },
      ],
      { c: 1 },
    ),
  ).toBeNull();
});
