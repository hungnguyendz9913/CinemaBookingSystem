import { z } from "zod";
import { CATALOG_STATUS_LIST } from "../contracts/index.js";
import {
  hasControlCharacters,
  normalizeGenreName,
} from "../formatters/index.js";
import { createListQuerySchema } from "./query-helpers.js";

const INT32_MAX = 2_147_483_647;
const MAX_POSTER_URL_LENGTH = 500;
const VERSION_SEGMENT_PATTERN = /^v\d+$/;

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

/** @type {readonly ["image/jpeg", "image/png", "image/webp"]} */
export const POSTER_UPLOAD_ALLOWED_MIME_TYPES = Object.freeze([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

/** @type {readonly ["jpg", "png", "webp"]} */
export const POSTER_UPLOAD_ALLOWED_FORMATS = Object.freeze([
  "jpg",
  "png",
  "webp",
]);

export const POSTER_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

export const POSTER_UPLOAD_TARGET_DIMENSIONS = Object.freeze({
  width: 800,
  height: 1200,
});

export const DEFAULT_CLOUDINARY_POSTER_PRESET = "cinema_posters";
export const DEFAULT_CLOUDINARY_POSTER_FOLDER = "cinema/posters";

/** @type {Readonly<Record<string, readonly string[]>>} */
const POSTER_MIME_TO_EXTENSIONS = Object.freeze({
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
});

const CLOUDINARY_CLOUD_NAME_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
const CLOUDINARY_PRESET_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
const CLOUDINARY_FOLDER_PATTERN = /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/;
const SHA1_HEX_PATTERN = /^[a-f0-9]{40}$/;

/**
 * Validate a local poster image file before requesting a Cloudinary upload signature (#83).
 * @param {{ name?: unknown, type?: unknown, size?: unknown } | null | undefined} file
 * @returns {{ valid: true } | { valid: false, code: "INVALID_TYPE" | "FILE_EMPTY" | "FILE_TOO_LARGE" }}
 */
export function validatePosterUploadFile(file) {
  if (!file || typeof file !== "object") {
    return { valid: false, code: "INVALID_TYPE" };
  }

  const mime = typeof file.type === "string" ? file.type.trim().toLowerCase() : "";
  const allowedExtensions = POSTER_MIME_TO_EXTENSIONS[mime];
  if (!allowedExtensions) {
    return { valid: false, code: "INVALID_TYPE" };
  }

  const name = typeof file.name === "string" ? file.name.trim().toLowerCase() : "";
  const hasMatchingExtension = allowedExtensions.some((ext) => name.endsWith(ext));
  if (!hasMatchingExtension) {
    return { valid: false, code: "INVALID_TYPE" };
  }

  const size = file.size;
  if (typeof size !== "number" || !Number.isFinite(size) || size <= 0) {
    return { valid: false, code: "FILE_EMPTY" };
  }

  if (size > POSTER_UPLOAD_MAX_BYTES) {
    return { valid: false, code: "FILE_TOO_LARGE" };
  }

  return { valid: true };
}

/**
 * Signed Cloudinary poster upload response schema (`ADM-16B`, #83).
 */
export const posterUploadSignatureResponseSchema = z
  .strictObject({
    uploadUrl: z.string().min(1).max(300),
    cloudName: z.string().regex(CLOUDINARY_CLOUD_NAME_PATTERN),
    apiKey: z.string().trim().min(1).max(128),
    timestamp: z.number().int().positive(),
    signature: z.string().regex(SHA1_HEX_PATTERN),
    uploadPreset: z.string().regex(CLOUDINARY_PRESET_PATTERN),
    folder: z.string().min(1).max(200).regex(CLOUDINARY_FOLDER_PATTERN),
    allowedFormats: z.array(z.enum(POSTER_UPLOAD_ALLOWED_FORMATS)).min(1),
  })
  .superRefine((data, ctx) => {
    let parsed;
    try {
      parsed = new URL(data.uploadUrl);
    } catch {
      ctx.addIssue({
        code: "custom",
        path: ["uploadUrl"],
        message: "uploadUrl must be a valid HTTPS Cloudinary upload URL",
      });
      return;
    }

    const expectedPath = `/v1_1/${data.cloudName}/image/upload`;
    if (
      parsed.protocol !== "https:" ||
      parsed.hostname !== "api.cloudinary.com" ||
      parsed.port !== "" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.search !== "" ||
      parsed.hash !== "" ||
      parsed.pathname !== expectedPath
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["uploadUrl"],
        message: "uploadUrl must target https://api.cloudinary.com/v1_1/<cloudName>/image/upload",
      });
    }
  });
