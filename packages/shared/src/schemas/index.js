import { z } from "zod";
import {
  ERROR_CODES,
  NOTIFICATION_TEMPLATE_TYPES,
  ROLE_LIST,
} from "../contracts/index.js";
import {
  hasControlCharacters,
  validateLoginPasswordBytes,
  validateSetupPasswordBytes,
} from "../formatters/index.js";

export const roleSchema = z.enum(ROLE_LIST);

const catalogStatusSchema = z.enum(["active", "archived"]);
const cinemaClusterNameSchema = z.string().trim().min(1).max(150);
const cinemaClusterLocationSchema = z.string().trim().min(1).max(255);

/** @param {unknown} value */
function parsePageNumber(value) {
  return typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
}

export const cinemaClusterListQuerySchema = z.strictObject({
  page: z.preprocess(parsePageNumber, z.int().min(1)).optional().default(1),
  pageSize: z.preprocess(parsePageNumber, z.int().min(1).max(100)).optional().default(20),
  q: z.string().trim().min(1).max(100).optional(),
  status: catalogStatusSchema.optional(),
});
export const cinemaClusterParamsSchema = z.strictObject({ clusterId: z.uuid() });
export const cinemaClusterCreateSchema = z.strictObject({
  name: cinemaClusterNameSchema,
  location: cinemaClusterLocationSchema,
});
export const cinemaClusterPatchSchema = cinemaClusterCreateSchema
  .partial()
  .extend({ status: catalogStatusSchema.optional() })
  .refine((patch) => Object.keys(patch).length > 0, "At least one field is required")
  .meta({ minProperties: 1 });
export const cinemaClusterSchema = z.strictObject({
  id: z.uuid(),
  name: cinemaClusterNameSchema,
  location: cinemaClusterLocationSchema,
  status: catalogStatusSchema,
});
export const cinemaClusterPageSchema = z.strictObject({
  items: z.array(cinemaClusterSchema),
  page: z.int().min(1),
  pageSize: z.int().min(1).max(100),
  totalItems: z.int().nonnegative(),
});

// These two catalog lists share the same pagination, search and status contract.
export const screeningRoomListQuerySchema = cinemaClusterListQuerySchema;
export const screeningRoomParamsSchema = z.strictObject({ roomId: z.uuid() });
const screeningRoomNameSchema = z.string().trim().min(1).max(100);

export const screeningRoomCreateSchema = z.strictObject({ name: screeningRoomNameSchema });
export const screeningRoomPatchSchema = screeningRoomCreateSchema
  .partial()
  .extend({ status: catalogStatusSchema.optional() })
  .refine((patch) => Object.keys(patch).length > 0, "At least one field is required")
  .meta({ minProperties: 1 });
export const screeningRoomSchema = z.strictObject({
  id: z.uuid(),
  cinemaClusterId: z.uuid(),
  name: screeningRoomNameSchema,
  status: catalogStatusSchema,
  currentLayoutVersion: z.int().positive().nullable(),
  schedulable: z.boolean(),
});
export const screeningRoomPageSchema = cinemaClusterPageSchema.extend({
  items: z.array(screeningRoomSchema),
});

export const emailSchema = z.string().trim().toLowerCase().email().max(255);

export const fullNameSchema = z
  .string()
  .trim()
  .min(2, "Full name must be at least 2 characters")
  .max(150, "Full name must be at most 150 characters")
  .refine((value) => !hasControlCharacters(value), {
    message: "Full name must not contain control characters",
  });

/**
 * Create a password string schema validating untrimmed UTF-8 byte bounds.
 * @param {(password: unknown) => { valid: boolean, byteLength: number, reason?: string }} validator
 * @param {string} shortMessage
 */
function createPasswordByteSchema(validator, shortMessage) {
  return z.string().superRefine((value, ctx) => {
    const result = validator(value);
    if (!result.valid) {
      ctx.addIssue({
        code: "custom",
        message:
          result.reason === "too_long"
            ? "Password must be at most 72 UTF-8 bytes"
            : shortMessage,
      });
    }
  });
}

export const setupPasswordSchema = createPasswordByteSchema(
  validateSetupPasswordBytes,
  "Password must be at least 8 UTF-8 bytes",
);

export const loginPasswordSchema = createPasswordByteSchema(
  validateLoginPasswordBytes,
  "Password is required",
);

