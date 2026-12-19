import { z } from "zod";
import { CATALOG_STATUS_LIST } from "../contracts/index.js";
import {
  hasControlCharacters,
  normalizeGenreName,
} from "../formatters/index.js";

const INT32_MAX = 2_147_483_647;
const MAX_POSTER_URL_LENGTH = 500;
const VERSION_SEGMENT_PATTERN = /^v\d+$/;
const INT_STRING_PATTERN = /^-?\d+$/;

export const catalogStatusSchema = z.enum(CATALOG_STATUS_LIST);

/**
 * Validate whether a URL is a versioned HTTPS Cloudinary image delivery URL
 * for the configured team cloud name with no transformation segments (M-07).
 * @param {unknown} value
 * @param {unknown} cloudName
 * @returns {boolean}
 */
export function isValidCloudinaryPosterUrl(value, cloudName) {
  if (typeof value !== "string" || typeof cloudName !== "string") {
    return false;
  }

  const trimmedCloud = cloudName.trim();
  if (!trimmedCloud || trimmedCloud.includes("/")) {
    return false;
  }

  if (
    value.length === 0 ||
    value.length > MAX_POSTER_URL_LENGTH ||
    value !== value.trim() ||
    /\s/.test(value) ||
    hasControlCharacters(value) ||
    value.includes("?") ||
    value.includes("#") ||
    value.includes("/./") ||
    value.includes("/../")
  ) {
    return false;
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  if (
    parsed.protocol !== "https:" ||
    parsed.hostname !== "res.cloudinary.com" ||
    parsed.port !== "" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    return false;
  }

  const segments = parsed.pathname.split("/");
  if (segments.length < 6) {
    return false;
  }

  if (
    segments[0] !== "" ||
    segments[1] !== trimmedCloud ||
    segments[2] !== "image" ||
    segments[3] !== "upload" ||
    !VERSION_SEGMENT_PATTERN.test(segments[4])
  ) {
    return false;
  }

  const publicIdSegments = segments.slice(5);
  return publicIdSegments.every((segment) => {
    if (!segment || segment === "." || segment === "..") {
      return false;
    }
    try {
      const decoded = decodeURIComponent(segment);
      return Boolean(decoded) && decoded !== "." && decoded !== "..";
    } catch {
      return false;
    }
  });
}

/**
 * Build a Zod schema validating a non-null Cloudinary poster URL for `cloudName`.
 * @param {string} cloudName
 */
export function createPosterUrlSchema(cloudName) {
  return z.string().refine(
    (value) => isValidCloudinaryPosterUrl(value, cloudName),
    { message: "Invalid Cloudinary poster URL" },
  );
}

/**
 * Strictly parse integer query params from strings or numbers without accepting booleans/floats.
 * @param {number} defaultValue
 * @param {number} [maxValue]
 */
function createIntQuerySchema(defaultValue, maxValue) {
  let intSchema = z.number().int().min(1);
  if (typeof maxValue === "number") {
    intSchema = intSchema.max(maxValue);
  }

  return z.preprocess((raw) => {
    if (raw === undefined) {
      return defaultValue;
    }
    if (typeof raw === "number") {
      return raw;
    }
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (!INT_STRING_PATTERN.test(trimmed)) {
        return Number.NaN;
      }
      return Number(trimmed);
    }
    return raw;
  }, intSchema);
}

const searchQuerySchema = z.string().trim().min(1).max(100);

/**
 * Create a strict paginated list query schema sharing `page`, `pageSize`, and `q` rules.
 * @param {Record<string, import("zod").ZodTypeAny>} [extraShape]
 */
function createListQuerySchema(extraShape = {}) {
  return z.strictObject({
    page: createIntQuerySchema(1),
    pageSize: createIntQuerySchema(20, 100),
    q: searchQuerySchema.optional(),
    ...extraShape,
  });
}

