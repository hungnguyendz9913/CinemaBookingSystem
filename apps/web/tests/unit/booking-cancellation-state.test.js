import { expect, it } from "vitest";
import {
  cancelledSnapshot,
  matchesCancellationReceipt,
  mergeBookingDetail,
} from "../../src/features/booking-lookup/booking-cancellation-state.js";

const bookingId = "00000000-0000-4000-8000-000000000072";
const receipt = { bookingId, status: "cancelled", cancelledAt: "2026-12-29T10:04:00.123Z", refundStatus: "required" };
const confirmedBooking = {
  bookingId,
  status: "confirmed",
  totalVnd: 265000,
  cancellation: { eligible: true, reason: null },
  tickets: [{ ticketId: "ticket-1", status: "valid", qrPayload: "sample" }],
};
const pendingRefundDetail = { ...confirmedBooking, status: "cancelled", refundStatus: "required" };
const completedRefundDetail = { ...pendingRefundDetail, refundStatus: "completed" };

it.each(["required", "completed"])(
  "accepts a cancellation receipt with refund status %s for the current booking",
  (refundStatus) => {
    expect(matchesCancellationReceipt({ ...receipt, refundStatus }, bookingId)).toBe(true);
  },
);

it.each([
  ["a different booking ID", { bookingId: "00000000-0000-4000-8000-000000000073" }],
  ["an invalid cancellation timestamp", { cancelledAt: "2026" }],
  ["an unsupported refund status", { refundStatus: "none" }],
  ["a status other than cancelled", { status: "confirmed" }],
])("rejects a cancellation receipt with %s", (_reason, override) => {
  expect(matchesCancellationReceipt({ ...receipt, ...override }, bookingId)).toBe(false);
});

it("creates a cancelled snapshot with the locked total, readable ticket ID and unusable QR", () => {
  expect(cancelledSnapshot(confirmedBooking, "required")).toMatchObject({
    status: "cancelled",
    refundStatus: "required",
    totalVnd: 265000,
    cancellation: { eligible: false, reason: "BOOKING_NOT_CONFIRMED" },
    tickets: [{ ticketId: "ticket-1", status: "cancelled", qrPayload: undefined }],
  });
});

it("uses the first authorized cancelled detail to establish a pending refund", () => {
  expect(mergeBookingDetail(null, pendingRefundDetail)).toMatchObject({
    bookingId,
    status: "cancelled",
    refundStatus: "required",
    tickets: [{ status: "cancelled", qrPayload: undefined }],
  });
});

it("advances a pending refund to completed after a verified detail read", () => {
  const pending = cancelledSnapshot(confirmedBooking, "required");
  expect(mergeBookingDetail(pending, completedRefundDetail)).toMatchObject({
    status: "cancelled",
    refundStatus: "completed",
    totalVnd: 265000,
  });
});

it("keeps the cancelled snapshot when a stale confirmed detail includes a QR payload", () => {
  const cancelled = cancelledSnapshot(confirmedBooking, "required");
  const result = mergeBookingDetail(cancelled, confirmedBooking);
  expect(result).toBe(cancelled);
  expect(result.tickets[0].qrPayload).toBeUndefined();
});

it("retains completed when an older detail still reports a pending refund", () => {
  const completed = cancelledSnapshot(confirmedBooking, "completed");
  expect(mergeBookingDetail(completed, pendingRefundDetail).refundStatus).toBe("completed");
});

it("retains a known refund obligation when an older cancelled detail reports no refund", () => {
  const pending = cancelledSnapshot(confirmedBooking, "required");
  expect(mergeBookingDetail(pending, { ...pendingRefundDetail, refundStatus: "none" }).refundStatus).toBe("required");
});
