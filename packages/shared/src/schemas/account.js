import { z } from "zod";
import { BOOKING_STATUS_LIST } from "../contracts/index.js";
import {
  hasControlCharacters,
  isValidCalendarDate,
} from "../formatters/index.js";
import {
  emailSchema,
  instantSchema,
  loginPasswordSchema,
} from "./primitives.js";
import { createIntQuerySchema } from "./query-helpers.js";

/**
 * Shared contact full-name validation for ACC-02 and BKG-05/06 (`doc/api-design.md` §4.2):
 * trimmed nonblank 1–150 characters with no control characters.
 */
export const contactFullNameSchema = z
  .string()
  .trim()
  .min(1, "Full name is required")
  .max(150, "Full name must be at most 150 characters")
  .refine((value) => !hasControlCharacters(value), {
    message: "Full name must not contain control characters",
  });

/**
 * Shared contact phone validation for ACC-02 and BKG-05/06 (`doc/api-design.md` §4.2):
 * nullable; max 30 raw input chars; strip spaces, parentheses, and hyphens;
 * require 7–15 digits with optional leading '+'. Blank strings are rejected; use null to clear.
 */
export const contactPhoneSchema = z
  .string()
  .max(30, "Phone must be at most 30 characters")
  .transform((value) => value.trim().replace(/[ ()-]/g, ""))
  .pipe(
    z
      .string()
      .regex(
        /^\+?[0-9]{7,15}$/,
        "Phone must contain 7 to 15 digits with an optional leading +",
      ),
  )
  .nullable();

export const bookingStatusSchema = z.enum(BOOKING_STATUS_LIST);

export const emailChangeProgressSchema = z.strictObject({
  status: z.enum(["pending", "completed"]),
  expiresAt: instantSchema,
  confirmed: z.strictObject({
    current: z.boolean(),
    proposed: z.boolean(),
  }),
});

export const googleAccountStatusSchema = z
  .strictObject({
    linked: z.boolean(),
    linkedAt: instantSchema.nullable(),
    canLink: z.boolean(),
  })
  .refine((value) => value.linked === (value.linkedAt !== null), {
    message: "linkedAt must be non-null if and only if linked is true",
    path: ["linkedAt"],
  })
  .refine((value) => !(value.linked && value.canLink), {
    message: "canLink must be false when Google account is already linked",
    path: ["canLink"],
  });

export const accountProfileSchema = z.strictObject({
  fullName: z.string().min(1).max(150),
  email: emailSchema,
  emailVerified: z.boolean(),
  phone: z.string().max(30).nullable(),
  canChangeEmail: z.boolean(),
  pendingEmailChange: emailChangeProgressSchema.nullable(),
  googleAccount: googleAccountStatusSchema,
});

export const accountProfilePatchSchema = z
  .strictObject({
    fullName: contactFullNameSchema.optional(),
    phone: contactPhoneSchema.optional(),
  })
  .refine(
    (patch) => patch.fullName !== undefined || patch.phone !== undefined,
    "At least one field is required",
  )
  .meta({ minProperties: 1 });

const calendarDateSchema = z
  .string()
  .refine(isValidCalendarDate, "Date must be a valid YYYY-MM-DD calendar date");

export const accountBookingsQuerySchema = z
  .strictObject({
    page: createIntQuerySchema(1),
    pageSize: createIntQuerySchema(20, 100),
    status: bookingStatusSchema.optional(),
    dateFrom: calendarDateSchema.optional(),
    dateTo: calendarDateSchema.optional(),
  })
  .refine(
    ({ dateFrom, dateTo }) => !dateFrom || !dateTo || dateFrom <= dateTo,
    {
      path: ["dateTo"],
      message: "End date must be on or after the start date",
    },
  );

export const bookingHistoryItemSchema = z.strictObject({
  id: z.uuid(),
  movieTitle: z.string().min(1),
  cinemaName: z.string().min(1),
  scheduledStart: z.iso.datetime({ offset: true }),
  seatLabels: z.array(z.string().min(1)),
  totalVnd: z.int().nonnegative().nullable(),
  status: bookingStatusSchema,
});

export const bookingHistoryPageSchema = z.strictObject({
  items: z.array(bookingHistoryItemSchema),
  page: z.int().min(1),
  pageSize: z.int().min(1).max(100),
  totalItems: z.int().nonnegative(),
});

export const emailChangeRequestSchema = z.strictObject({
  newEmail: emailSchema,
  currentPassword: loginPasswordSchema,
});

export const emailChangeConfirmRequestSchema = z.strictObject({
  proof: z
    .string()
    .trim()
    .min(1, "Confirmation proof is required")
    .max(256, "Confirmation proof is invalid"),
});
