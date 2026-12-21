import { z } from "zod";
import {
  DAY_TYPE_LIST,
  INT32_BOUNDS,
  PRICE_RESOLUTION_STATUS_LIST,
  SCREENING_FORMAT_LIST,
  SEAT_TYPE_LIST,
  TIME_SLOT_LIST,
} from "../contracts/index.js";
import {
  hasControlCharacters,
  isValidCalendarDate,
} from "../formatters/index.js";
import { catalogStatusSchema } from "./catalog.js";

/* -------------------------------------------------------------------------- */
/* Pricing & Concession Combo Schemas (doc/api-design.md §§2, 5.3)            */
/* -------------------------------------------------------------------------- */

export const screeningFormatSchema = z.enum(SCREENING_FORMAT_LIST);
export const dayTypeSchema = z.enum(DAY_TYPE_LIST);
export const timeSlotSchema = z.enum(TIME_SLOT_LIST);
export const seatTypeSchema = z.enum(SEAT_TYPE_LIST);
export const priceResolutionStatusSchema = z.enum(PRICE_RESOLUTION_STATUS_LIST);

export const calendarDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must use YYYY-MM-DD format")
  .refine((value) => isValidCalendarDate(value), {
    message: "Date must be a valid calendar date",
  });

export const vndUnitPriceSchema = z
  .number()
  .int("Amount must be an integer")
  .min(0, "Amount must be at least 0 VND")
  .max(INT32_BOUNDS.MAX, `Amount must be at most ${INT32_BOUNDS.MAX} VND`);

export const prioritySchema = z
  .number()
  .int("Priority must be an integer")
  .min(INT32_BOUNDS.MIN, `Priority must be at least ${INT32_BOUNDS.MIN}`)
  .max(INT32_BOUNDS.MAX, `Priority must be at most ${INT32_BOUNDS.MAX}`);

/**
 * Create a single-line trimmed name schema rejecting control characters.
 * @param {string} label
 * @param {number} maxLength
 */
function createSingleLineNameSchema(label, maxLength) {
  return z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .max(maxLength, `${label} must be at most ${maxLength} characters`)
    .refine((value) => !hasControlCharacters(value), {
      message: `${label} must not contain control characters`,
    });
}

/**
 * Create a strict positive integer query parameter schema (rejecting floats/negatives/out-of-bounds).
 * @param {{ defaultValue: number, min: number, max: number }} options
 */
function createIntegerQuerySchema({ defaultValue, min, max }) {
  return z
    .string()
    .regex(/^\d+$/, `Must be an integer between ${min} and ${max}`)
    .transform((value) => Number.parseInt(value, 10))
    .refine((n) => Number.isSafeInteger(n) && n >= min && n <= max, {
      message: `Must be an integer between ${min} and ${max}`,
    })
    .optional()
    .default(defaultValue);
}

const searchQuerySchema = z
  .string()
  .trim()
  .min(1, "Search query must be between 1 and 100 characters")
  .max(100, "Search query must be between 1 and 100 characters")
  .refine((value) => !hasControlCharacters(value), {
    message: "Search query must not contain control characters",
  })
  .optional();

const booleanQuerySchema = z
  .enum(["true", "false"])
  .transform((value) => value === "true")
  .optional();

export const priceTableNameSchema = createSingleLineNameSchema(
  "Price table name",
  150,
);

export const priceCriteriaSchema = z
  .strictObject({
    cinemaClusterId: z.uuid().nullable(),
    format: screeningFormatSchema.nullable(),
    dayType: dayTypeSchema.nullable(),
    timeSlot: timeSlotSchema.nullable(),
    validFrom: calendarDateSchema.nullable(),
    validTo: calendarDateSchema.nullable(),
  })
  .superRefine((criteria, ctx) => {
    if (
      criteria.validFrom !== null &&
      criteria.validTo !== null &&
      criteria.validFrom > criteria.validTo
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["validTo"],
        message: "validTo must be on or after validFrom",
      });
    }
  });

