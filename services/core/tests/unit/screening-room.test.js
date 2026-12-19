import * as schemas from "@cinema-booking-system/shared/schemas";
import { describe, expect, it } from "vitest";
import * as service from "../../src/services/screening-room-service.js";

const id = "00000000-0000-4000-8000-000000000004";

describe("room request schemas", () => {
  it("applies list defaults and trims search", () => {
    expect(schemas.screeningRoomListQuerySchema.parse({ q: " Room " })).toEqual({
      page: 1, pageSize: 20, q: "Room",
    });
  });
  it("converts numeric query strings at the upper page size limit", () => {
    expect(schemas.screeningRoomListQuerySchema.parse({ page: "2", pageSize: "100" }))
      .toEqual({ page: 2, pageSize: 100 });
  });
  it.each([{ pageSize: "101" }, { sort: "name" }, { q: " " }, { status: "nope" }])("rejects query %j", (query) => {
    expect(schemas.screeningRoomListQuerySchema.safeParse(query).success).toBe(false);
  });
  it("strictly accepts UUID room IDs", () => {
    expect(schemas.screeningRoomParamsSchema.parse({ roomId: id })).toEqual({ roomId: id });
    expect(schemas.screeningRoomParamsSchema.safeParse({ roomId: "bad" }).success).toBe(false);
  });
  it.each(["", " ", "a".repeat(101), null])("rejects invalid create name %j", (name) => {
    expect(schemas.screeningRoomCreateSchema.safeParse({ name }).success).toBe(false);
  });
  it("trims a valid name and rejects extra create fields", () => {
    expect(schemas.screeningRoomCreateSchema.parse({ name: " Library " })).toEqual({ name: "Library" });
    expect(schemas.screeningRoomCreateSchema.safeParse({ name: "Library", status: "active" }).success).toBe(false);
  });
  it.each([{}, { status: null }, { name: null }, { cinemaClusterId: id, name: "Room" }])(
    "rejects invalid patch %j", (patch) => {
      expect(schemas.screeningRoomPatchSchema.safeParse(patch).success).toBe(false);
    },
  );
  it("accepts a status-only patch", () => {
    expect(schemas.screeningRoomPatchSchema.parse({ status: "archived" })).toEqual({ status: "archived" });
  });
});

describe("room domain rules", () => {
  it.each([
    [true, true, 2, true], [true, true, null, false],
    [true, false, 2, false], [false, true, 2, false],
    [false, false, 2, false], [false, false, null, false],
    [false, true, null, false], [true, false, null, false],
  ])("projects active=%s parent=%s current=%s schedulable=%s", (active, parentActive, version, ready) => {
    expect(service.toScreeningRoom({
      id, cinema_cluster_id: id, name: "Auditorium", is_active: active, parent_active: parentActive,
    }, version)).toEqual({
      id, cinemaClusterId: id, name: "Auditorium", status: active ? "active" : "archived",
      currentLayoutVersion: version, schedulable: ready,
    });
  });
  it("blocks archiving a room with live showtimes", () => {
    expect(() => service.assertRoomCanArchive(true)).toThrow(expect.objectContaining({
      statusCode: 409, code: "CATALOG_IN_USE",
    }));
  });
  it("permits archiving after a verified empty reference lookup", () => {
    expect(() => service.assertRoomCanArchive(false)).not.toThrow();
  });
});
