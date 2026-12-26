import { z } from "zod";
import { NOTIFICATION_TEMPLATE_TYPES } from "../contracts/index.js";
import { emailSchema, instantSchema, uuidSchema } from "./primitives.js";

export const notificationTemplateTypeSchema = z.enum(
  NOTIFICATION_TEMPLATE_TYPES,
);

export const notificationJobStatusSchema = z.enum([
  "queued",
  "processing",
  "retrying",
  "sent",
  "failed_terminal",
]);

export const emailVerificationJobDataSchema = z.strictObject({
  fullName: z.string().min(1).max(150),
  verificationUrl: z.url(),
  expiresInHours: z.number().int().positive().max(168),
});

export const bookingLookupOtpJobDataSchema = z.strictObject({
  challengeId: uuidSchema,
  otp: z.string().length(6).regex(/^[0-9]{6}$/),
});

export const operationalInvitationJobDataSchema = z.strictObject({
  fullName: z.string().min(1).max(150),
  activationUrl: z.url(),
  expiresInHours: z.literal(24),
});

export const ticketEmailItemSchema = z.strictObject({
  ticketId: uuidSchema,
  seatLabels: z.array(z.string().trim().min(1).max(30)).min(1).max(2),
  qrPayload: z.string().min(1).max(128),
});

export const ticketEmailJobDataSchema = z.strictObject({
  bookingId: uuidSchema,
  bookingCode: z.string().trim().min(1).max(32),
  movieTitle: z.string().trim().min(1).max(255),
  cinemaName: z.string().trim().min(1).max(150),
  roomName: z.string().trim().min(1).max(100),
  scheduledStart: instantSchema,
  tickets: z.array(ticketEmailItemSchema).min(1),
});

export const emailChangeConfirmationJobDataSchema = z.strictObject({
  confirmationUrl: z.url(),
  mailbox: z.enum(["current", "proposed"]),
});

export const credentialChangeNoticeJobDataSchema = z.strictObject({
  change: z.enum(["email_changed", "password_changed", "password_reset"]),
  changedAt: instantSchema,
});

export const passwordResetJobDataSchema = z.strictObject({
  fullName: z.string().min(1).max(150),
  resetUrl: z.url(),
  expiresInMinutes: z.number().int().positive().max(60),
});

const notificationEnvelopeBase = {
  deliveryId: uuidSchema,
  recipientEmail: emailSchema,
  userId: uuidSchema.nullable().optional(),
  sendBefore: instantSchema,
};

export const createNotificationJobRequestSchema = z.discriminatedUnion(
  "templateType",
  [
    z.strictObject({
      ...notificationEnvelopeBase,
      templateType: z.literal(NOTIFICATION_TEMPLATE_TYPES.EMAIL_VERIFICATION),
      data: emailVerificationJobDataSchema,
    }),
    z.strictObject({
      ...notificationEnvelopeBase,
      templateType: z.literal(
        NOTIFICATION_TEMPLATE_TYPES.OPERATIONAL_INVITATION,
      ),
      userId: uuidSchema,
      data: operationalInvitationJobDataSchema,
    }),
    z.strictObject({
      ...notificationEnvelopeBase,
      templateType: z.literal(NOTIFICATION_TEMPLATE_TYPES.TICKET_E_TICKETS),
      data: ticketEmailJobDataSchema,
    }),
    z.strictObject({
      ...notificationEnvelopeBase,
      templateType: z.literal(NOTIFICATION_TEMPLATE_TYPES.BOOKING_LOOKUP_OTP),
      data: bookingLookupOtpJobDataSchema,
    }),
    z.strictObject({
      ...notificationEnvelopeBase,
      templateType: z.literal(
        NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
      ),
      data: emailChangeConfirmationJobDataSchema,
    }),
    z.strictObject({
      ...notificationEnvelopeBase,
      templateType: z.literal(
        NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
      ),
      data: credentialChangeNoticeJobDataSchema,
    }),
    z.strictObject({
      ...notificationEnvelopeBase,
      templateType: z.literal(NOTIFICATION_TEMPLATE_TYPES.PASSWORD_RESET),
      data: passwordResetJobDataSchema,
    }),
  ],
);

export const createNotificationJobResponseSchema = z.object({
  deliveryId: uuidSchema,
  status: z.literal("queued"),
});

export const notificationJobStatusParamsSchema = z.strictObject({
  deliveryId: uuidSchema,
});

export const notificationJobStatusResponseSchema = z
  .strictObject({
    deliveryId: uuidSchema,
    status: notificationJobStatusSchema,
    sentAt: instantSchema.nullable(),
  })
  .refine((value) => (value.status === "sent") === (value.sentAt !== null), {
    message: "sentAt must be non-null if and only if status is sent",
    path: ["sentAt"],
  });
