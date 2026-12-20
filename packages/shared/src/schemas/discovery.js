import { z } from "zod";
import {
  DISCOVERY_SORT_OPTIONS,
  DISCOVERY_SORT_OPTION_LIST,
  SHOWTIME_FORMAT_LIST,
  TIME_SLOT_LIST,
} from "../contracts/index.js";
import { isValidCalendarDate } from "../domain/discovery.js";
import { genreSchema, movieDurationSchema } from "./catalog.js";
import {
  createIntQuerySchema,
  createListQuerySchema,
  createPageQuerySchema,
} from "./query-helpers.js";

export const showtimeFormatSchema = z.enum(SHOWTIME_FORMAT_LIST);
export const timeSlotSchema = z.enum(TIME_SLOT_LIST);
export const discoverySortSchema = z.enum(DISCOVERY_SORT_OPTION_LIST);

export const cinemaDateQuerySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must use YYYY-MM-DD format")
  .refine((value) => isValidCalendarDate(value), {
    message: "Date must be a valid calendar date",
  });

export const cinemaOptionSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(150),
});

const movieCardShape = {
  id: z.uuid(),
  title: z.string().min(1).max(255),
  posterUrl: z.string().nullable(),
  genres: z.array(genreSchema),
};

export const movieCardSchema = z.strictObject(movieCardShape);

export const showtimeCardSchema = z.strictObject({
  id: z.uuid(),
  movieId: z.uuid(),
  movieTitle: z.string().min(1).max(255),
  cinema: cinemaOptionSchema,
  roomName: z.string().min(1).max(100),
  scheduledStart: z.iso.datetime({ offset: true }),
  format: showtimeFormatSchema,
  bookable: z.boolean(),
});

export const discoveryMovieSchema = z.strictObject({
  ...movieCardShape,
  upcomingShowtimes: z.array(showtimeCardSchema).max(3),
});

export const movieDetailSchema = z.strictObject({
  ...movieCardShape,
  description: z.string().min(1),
  durationMinutes: movieDurationSchema,
});

export const suggestionSchema = z
  .strictObject({
    kind: z.enum(["movie", "showtime"]),
    id: z.uuid(),
    movieId: z.uuid(),
    label: z.string().min(1).max(300),
    showtime: showtimeCardSchema.nullable(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === "movie" && value.showtime !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["showtime"],
        message: "Movie suggestion must have null showtime",
      });
    }
    if (value.kind === "showtime" && value.showtime === null) {
      ctx.addIssue({
        code: "custom",
        path: ["showtime"],
        message: "Showtime suggestion requires showtime details",
      });
    }
  });

const showtimeFilterShape = {
  cinemaClusterId: z.uuid().optional(),
  date: cinemaDateQuerySchema.optional(),
  format: showtimeFormatSchema.optional(),
  timeSlot: timeSlotSchema.optional(),
};

export const publicMoviesQuerySchema = createListQuerySchema({
  ...showtimeFilterShape,
  sort: discoverySortSchema
    .optional()
    .default(DISCOVERY_SORT_OPTIONS.NEXT_SHOWTIME),
});

export const publicSuggestionsQuerySchema = z.strictObject({
  q: z.string().trim().min(2).max(100),
  limit: createIntQuerySchema(8, 10),
  ...showtimeFilterShape,
});

export const publicCinemaClustersQuerySchema = createListQuerySchema();

export const publicMovieIdParamSchema = z.strictObject({
  movieId: z.uuid(),
});

export const publicShowtimesQuerySchema = createPageQuerySchema({
  movieId: z.uuid().optional(),
  ...showtimeFilterShape,
});
