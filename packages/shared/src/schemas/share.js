import { z } from "zod";
import { cinemaOptionSchema, movieDetailSchema, showtimeFormatSchema } from "./discovery.js";

/**
 * Strict UUID `:id` route param validator for `/share/movies/:id` and `/share/showtimes/:id` (`SEC-04`, `AD-09`).
 */
export const shareIdParamSchema = z.strictObject({
  id: z.uuid(),
});

/**
 * Strict public DTO allowlist for SSR movie sharing pages (`AD-09`, `SEC-08`).
 * Rejects any private, personal, booking, or internal catalog fields.
 */
export const publicMovieShareDtoSchema = movieDetailSchema;

/**
 * Strict public DTO allowlist for SSR showtime sharing pages (`AD-09`, `SEC-08`).
 * Rejects any private, personal, seat-hold, booking, or internal status fields.
 */
export const publicShowtimeShareDtoSchema = z.strictObject({
  id: z.uuid(),
  movieId: z.uuid(),
  movieTitle: z.string().min(1).max(255),
  posterUrl: z.string().nullable(),
  cinema: cinemaOptionSchema,
  roomName: z.string().min(1).max(100),
  scheduledStart: z.iso.datetime({ offset: true }),
  format: showtimeFormatSchema,
  bookable: z.boolean(),
});
