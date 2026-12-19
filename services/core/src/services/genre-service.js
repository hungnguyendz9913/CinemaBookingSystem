import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import {
  hasControlCharacters,
  normalizeGenreName,
  normalizeSearchText,
  tokenizeSearchQuery,
} from "@cinema-booking-system/shared/formatters";
import { AppError } from "../errors/app-error.js";

/**
 * Escape `%`, `_`, and `\` wildcards for parameterized PostgreSQL `ILIKE ... ESCAPE '\\'` queries.
 * @param {string} value
 * @returns {string}
 */
export function escapeLikePattern(value) {
  return value.replace(/[\\%_]/g, "\\$&");
}

/**
 * Map a `genres` DB row to the allowlisted `Genre` DTO (`SEC-08`).
 * @param {{ id: string, name: string }} row
 * @returns {{ id: string, name: string }}
 */
export function toGenreDto(row) {
  return {
    id: row.id,
    name: row.name,
  };
}

/**
 * Build normalized accent-insensitive FTS & substring search parameters from a raw query string.
 * @param {unknown} q
 */
export function buildCatalogSearchParams(q) {
  const rawTrimmed = typeof q === "string" ? q.trim() : "";
  if (rawTrimmed.length === 0) {
    return undefined;
  }

  const normalizedQuery = normalizeSearchText(rawTrimmed);
  const hasWildcardChars = /[%_\\]/.test(rawTrimmed);
  const tokens = tokenizeSearchQuery(normalizedQuery);
  const tsQueryText =
    !hasWildcardChars && tokens.length > 0
      ? tokens.map((token) => `${token}:*`).join(" & ")
      : undefined;

  return {
    rawTrimmed,
    rawPattern: `%${escapeLikePattern(rawTrimmed)}%`,
    rawPrefixPattern: `${escapeLikePattern(rawTrimmed)}%`,
    normalizedQuery,
    normalizedPattern: normalizedQuery
      ? `%${escapeLikePattern(normalizedQuery)}%`
      : `%${escapeLikePattern(rawTrimmed)}%`,
    normalizedPrefixPattern: normalizedQuery
      ? `${escapeLikePattern(normalizedQuery)}%`
      : `${escapeLikePattern(rawTrimmed)}%`,
    tsQueryText,
    hasWildcardChars,
  };
}

/**
 * Domain service for Admin genre listing and creation (`ADM-11`, `ADM-12`, `BR-105`, `M-03`).
 * @param {{
 *   genreRepository: ReturnType<import("../repositories/genre-repository.js").createGenreRepository>,
 * }} deps
 */
export function createGenreService({ genreRepository }) {
  return {
    /**
     * @param {{ page?: number, pageSize?: number, q?: string }} [query]
     */
    async listGenres({ page = 1, pageSize = 20, q } = {}) {
      const search = buildCatalogSearchParams(q);

      const { items, totalItems } = await genreRepository.list({
        page,
        pageSize,
        search,
      });

      return {
        items: items.map(toGenreDto),
        page,
        pageSize,
        totalItems,
      };
    },

    /**
     * @param {{ name: string }} input
     */
    async createGenre({ name }) {
      const normalizedName = validateAndNormalizeGenreName(name);
      try {
        const created = await genreRepository.create(normalizedName);
        return toGenreDto(created);
      } catch (err) {
        if (/** @type {any} */ (err)?.code === "23505") {
          throw createDuplicateGenreError();
        }
        throw err;
      }
    },

    /**
     * Rename an existing genre (`ADM-12B`, updated `BR-105`).
     * @param {string} genreId
     * @param {{ name: string }} input
     */
    async updateGenre(genreId, { name }) {
      const normalizedName = validateAndNormalizeGenreName(name);
      try {
        const updated = await genreRepository.updateName(
          genreId,
          normalizedName,
        );
        if (!updated) {
          throw new AppError({
            statusCode: 404,
            code: ERROR_CODES.RESOURCE_NOT_FOUND,
            message: "Không tìm thấy thể loại.",
          });
        }
        return toGenreDto(updated);
      } catch (err) {
        if (/** @type {any} */ (err)?.code === "23505") {
          throw createDuplicateGenreError();
        }
        throw err;
      }
    },
  };
}

function validateAndNormalizeGenreName(name) {
  const rawName = typeof name === "string" ? name : "";
  if (hasControlCharacters(rawName)) {
    throw new AppError({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
      message: "Request validation failed",
      details: [
        {
          field: "name",
          message: "Genre name must not contain control characters",
        },
      ],
    });
  }

  const normalizedName = normalizeGenreName(rawName);
  if (normalizedName.length === 0 || normalizedName.length > 100) {
    throw new AppError({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
      message: "Request validation failed",
      details: [
        {
          field: "name",
          message: "Genre name must be between 1 and 100 characters",
        },
      ],
    });
  }

  if (!/[\p{L}\p{N}]/u.test(normalizedName)) {
    throw new AppError({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
      message: "Request validation failed",
      details: [
        {
          field: "name",
          message: "Genre name must contain at least one letter or number",
        },
      ],
    });
  }

  return normalizedName;
}

function createDuplicateGenreError() {
  return new AppError({
    statusCode: 409,
    code: ERROR_CODES.CONFLICT,
    message: "Thể loại phim đã tồn tại.",
    details: [
      {
        field: "name",
        message: "Tên thể loại này đã tồn tại.",
      },
    ],
  });
}
