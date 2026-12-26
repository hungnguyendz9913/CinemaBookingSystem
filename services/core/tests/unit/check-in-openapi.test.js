import { describe, expect, it } from "vitest";
import { buildCoreOpenApiDocument } from "../../src/openapi/spec.js";

describe("Check-in & audience list OpenAPI (OPS-10, OPS-11)", () => {
  const spec = buildCoreOpenApiDocument();
  const audiencePath = "/api/v1/operations/showtimes/{showtimeId}/audience";
  const checkInPath = "/api/v1/operations/showtimes/{showtimeId}/check-in";

  it.each([200, 401, 403, 404, 422, 500])(
    "declares OPS-10 GET audience response %i",
    (status) => {
      const op = spec.paths[audiencePath]?.get;
      expect(op?.operationId).toBe("listShowtimeAudience");
      expect(op?.responses[status]).toBeDefined();
    },
  );

  it.each([200, 400, 401, 403, 404, 409, 413, 422, 429, 500])(
    "declares OPS-11 POST check-in response %i",
    (status) => {
      const op = spec.paths[checkInPath]?.post;
      expect(op?.operationId).toBe("checkInTicket");
      expect(op?.responses[status]).toBeDefined();
    },
  );

  it("requires Idempotency-Key header and BearerAuth on OPS-11", () => {
    const op = spec.paths[checkInPath]?.post;
    expect(op?.security).toEqual([{ BearerAuth: [] }]);
    const paramNames = (op?.parameters ?? []).map((p) =>
      "name" in p ? p.name : undefined,
    );
    expect(paramNames).toContain("showtimeId");
    expect(paramNames).toContain("Idempotency-Key");
  });

  it("registers AudienceTicket and CheckInResult schemas without qrToken", () => {
    const schemas = spec.components?.schemas ?? {};
    const audienceTicket = /** @type {any} */ (schemas.AudienceTicket);
    const checkInResult = /** @type {any} */ (schemas.CheckInResult);
    expect(audienceTicket).toBeDefined();
    expect(checkInResult).toBeDefined();
    expect(audienceTicket.properties?.qrToken).toBeUndefined();
    expect(audienceTicket.properties?.qrPayload).toBeUndefined();
  });
});
