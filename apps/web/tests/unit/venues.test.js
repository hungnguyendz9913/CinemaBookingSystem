import { it, expect } from "vitest";
import {
  editorState,
  layoutStatus,
  venueLinks,
} from "../../src/features/venues/venue-state.js";

it.each([
  [0, false],
  [1, true],
  [150, true],
  [151, false],
])("cluster length %i", (length, valid) => {
  expect(editorState(null, false, "a".repeat(length), "Q1").valid).toBe(valid);
});
it.each([
  [0, false],
  [1, true],
  [255, true],
  [256, false],
])("location length %i", (length, valid) => {
  expect(editorState(null, false, "A", "b".repeat(length)).valid).toBe(valid);
});
it.each([
  [0, false],
  [1, true],
  [100, true],
  [101, false],
])("room length %i", (length, valid) => {
  expect(editorState(null, true, "a".repeat(length), "").valid).toBe(valid);
});
it("keeps dirty whitespace separate from normalized patches", () => {
  const record = { name: "A", location: "Q1" };
  expect(editorState(record, false, "A ", "Q1")).toMatchObject({
    dirty: true,
    changes: {},
  });
  expect(editorState(record, false, "A", "Q1").dirty).toBe(false);
  expect(editorState(record, true, " B ", "Q1").changes).toEqual({ name: "B" });
});
it("keeps the two list queries independent", () => {
  const state = venueLinks(true, "id", "?q=test", {
    clusterQuery: "?page=2",
  }).context;
  expect(venueLinks(true, "id", "", state)).toMatchObject({
    clusterList: "/admin/cinemas?page=2",
    back: "/admin/cinemas/id/rooms?q=test",
  });
  expect(venueLinks(true, "id", "", null).back).toBe("/admin/cinemas/id/rooms");
});
it.each([
  [null, false],
  [1, false],
  [2, true],
])("version %s eligibility %s", (version, eligible) => {
  const status = layoutStatus({
    currentLayoutVersion: version,
    schedulable: eligible,
  });
  expect(status.published).toBe(version !== null);
  expect(status.eligibility).toBe(
    eligible ? "Có thể xếp lịch" : "Chưa thể xếp lịch",
  );
});