export const registerRequestSchema = z.strictObject({
  fullName: fullNameSchema,
  email: emailSchema,
});

export const resendVerificationRequestSchema = z.strictObject({
  email: emailSchema,
});

export const verifyEmailRequestSchema = z.strictObject({
  token: z.string().min(1).max(256),
  password: setupPasswordSchema,
});

export const loginRequestSchema = z.strictObject({
  email: emailSchema,
  password: loginPasswordSchema,
});

export const authUserDtoSchema = z.object({
  id: z.uuid(),
  email: emailSchema,
  fullName: z.string().min(1).max(150),
  role: roleSchema,
  cinemaClusterId: z.uuid().nullable(),
});

export const authMessageResponseSchema = z.object({
  message: z.string().min(1),
});

export const authSessionResponseSchema = z.object({
  accessToken: z.string().min(1),
  expiresInSeconds: z.number().int().positive(),
  user: authUserDtoSchema,
});

export const errorCodeSchema = z.enum(ERROR_CODES);

export const errorDetailItemSchema = z.object({
  field: z.string(),
  message: z.string(),
});

export const errorEnvelopeSchema = z.object({
  code: errorCodeSchema,
  message: z.string().min(1),
  requestId: z.string().min(1),
  details: z.array(errorDetailItemSchema).optional(),
});

export const healthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  service: z.string().min(1),
  db: z.enum(["up", "down"]),
  timestamp: z.iso.datetime({ offset: true }),
});

export const notificationTemplateTypeSchema = z.enum(
  NOTIFICATION_TEMPLATE_TYPES,
);

export const emailVerificationJobDataSchema = z.strictObject({
  fullName: z.string().min(1).max(150),
  verificationUrl: z.url(),
  expiresInHours: z.number().int().positive().max(168),
});

const notificationJobEnvelope = z.strictObject({
  deliveryId: z.uuid(),
  recipientEmail: emailSchema,
  userId: z.uuid().nullable().optional(),
  sendBefore: z.iso.datetime({ offset: true }),
});

export const createNotificationJobRequestSchema = z.discriminatedUnion("templateType", [
  notificationJobEnvelope.extend({
    templateType: z.literal(NOTIFICATION_TEMPLATE_TYPES.EMAIL_VERIFICATION),
    data: emailVerificationJobDataSchema,
  }),
  notificationJobEnvelope.extend({
    templateType: z.literal(NOTIFICATION_TEMPLATE_TYPES.OPERATIONAL_INVITATION),
    userId: z.uuid(),
    data: z.strictObject({
      fullName: z.string().min(1).max(150),
      activationUrl: z.url(),
      expiresInHours: z.literal(24),
    }),
  }),
]);

export const createNotificationJobResponseSchema = z.object({
  deliveryId: z.uuid(),
  status: z.literal("queued"),
});

export { publishSeatMapSchema, seatMapLayoutSchema, seatMapIdempotencyKeySchema } from "./seat-map.js";
export * from "./catalog.js";
export * from "./pricing.js";

export const adminUserStatusSchema = z.enum(["pending", "active", "locked"]);
export const adminUserListQuerySchema = cinemaClusterListQuerySchema.extend({
  role: roleSchema.optional(),
  cinemaClusterId: z.uuid().optional(),
  status: adminUserStatusSchema.optional(),
});
export const adminUserParamsSchema = z.strictObject({ userId: z.uuid() });
export const adminUserSchema = authUserDtoSchema.extend({
  status: adminUserStatusSchema,
  emailVerified: z.boolean(),
  invitation: z.strictObject({
    status: z.enum(["pending", "expired"]),
    expiresAt: z.iso.datetime(),
  }).nullable(),
});

export const adminUserInviteSchema = z.strictObject({
  fullName: fullNameSchema,
  email: emailSchema,
  role: z.enum(["staff", "manager"]),
  cinemaClusterId: z.uuid().transform((id) => id.toLowerCase()),
});
export const adminUserResendSchema = z.strictObject({});
export const adminUserPatchSchema = z.strictObject({
  fullName: fullNameSchema.optional(),
  role: roleSchema.optional(),
  cinemaClusterId: z.uuid().transform((id) => id.toLowerCase()).nullable().optional(),
  isLocked: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0, "At least one field is required").meta({ minProperties: 1 });
export const adminUserCommandHeadersSchema = z.object({
  "Idempotency-Key": z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
});
