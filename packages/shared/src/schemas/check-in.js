import { z } from "zod";
import {
  SEAT_TYPE_LIST,
  TICKET_STATUSES,
  TICKET_STATUS_LIST,
} from "../contracts/index.js";
import { instantSchema, uuidSchema } from "./primitives.js";
import { createListQuerySchema } from "./query-helpers.js";

export const ticketStatusSchema = z.enum(TICKET_STATUS_LIST);

export const checkInActorSchema = z.strictObject({
  id: uuidSchema,
  fullName: z.string().trim().min(1).max(150),
});

export const audienceListQuerySchema = createListQuerySchema({
  status: ticketStatusSchema.optional(),
});

export const checkInRequestSchema = z.strictObject({
  qrPayload: z.string().trim().min(1).max(128),
});

const seatLabelSchema = z.string().trim().min(1).max(20);

export const audienceTicketSchema = z.strictObject({
  ticketId: uuidSchema,
  bookingId: uuidSchema,
  seatLabels: z.array(seatLabelSchema).min(1).max(2),
  seatType: z.enum(SEAT_TYPE_LIST),
  status: ticketStatusSchema,
  maskedName: z.string().min(1).nullable(),
  maskedEmail: z.string().min(1).nullable(),
  issuedAt: instantSchema,
  checkedInAt: instantSchema.nullable(),
  checkedInBy: checkInActorSchema.nullable(),
});

export const audiencePageSchema = z.strictObject({
  items: z.array(audienceTicketSchema),
  page: z.int().min(1),
  pageSize: z.int().min(1).max(100),
  totalItems: z.int().nonnegative(),
});

export const checkInResponseSchema = z.strictObject({
  ticketId: uuidSchema,
  bookingId: uuidSchema,
  showtimeId: uuidSchema,
  seatLabels: z.array(seatLabelSchema).min(1).max(2),
  seatType: z.enum(SEAT_TYPE_LIST),
  status: z.literal(TICKET_STATUSES.CHECKED_IN),
  checkedInAt: instantSchema,
  checkedInBy: checkInActorSchema,
  replayed: z.boolean(),
});
