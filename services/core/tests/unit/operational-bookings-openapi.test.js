import { describe, expect, it } from "vitest";
import { buildCoreOpenApiDocument } from "../../src/openapi/spec.js";
import { adminCancellationInput } from "../../src/services/booking-cancellation.js";

describe("Operational booking OpenAPI", () => {
  const spec = buildCoreOpenApiDocument();
  const search = "/api/v1/operations/bookings/search";
  const detail = "/api/v1/operations/bookings/{bookingId}";

  it.each([200, 400, 401, 403, 422])("declares search response %i", (status) => {
    expect(spec.paths[search]?.post?.responses[status]).toBeDefined();
  });

  it.each([200, 401, 403, 404, 422])("declares detail response %i", (status) => {
    expect(spec.paths[detail]?.get?.responses[status]).toBeDefined();
  });
});

describe("Admin cancellation reason", () => {
  it.each([
    ["A", "A"], ["  Khách yêu cầu  ", "Khách yêu cầu"], ["x".repeat(255), "x".repeat(255)],
  ])("normalizes an accepted reason", (reason, expected) => {
    expect(adminCancellationInput.parse({ reason })).toEqual({ reason: expected });
  });

  it.each([
    {}, { reason: "" }, { reason: "   " }, { reason: "x".repeat(256) },
    { reason: 123 }, { reason: "Khách yêu cầu", confirm: true },
  ])("rejects invalid input %j", (body) => {
    expect(adminCancellationInput.safeParse(body).success).toBe(false);
  });
});
