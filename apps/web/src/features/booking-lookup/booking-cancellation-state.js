import { z } from "zod";

const cancellationReceipt = z.object({
  bookingId: z.uuid(),
  status: z.literal("cancelled"),
  cancelledAt: z.iso.datetime(),
  refundStatus: z.enum(["required", "completed"]),
});

export function matchesCancellationReceipt(receipt, bookingId) {
  const verified = cancellationReceipt.safeParse(receipt);
  return verified.success && verified.data.bookingId === bookingId;
}

export function cancelledSnapshot(booking, refundStatus) {
  return {
    ...booking,
    status: "cancelled",
    refundStatus,
    cancellation: { eligible: false, reason: "BOOKING_NOT_CONFIRMED" },
    tickets: booking.tickets.map((ticket) => ({ ...ticket, status: "cancelled", qrPayload: undefined })),
  };
}

export function mergeBookingDetail(previous, incoming) {
  if (incoming.status !== "cancelled") return previous?.status === "cancelled" ? previous : incoming;
  const knownRefund = previous?.status === "cancelled" ? previous.refundStatus : "none";
  const refundStatus = knownRefund === "completed" || incoming.refundStatus === "none" ? knownRefund : incoming.refundStatus;
  return cancelledSnapshot(incoming, refundStatus);
}
