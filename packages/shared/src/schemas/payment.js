import { z } from "zod";

const amountVnd = z.int().nonnegative();
const instant = z.iso.datetime({ offset: true });

export const paymentAttemptRequestSchema = z.strictObject({
  mode: z.enum(["simulated", "vnpay_sandbox"]),
});
export const paymentAttemptSummarySchema = z.strictObject({
  id: z.uuid(),
  mode: paymentAttemptRequestSchema.shape.mode,
  status: z.enum(["pending", "succeeded", "failed"]),
  amountVnd,
  amountCollectedVnd: amountVnd.nullable(),
  confirmation: z.enum(["pending", "accepted", "unusable", "not_applicable"]),
  compensation: z.enum(["none", "required", "completed"]),
});
export const paymentAttemptSchema = paymentAttemptSummarySchema.extend({
  bookingId: z.uuid(),
  expiresAt: instant,
  redirectUrl: z.string().nullable(),
  canStartNewAttempt: z.boolean(),
});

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

const simulatedPaymentResultEvent = z.strictObject({
  type: z.literal("payment_attempt_result"),
  eventId: z.uuid(), occurredAt: instant,
  paymentId: z.uuid(), operationId: z.uuid(), bookingId: z.uuid(),
  evidenceSource: z.literal("simulated"),
});

export const simulatedPaymentResultEventSchema = z.discriminatedUnion("outcome", [
  simulatedPaymentResultEvent.extend({ outcome: z.literal("succeeded"), amountCollectedVnd: amountVnd }),
  simulatedPaymentResultEvent.extend({ outcome: z.literal("failed"), amountCollectedVnd: z.null() }),
]);

const compensationIdentity = z.strictObject({
  operationId: z.uuid(),
  paymentId: z.uuid(),
  bookingId: z.uuid(),
  kind: z.enum(["refund", "reversal"]),
});

export const createCompensationSchema = compensationIdentity.extend({
  reason: z.enum(["user_cancellation", "late_payment", "amount_mismatch", "duplicate_payment"]),
  amountVnd,
});

const pendingCompensation = { status: z.literal("required"), completedAt: z.null() };
const completedCompensation = { status: z.literal("completed"), completedAt: instant };

export const compensationSchema = z.discriminatedUnion("status", [
  createCompensationSchema.extend(pendingCompensation),
  createCompensationSchema.extend(completedCompensation),
]);

const compensationEvent = compensationIdentity.extend({
  type: z.literal("payment_compensation_result"),
  eventId: z.uuid(),
  occurredAt: instant,
});

export const compensationResultEventSchema = z.discriminatedUnion("status", [
  compensationEvent.extend(pendingCompensation),
  compensationEvent.extend(completedCompensation),
]);
export const simulatedPaymentEventSchema = z.union([
  simulatedPaymentResultEventSchema,
  compensationResultEventSchema,
]);
