import { screeningRoomPageSchema, screeningRoomSchema } from "@cinema-booking-system/shared/schemas";
import { describe, expect, it } from "vitest";
import { buildCoreOpenApiDocument } from "../../src/openapi/spec.js";

const collection = "/api/v1/admin/cinema-clusters/{clusterId}/rooms";
const detail = "/api/v1/admin/rooms/{roomId}";

describe("ADM-05–08 OpenAPI", () => {
  const document = buildCoreOpenApiDocument();

  it.each([
    [collection, "get", "clusterId", 200, "ScreeningRoomPage", "ADM-05"],
    [collection, "post", "clusterId", 201, "ScreeningRoom", "ADM-06"],
    [detail, "get", "roomId", 200, "ScreeningRoom", "ADM-07"],
    [detail, "patch", "roomId", 200, "ScreeningRoom", "ADM-08"],
  ])("documents %s %s", (path, method, parameter, status, type, operationId) => {
    const operation = document.paths?.[path]?.[method];
    expect(operation).toBeDefined();
    expect(operation.summary).toContain(operationId);
    expect(operation.security).toEqual([{ AdminBearerAuth: [] }]);
    expect(operation.parameters).toContainEqual(expect.objectContaining({
      in: "path", name: parameter, required: true, schema: expect.objectContaining({ format: "uuid" }),
    }));
    expect(operation.responses[status].content["application/json"]).toEqual(expect.objectContaining({
      schema: { $ref: "#/components/schemas/" + type }, example: expect.any(Object),
    }));
    for (const code of [401, 403, 404, 422, 429, 500]) expect(operation.responses[code]).toBeDefined();
  });

  it.each([
    [collection, "get", 200, screeningRoomPageSchema],
    [collection, "post", 201, screeningRoomSchema],
    [detail, "get", 200, screeningRoomSchema],
    [detail, "patch", 200, screeningRoomSchema],
  ])("provides an example matching the response schema for %s %s", (path, method, status, schema) => {
    const response = document.paths[path][method].responses[status];
    expect("content" in response && schema.safeParse(response.content["application/json"].example).success)
      .toBe(true);
  });

  it("documents list filters, create defaults and both patch conflict codes", () => {
    const routes = document.paths;
    const query = routes[collection]?.get?.parameters?.flatMap((parameter) =>
      "in" in parameter && parameter.in === "query" ? [parameter.name] : [],
    );
    expect(query).toEqual(["page", "pageSize", "q", "status"]);
    expect(routes[collection].post.responses[201].content["application/json"].example)
      .toMatchObject({ currentLayoutVersion: null, schedulable: false, status: "active" });
    expect(routes[collection].post.responses[409].description).toMatch(/\bCONFLICT\b/);
    expect(routes[detail].patch.responses[409].description).toMatch(/\bCONFLICT\b.*\bCATALOG_IN_USE\b/);
    const patchBody = routes[detail].patch.requestBody;
    expect(patchBody && "content" in patchBody && patchBody.content["application/json"].schema)
      .toEqual({ $ref: "#/components/schemas/ScreeningRoomPatch" });
  });
});
