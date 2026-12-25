import { expect, it } from "vitest";
import { matchesCancellationReceipt, mergeBookingDetail } from "../../src/features/booking-lookup/booking-cancellation-state.js";

const bookingId = "00000000-0000-4000-8000-000000000072";
const receipt = { bookingId, status: "cancelled", cancelledAt: "2026-12-29T10:04:00.123Z", refundStatus: "required" };

it("verifies a cancellation receipt against BKG-13 and the current booking", () => {
  expect(matchesCancellationReceipt(receipt, bookingId)).toBe(true);
  expect(matchesCancellationReceipt({ ...receipt, cancelledAt: "2026" }, bookingId)).toBe(false);
  expect(matchesCancellationReceipt({ ...receipt, refundStatus: "none" }, bookingId)).toBe(false);
  expect(matchesCancellationReceipt(receipt, "00000000-0000-4000-8000-000000000073")).toBe(false);
});

it("preserves terminal booking and refund state against earlier detail while retaining readable ticket data", () => {
  const stale = { status: "confirmed", totalVnd: 265000, tickets: [{ ticketId: "ticket-1", status: "valid", qrPayload: "sample" }] };
  const required = mergeBookingDetail(stale, { ...stale, status: "cancelled", refundStatus: "required" });
  const completed = mergeBookingDetail(required, { ...required, refundStatus: "completed" });

  expect(completed).toMatchObject({ status: "cancelled", refundStatus: "completed", totalVnd: 265000 });
  expect(completed.tickets[0]).toEqual({ ticketId: "ticket-1", status: "cancelled", qrPayload: undefined });
  expect(mergeBookingDetail(completed, stale)).toBe(completed);
  expect(mergeBookingDetail(completed, required).refundStatus).toBe("completed");
  expect(mergeBookingDetail(required, { ...required, refundStatus: "none" }).refundStatus).toBe("required");
});