/**
 * Create a typed `Page<T>` response envelope schema (`doc/api-design.md §2`).
 * @template {import("zod").ZodTypeAny} T
 * @param {T} itemSchema
 */
export function pageSchema(itemSchema) {
  return z.object({
    items: z.array(itemSchema),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1).max(100),
    totalItems: z.number().int().min(0),
  });
}

/**
 * Build a trimmed single-line text schema rejecting empty values and control characters.
 * @param {string} label
 * @param {number} maxLength
 */
function createSingleLineTextSchema(label, maxLength) {
  return z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .max(maxLength, `${label} must be at most ${maxLength} characters`)
    .refine((value) => !hasControlCharacters(value), {
      message: `${label} must not contain control characters`,
    });
}

export const genreNameSchema = z
  .string()
  .trim()
  .min(1, "Genre name is required")
  .max(100, "Genre name must be at most 100 characters")
  .refine((value) => !hasControlCharacters(value), {
    message: "Genre name must not contain control characters",
  })
  .transform((value) => normalizeGenreName(value))
  .pipe(
    z
      .string()
      .min(1, "Genre name is required")
      .max(100, "Genre name must be at most 100 characters")
      .refine((value) => /[\p{L}\p{N}]/u.test(value), {
        message: "Genre name must contain at least one letter or number",
      }),
  );

export const genreSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(100),
});

export const genreCreateRequestSchema = z.strictObject({
  name: genreNameSchema,
});

export const genrePatchRequestSchema = z.strictObject({
  name: genreNameSchema,
});

export const adminGenreListQuerySchema = createListQuerySchema();

export const movieTitleSchema = createSingleLineTextSchema("Movie title", 255);

export const movieDescriptionSchema = z
  .string()
  .trim()
  .min(1, "Movie description is required")
  .refine((value) => !value.includes("\u0000"), {
    message: "Movie description must not contain null bytes",
  });

export const movieDurationSchema = z
  .number()
  .int()
  .min(1, "Duration must be a positive integer")
  .max(INT32_MAX, "Duration exceeds 32-bit integer limit");

export const uniqueGenreIdsSchema = z
  .array(z.uuid())
  .refine((ids) => new Set(ids).size === ids.length, {
    message: "Genre IDs must be unique",
  });

export const adminMovieSchema = z.strictObject({
  id: z.uuid(),
  title: z.string().min(1).max(255),
  posterUrl: z.string().nullable(),
  genres: z.array(genreSchema),
  description: z.string().min(1),
  durationMinutes: movieDurationSchema,
  status: catalogStatusSchema,
});

/**
 * Create `MovieCreate` request schema bound to `cloudName` (`ADM-14`).
 * @param {string} cloudName
 */
export function createMovieCreateRequestSchema(cloudName) {
  const posterSchema = createPosterUrlSchema(cloudName);
  return z.strictObject({
    title: movieTitleSchema,
    description: movieDescriptionSchema,
    durationMinutes: movieDurationSchema,
    genreIds: uniqueGenreIdsSchema,
    posterUrl: posterSchema.nullable().optional(),
  });
}

/**
 * Create `MoviePatch` request schema bound to `cloudName` (`ADM-16`), rejecting empty payloads.
 * @param {string} cloudName
 */
export function createMoviePatchRequestSchema(cloudName) {
  const posterSchema = createPosterUrlSchema(cloudName);
  return z
    .strictObject({
      title: movieTitleSchema.optional(),
      description: movieDescriptionSchema.optional(),
      durationMinutes: movieDurationSchema.optional(),
      genreIds: uniqueGenreIdsSchema.optional(),
      posterUrl: posterSchema.nullable().optional(),
      status: catalogStatusSchema.optional(),
    })
    .refine(
      (payload) => Object.values(payload).some((value) => value !== undefined),
      { message: "At least one field must be provided" },
    );
}

export const adminMovieListQuerySchema = createListQuerySchema({
  genreId: z.uuid().optional(),
  status: catalogStatusSchema.optional(),
});
