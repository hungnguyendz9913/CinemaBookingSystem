import { z } from "zod";

const amountVnd = z.int().nonnegative();
const instant = z.iso.datetime({ offset: true });

export const createPaymentExecutionSchema = z.strictObject({
  operationId: z.uuid(), bookingId: z.uuid(), amountVnd,
  mode: z.literal("simulated"), expiresAt: instant,
});

export const paymentOperationParamsSchema = z.strictObject({ operationId: z.uuid() });

export const paymentExecutionSchema = createPaymentExecutionSchema.extend({
  paymentId: z.uuid(),
  status: z.enum(["pending", "succeeded", "failed"]),
  amountCollectedVnd: amountVnd.nullable(),
  evidenceSource: z.union([z.literal("simulated"), z.null()]),
  redirectUrl: z.null(),
});

export const simulatedPaymentResultEventSchema = z.strictObject({
  type: z.literal("payment_attempt_result"),
  eventId: z.uuid(), occurredAt: instant,
  paymentId: z.uuid(), operationId: z.uuid(), bookingId: z.uuid(),
  outcome: z.enum(["succeeded", "failed"]),
  amountCollectedVnd: amountVnd.nullable(),
  evidenceSource: z.literal("simulated"),
});
