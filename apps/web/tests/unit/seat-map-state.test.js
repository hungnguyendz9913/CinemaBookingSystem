import { expect, it } from "vitest";
import { publishSeatMapSchema } from "@cinema-booking-system/shared/schemas";
import {
  emptyLayout,
  publishedLayout,
  malformedLayout,
} from "../seat-map-fixtures.js";
const valid = (seats) =>
  publishSeatMapSchema.safeParse({ expectedVersion: null, seats }).success;
it.each([
  [emptyLayout, false],
  [publishedLayout, true],
  [malformedLayout, false],
])("validates snapshot %#", (layout, result) =>
  expect(valid(layout.seats)).toBe(result),
);
import * as m from "../../src/features/seat-map/model.js";
it("creates first row and appends seats", async () => {
  expect(m.addRow([], "A", 3).map((s) => s.label)).toEqual(["A1", "A2", "A3"]);
});
it("rejects duplicate row", async () => {
  expect(() => m.addRow(publishedLayout.seats, "A", 1)).toThrow();
});
it("pairs physically adjacent slots", async () => {
  const seats = m.pair(publishedLayout.seats, 0, 1);
  expect(valid(seats)).toBe(true);
  expect(seats[0].coupleGroup).toBe(seats[1].coupleGroup);
});
it.each([
  [3, 4],
  [0, 8],
  [0, 2],
])("rejects illegal pair %i %i", async (a, b) => {
  expect(() => m.pair(publishedLayout.seats, a, b)).toThrow();
});
it("splits both slots", async () => {
  expect(
    m
      .split(publishedLayout.seats, 16)
      .slice(16, 18)
      .every((s) => s.seatType === "regular" && s.coupleGroup === null),
  ).toBe(true);
});
it("inserts and removes a gap", async () => {
  const seats = m.aisle(publishedLayout.seats, 0, true);
  expect(seats[1].gridX).toBe(2);
  expect(valid(seats)).toBe(true);
  expect(m.aisle(seats, 0, false)[1].gridX).toBe(1);
});
it("rejects splitting a pair with an aisle", async () => {
  expect(() => m.aisle(publishedLayout.seats, 16, true)).toThrow();
});
it("keeps independent row labels and original seat numbers after deleting or appending", () => {
  const slots = m.addRow(m.addRow([], "A", 3), "B", 1);
  slots[2].seatNumber = 101;
  const reduced = m.removeSeat(slots, 1);
  expect(reduced[1]).toMatchObject({ label: "A3", gridX: 1, seatNumber: 101 });
  expect(reduced[2]).toEqual(slots[3]);
  expect(valid(m.appendSeat(reduced, 0))).toBe(true);
  expect(m.removeSeat([slots[0]], 0)).toEqual([]);
});
it("validates duplicate label and coordinate edits", () => {
  const [a, b] = m.addRow([], "A", 2);
  expect(valid([a, { ...b, label: a.label }])).toBe(false);
  expect(valid([a, { ...b, gridX: a.gridX }])).toBe(false);
});
it("preserves frozen publication headers across a renewed token and omits the key on reads", async () => {
  const { createAuthApi } = await import("../../src/features/auth/api.js");
  const requests = [];
  const api = createAuthApi(async (url, options) => {
    requests.push(options);
    return new Response(null, { status: 204 });
  });
  const attempt = {
    method: "POST",
    body: { expectedVersion: null, seats: publishedLayout.seats },
    idempotencyKey: "stable-publication-key",
  };
  await api.requestAuthorized("/test", attempt, "first");
  await api.requestAuthorized("/test", attempt, "renewed");
  await api.requestAuthorized("/test", {}, "renewed");
  expect(requests[0].headers["Idempotency-Key"]).toBe(attempt.idempotencyKey);
  expect(requests[1].headers["Idempotency-Key"]).toBe(attempt.idempotencyKey);
  expect(requests[1].body).toBe(requests[0].body);
  expect(requests[1].headers.Authorization).toBe("Bearer renewed");
  expect(requests[2].headers["Idempotency-Key"]).toBeUndefined();
});
it("preserves draft identities after removing an earlier seat", () => {
  const initial = m.identifySlots(m.addRow([], "A", 3));
  const reduced = m.removeSeat(initial, 0);
  expect(reduced[0].draftId).toBe(initial[1].draftId);
  expect(reduced[1].draftId).toBe(initial[2].draftId);
  expect(m.identifySlots(m.appendSeat(reduced, 0))[2].draftId).not.toBe(
    initial[1].draftId,
  );
});
