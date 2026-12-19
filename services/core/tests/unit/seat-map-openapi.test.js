import { seatMapLayoutSchema } from "@cinema-booking-system/shared/schemas";
import { describe, expect, it } from "vitest";
import { buildCoreOpenApiDocument } from "../../src/openapi/spec.js";

const path = "/api/v1/admin/rooms/{roomId}/seat-map";
const document = buildCoreOpenApiDocument();

describe("ADM-09/10 OpenAPI", () => {
  it.each([
    { url: path, method: "get", status: 200, expected: "ADM-09" },
    { url: path + "/versions", method: "post", status: 201, expected: "ADM-10" },
  ])("documents $expected bearer access and a valid layout example", ({ url, method, status, expected }) => {
    const operation = document.paths[url]?.[method];
    expect(operation).toBeDefined();
    expect(operation.summary).toContain(expected);
    expect(operation.security).toEqual([{ AdminBearerAuth: [] }]);
    expect(operation.parameters).toContainEqual(expect.objectContaining({
      name: "roomId", in: "path", required: true, schema: expect.objectContaining({ format: "uuid" }),
    }));
    const result = operation.responses[status];
    expect(seatMapLayoutSchema.safeParse(result.content["application/json"].example).success).toBe(true);
    for (const code of [401, 403, 404, 422, 429, 500]) expect(operation.responses[code]).toBeDefined();
  });

  it.each([400, 401, 403, 404, 413, 422, 429, 500])("uses the shared envelope for publication error %s", (status) => {
    const operation = document.paths[path + "/versions"]?.post;
    expect(operation?.responses[status]).toMatchObject({
      content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorEnvelope" } } },
    });
  });

  it("requires a valid key and a nullable version and documents publication conflicts", () => {
    const operation = document.paths[path + "/versions"]?.post;
    expect(operation?.parameters).toContainEqual(expect.objectContaining({
      name: "Idempotency-Key", in: "header", required: true,
      schema: expect.objectContaining({ pattern: "^[A-Za-z0-9_-]{16,128}$" }),
    }));
    const request = document.components.schemas.PublishSeatMap;
    expect(request).toMatchObject({
      required: ["expectedVersion", "seats"],
      properties: { expectedVersion: { type: ["integer", "null"] } },
    });
    expect(operation.responses[400]).toBeDefined();
    expect(operation.responses[409].description).toMatch(/LAYOUT_VERSION_CONFLICT.*IDEMPOTENCY_CONFLICT.*OPERATION_PENDING/);
  });
});
