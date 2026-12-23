import * as schemas from "../src/schemas/index.js";
import { describe, expect, it } from "vitest";

const seat = {
  rowLabel: "A", seatNumber: 1, label: "A1", segmentIndex: 0, segmentOrder: 0,
  gridX: 0, gridY: 0, seatType: "regular", coupleGroup: null,
};
const next = { ...seat, label: "A2", seatNumber: 2, gridX: 1, segmentOrder: 1 };

describe("seat map contracts", () => {
  it("accepts a valid unordered layout containing every seat type", () => {
    const seats = [
      { ...next, seatType: "couple", coupleGroup: "C1" },
      { ...seat, seatType: "couple", coupleGroup: "C1" },
      { ...next, label: "A3", gridX: 2, segmentOrder: 2, seatType: "vip" },
      { ...next, label: "A5", gridX: 4, segmentIndex: 1, segmentOrder: 0 },
    ];
    expect(schemas.publishSeatMapSchema.safeParse({ expectedVersion: null, seats }).success).toBe(true);
  });
  it.each([undefined, 0, -1, 1.5, 2147483648])("rejects invalid expectedVersion %s", (expectedVersion) => {
    expect(schemas.publishSeatMapSchema.safeParse({ expectedVersion, seats: [seat] }).success).toBe(false);
  });
  it("rejects a segment spanning more than one physical row", () => {
    const seats = [seat, { ...next, gridY: 1 }];
    expect(schemas.publishSeatMapSchema.safeParse({ expectedVersion: 1, seats }).success).toBe(false);
  });
  it.each([
    [], [{ ...seat, extra: true }], [{ ...seat, rowLabel: " " }], [{ ...seat, rowLabel: "a".repeat(11) }],
    [{ ...seat, label: "".padEnd(21, "a") }], [{ ...seat, gridX: -1 }], [{ ...seat, segmentIndex: -1 }],
    [{ ...seat, seatNumber: 2147483648 }], [{ ...seat, gridY: 0.1 }],
    [{ ...seat, coupleGroup: "Wrong" }], [{ ...seat, seatType: "couple", coupleGroup: null }],
  ].map((seats) => [seats]))("rejects invalid seat shape or value %j", (seats) => {
    expect(schemas.publishSeatMapSchema.safeParse({ expectedVersion: 1, seats }).success).toBe(false);
  });
  it.each([
    [seat, { ...next, label: "A1" }],
    [seat, { ...next, gridX: 0, rowLabel: "B" }],
    [seat, { ...next, gridX: 0, gridY: 1 }],
    [seat, { ...next, gridX: 2 }],
    [seat, { ...next, segmentOrder: 0 }],
    [seat, { ...next, segmentOrder: 2 }],
    [{ ...seat, segmentOrder: 1 }],
    [{ ...seat, seatType: "couple", coupleGroup: "C1" }],
    [{ ...seat, seatType: "couple", coupleGroup: "C1" },
      { ...next, segmentIndex: 1, segmentOrder: 0, seatType: "couple", coupleGroup: "C1" }],
    [{ ...seat, seatType: "couple", coupleGroup: "C1" },
      { ...next, rowLabel: "B", gridY: 1, segmentOrder: 0, seatType: "couple", coupleGroup: "C1" }],
  ].map((seats) => [seats]))("rejects invalid geometry or pairing %j", (seats) => {
    expect(schemas.publishSeatMapSchema.safeParse({ expectedVersion: 1, seats }).success).toBe(false);
  });
  it.each(["x".repeat(16), "Z_0-".repeat(32)])("accepts valid key %s", (key) => {
    expect(schemas.seatMapIdempotencyKeySchema.parse(key)).toBe(key);
  });
  it.each([undefined, "x".repeat(15), "x".repeat(129), "x".repeat(15) + "!", " " + "x".repeat(16)])(
    "rejects invalid key %s", (key) => {
      expect(schemas.seatMapIdempotencyKeySchema.safeParse(key).success).toBe(false);
    },
  );
});
