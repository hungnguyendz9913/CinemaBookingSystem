import { z } from "zod";
import {
  INT32_BOUNDS,
  REPORT_GROUP_BY,
  REPORT_GROUP_BY_LIST,
  REPORT_TIME_ZONE,
} from "../contracts/index.js";
import { hasControlCharacters } from "../formatters/index.js";
import { catalogStatusSchema, pageSchema } from "./catalog.js";
import { calendarDateSchema } from "./pricing.js";
import { createIntQuerySchema } from "./query-helpers.js";

const reportPaging = {
  page: createIntQuerySchema(1, INT32_BOUNDS.MAX),
  pageSize: createIntQuerySchema(20, 100),
};

const normalizedUuidSchema = z.uuid().transform((value) => value.toLowerCase());
const safeNonNegativeVndSchema = z.number().int().min(0);

export const reportGroupBySchema = z.enum(REPORT_GROUP_BY_LIST);

export const operationsReportQuerySchema = z
  .strictObject({
    dateFrom: calendarDateSchema,
    dateTo: calendarDateSchema,
    movieId: normalizedUuidSchema.optional(),
    cinemaId: normalizedUuidSchema.optional(),
    groupBy: reportGroupBySchema.optional().default(REPORT_GROUP_BY.MOVIE),
    ...reportPaging,
  })
  .superRefine((query, ctx) => {
    if (query.dateFrom > query.dateTo) {
      ctx.addIssue({
        code: "custom",
        path: ["dateTo"],
        message: "End date must be on or after the start date",
      });
    }
  });

export const operationsReportOptionsQuerySchema = z.strictObject({
  ...reportPaging,
  cinemaId: normalizedUuidSchema.optional(),
  q: z
    .string()
    .trim()
    .min(1, "Search query must be between 1 and 100 characters")
    .max(100, "Search query must be between 1 and 100 characters")
    .refine((value) => !hasControlCharacters(value), {
      message: "Search query must not contain control characters",
    })
    .optional(),
});

export const reportCinemaRefSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(150),
  status: catalogStatusSchema,
});

export const reportMovieRefSchema = z.strictObject({
  id: z.uuid(),
  title: z.string().min(1).max(255),
  status: catalogStatusSchema,
});

export const reportScopeSchema = z.strictObject({
  role: z.enum(["manager", "admin"]),
  isSystemWide: z.boolean(),
  cinema: reportCinemaRefSchema.nullable(),
});

export const reportFiltersSchema = z.strictObject({
  dateFrom: calendarDateSchema,
  dateTo: calendarDateSchema,
  timezone: z.literal(REPORT_TIME_ZONE),
  movieId: z.uuid().nullable(),
  cinemaId: z.uuid().nullable(),
  groupBy: reportGroupBySchema,
});

export const reportMetricsSchema = z.strictObject({
  showtimeCount: z.number().int().min(0),
  grossRevenueVnd: safeNonNegativeVndSchema,
  completedRefundsVnd: safeNonNegativeVndSchema,
  pendingRefundsVnd: safeNonNegativeVndSchema,
  netRevenueVnd: safeNonNegativeVndSchema,
  netTicketsSold: z.number().int().min(0),
  bookedPhysicalSeats: z.number().int().min(0),
  sellablePhysicalSeats: z.number().int().min(0),
  occupancyPercent: z.number().min(0).max(100).nullable(),
});

export const reportBreakdownRowSchema = reportMetricsSchema.extend({
  key: z.string().min(1),
  label: z.string().min(1),
  date: calendarDateSchema.nullable(),
  movie: reportMovieRefSchema.nullable(),
  cinema: reportCinemaRefSchema.nullable(),
});

export const reportBreakdownPageSchema = pageSchema(
  reportBreakdownRowSchema,
).strict();

export const operationsReportResponseSchema = z.strictObject({
  filters: reportFiltersSchema,
  scope: reportScopeSchema,
  totals: reportMetricsSchema,
  breakdown: reportBreakdownPageSchema,
});

export const operationsReportOptionsResponseSchema = z.strictObject({
  scope: reportScopeSchema,
  cinemas: pageSchema(reportCinemaRefSchema).strict(),
  movies: pageSchema(reportMovieRefSchema).strict(),
});