export const priceTableWriteSchema = z.strictObject({
  name: priceTableNameSchema,
  criteria: priceCriteriaSchema,
  priority: prioritySchema,
  regularPriceVnd: vndUnitPriceSchema,
  vipPriceVnd: vndUnitPriceSchema,
  couplePriceVnd: vndUnitPriceSchema,
  active: z.boolean(),
});

export const priceTablePatchSchema = z
  .strictObject({
    name: priceTableNameSchema.optional(),
    criteria: priceCriteriaSchema.optional(),
    priority: prioritySchema.optional(),
    regularPriceVnd: vndUnitPriceSchema.optional(),
    vipPriceVnd: vndUnitPriceSchema.optional(),
    couplePriceVnd: vndUnitPriceSchema.optional(),
    active: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

export const priceTableDtoSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(150),
  criteria: priceCriteriaSchema,
  priority: prioritySchema,
  regularPriceVnd: vndUnitPriceSchema,
  vipPriceVnd: vndUnitPriceSchema,
  couplePriceVnd: vndUnitPriceSchema,
  active: z.boolean(),
  conflictingTableIds: z.array(z.uuid()),
});

export const priceResolutionDtoSchema = z.object({
  status: priceResolutionStatusSchema,
  tableIds: z.array(z.uuid()),
});

export const priceTablePageResponseSchema = z.object({
  items: z.array(priceTableDtoSchema),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(100),
  totalItems: z.number().int().min(0),
  resolution: priceResolutionDtoSchema.nullable(),
});

export const listPriceTablesQuerySchema = z.strictObject({
  page: createIntegerQuerySchema({
    defaultValue: 1,
    min: 1,
    max: INT32_BOUNDS.MAX,
  }),
  pageSize: createIntegerQuerySchema({ defaultValue: 20, min: 1, max: 100 }),
  q: searchQuerySchema,
  active: booleanQuerySchema,
  cinemaClusterId: z.uuid().optional(),
  format: screeningFormatSchema.optional(),
  dayType: dayTypeSchema.optional(),
  timeSlot: timeSlotSchema.optional(),
  previewShowtimeId: z.uuid().optional(),
});

export const priceTableIdParamSchema = z.strictObject({
  priceTableId: z.uuid(),
});

export const comboNameSchema = createSingleLineNameSchema("Combo name", 150);

export const comboDescriptionSchema = z
  .string()
  .trim()
  .min(1, "Combo description cannot be blank; pass null to clear")
  .refine((value) => !hasControlCharacters(value, { allowMultiline: true }), {
    message: "Combo description must not contain control characters",
  });

export const comboCreateSchema = z.strictObject({
  name: comboNameSchema,
  description: comboDescriptionSchema.nullable().optional(),
  unitPriceVnd: vndUnitPriceSchema,
});

export const comboPatchSchema = z
  .strictObject({
    name: comboNameSchema.optional(),
    description: comboDescriptionSchema.nullable().optional(),
    unitPriceVnd: vndUnitPriceSchema.optional(),
    status: catalogStatusSchema.optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

export const comboDtoSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(150),
  description: z.string().nullable(),
  unitPriceVnd: vndUnitPriceSchema,
  status: catalogStatusSchema,
});

export const comboPageResponseSchema = z.object({
  items: z.array(comboDtoSchema),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(100),
  totalItems: z.number().int().min(0),
});

export const listCombosQuerySchema = z.strictObject({
  page: createIntegerQuerySchema({
    defaultValue: 1,
    min: 1,
    max: INT32_BOUNDS.MAX,
  }),
  pageSize: createIntegerQuerySchema({ defaultValue: 20, min: 1, max: 100 }),
  q: searchQuerySchema,
  status: catalogStatusSchema.optional(),
});

export const comboIdParamSchema = z.strictObject({
  comboId: z.uuid(),
});
