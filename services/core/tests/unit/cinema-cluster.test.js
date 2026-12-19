import { describe, expect, it } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import * as schemas from "@cinema-booking-system/shared/schemas";
import { buildCoreOpenApiDocument } from "../../src/openapi/spec.js";

describe("cinema cluster shared contract", () => {
  it("accepts CATALOG_IN_USE in the shared error envelope", () => {
    expect(ERROR_CODES["CATALOG_IN_USE"]).toBe("CATALOG_IN_USE");
    expect(schemas.errorEnvelopeSchema.safeParse({
      code: "CATALOG_IN_USE", message: "Cluster has live showtimes", requestId: "test",
    }).success).toBe(true);
  });

  it("documents Admin bearer security, pagination defaults and the archive conflict", () => {
    const { paths } = buildCoreOpenApiDocument();
    const collection = paths["/api/v1/admin/cinema-clusters"];
    const detail = paths["/api/v1/admin/cinema-clusters/{clusterId}"];
    for (const operation of [collection.get, collection.post, detail.get, detail.patch]) {
      expect(operation.security).toEqual([{ AdminBearerAuth: [] }]);
    }
    expect(collection.get.parameters).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "page", required: false, schema: expect.objectContaining({ default: 1 }) }),
      expect.objectContaining({ name: "pageSize", required: false, schema: expect.objectContaining({ default: 20, maximum: 100 }) }),
    ]));
    expect(detail.patch.responses[409].description).toContain("CATALOG_IN_USE");
  });
});

describe("cinema cluster validation", () => {
  it.each([
    ["cinemaClusterListQuerySchema", {}, { page: 1, pageSize: 20 }],
    ["cinemaClusterListQuerySchema", { q: "  Riverside ", page: "2", pageSize: "100" }, { q: "Riverside", page: 2, pageSize: 100 }],
    ["cinemaClusterListQuerySchema", { status: "archived", pageSize: "1" }, { status: "archived", pageSize: 1, page: 1 }],
    ["cinemaClusterCreateSchema", { name: " Riverside ", location: " District 7 " }, { name: "Riverside", location: "District 7" }],
    ["cinemaClusterCreateSchema", { name: "R".repeat(150), location: "D".repeat(255) }, { name: "R".repeat(150), location: "D".repeat(255) }],
    ["cinemaClusterPatchSchema", { location: " District 1 " }, { location: "District 1" }],
  ])("%s normalizes %j", (name, input, expected) => {
    expect(schemas[name]).toBeDefined();
    expect(schemas[name].safeParse(input)).toMatchObject({ success: true, data: expected });
  });

  it.each([
    ["cinemaClusterListQuerySchema", { pageSize: "101" }],
    ["cinemaClusterListQuerySchema", { page: "0" }],
    ["cinemaClusterListQuerySchema", { page: ["1", "2"] }],
    ["cinemaClusterListQuerySchema", { status: "inactive" }],
    ["cinemaClusterListQuerySchema", { sort: "name" }],
    ["cinemaClusterListQuerySchema", { q: " " }],
    ["cinemaClusterListQuerySchema", { q: "x".repeat(101) }],
    ["cinemaClusterParamsSchema", { clusterId: "not-a-uuid" }],
    ["cinemaClusterCreateSchema", { name: " ", location: "District 7" }],
    ["cinemaClusterCreateSchema", { name: "R".repeat(151), location: "District 7" }],
    ["cinemaClusterCreateSchema", { name: "Riverside", location: "D".repeat(256) }],
    ["cinemaClusterCreateSchema", { name: "Riverside", location: "District 7", status: "archived" }],
    ["cinemaClusterPatchSchema", {}],
    ["cinemaClusterPatchSchema", { location: null }],
    ["cinemaClusterPatchSchema", { status: "inactive" }],
    ["cinemaClusterPatchSchema", { unknown: true }],
  ])("%s rejects %j", (name, input) => {
    expect(schemas[name]).toBeDefined();
    expect(schemas[name].safeParse(input).success).toBe(false);
  });
});
