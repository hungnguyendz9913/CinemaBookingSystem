import { describe, expect, it } from "vitest";
import { buildCoreOpenApiDocument } from "../../src/openapi/spec.js";

describe("Operational booking refund contract", () => {
  const spec = buildCoreOpenApiDocument();
  const bookingStatus = ["pending", "confirmed", "expired", "cancelled"];
  const refundStatus = ["none", "required", "completed"];

  it.each(["OpsBookingSummary", "OpsBookingDetail"])("models %s booking and refund statuses independently", (name) => {
    expect(spec.components?.schemas?.[name]).toMatchObject({
      required: expect.arrayContaining(["status", "refundStatus"]),
      properties: { status: { enum: bookingStatus }, refundStatus: { enum: refundStatus } },
    });
  });

  it("uses the canonical cancellation result for the Admin acknowledgement", () => {
    expect(spec.paths["/api/v1/operations/bookings/{bookingId}/cancel"]?.post?.responses[200])
      .toMatchObject({ content: { "application/json": { schema: { $ref: "#/components/schemas/BookingCancellation" } } } });
    expect(spec.components?.schemas?.BookingCancellation).toMatchObject({
      required: expect.arrayContaining(["status", "refundStatus"]),
      properties: { status: { enum: ["cancelled"] }, refundStatus: { enum: ["required", "completed"] } },
    });
  });
});
