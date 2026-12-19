import {
  CATALOG_STATUSES,
  ERROR_CODES,
} from "@cinema-booking-system/shared/contracts";
import { isValidCloudinaryPosterUrl } from "@cinema-booking-system/shared/schemas";
import { AppError } from "../errors/app-error.js";
import { escapeLikePattern, toGenreDto } from "./genre-service.js";

/**
 * Map a movie DB row (with joined genres) to the allowlisted `AdminMovie` DTO (`M-05`, `SEC-08`).
 * @param {{
 *   id: string,
 *   title: string,
 *   poster_url?: string | null,
 *   genres?: Array<{ id: string, name: string }>,
 *   description: string,
 *   duration_minutes: number,
 *   is_active: boolean,
 * }} row
 */
export function toAdminMovieDto(row) {
  return {
    id: row.id,
    title: row.title,
    posterUrl: row.poster_url ?? null,
    genres: (row.genres ?? []).map(toGenreDto),
    description: row.description,
    durationMinutes: row.duration_minutes,
    status: row.is_active ? CATALOG_STATUSES.ACTIVE : CATALOG_STATUSES.ARCHIVED,
  };
}

/**
 * @param {string} field
 * @param {string} message
 */
function validationError(field, message) {
  return new AppError({
    statusCode: 422,
    code: ERROR_CODES.VALIDATION_ERROR,
    message: "Request validation failed",
    details: [{ field, message }],
  });
}

/**
 * Domain service for Admin movie catalog (`ADM-13`–`ADM-16`, `BR-105`–`BR-107`, `M-01`–`M-07`).
 * @param {{
 *   movieRepository: ReturnType<import("../repositories/movie-repository.js").createMovieRepository>,
 *   genreRepository: Pick<ReturnType<import("../repositories/genre-repository.js").createGenreRepository>, "findExistingIds">,
 *   showtimeReferenceRepository: ReturnType<import("../repositories/showtime-reference-repository.js").createShowtimeReferenceRepository>,
 *   cloudName: string,
 * }} deps
 */
export function createMovieService({
  movieRepository,
  genreRepository,
  showtimeReferenceRepository,
  cloudName,
}) {
  /**
   * @param {string[]} genreIds
   * @param {import("knex").Knex.Transaction} trx
   */
  async function assertValidGenreIds(genreIds, trx) {
    if (new Set(genreIds).size !== genreIds.length) {
      throw validationError("genreIds", "Genre IDs must be unique");
    }
    if (genreIds.length === 0) {
      return;
    }
    const existingIds = await genreRepository.findExistingIds(genreIds, trx);
    if (existingIds.length !== genreIds.length) {
      throw validationError("genreIds", "One or more genre IDs do not exist");
    }
  }

  /**
   * @param {string | null | undefined} posterUrl
   */
  function assertValidPosterUrl(posterUrl) {
    if (posterUrl === undefined || posterUrl === null) {
      return;
    }
    if (!isValidCloudinaryPosterUrl(posterUrl, cloudName)) {
      throw validationError(
        "posterUrl",
        "Poster URL must be a versioned HTTPS Cloudinary URL for the configured cloud",
      );
    }
  }

  return {
    /**
     * @param {{ page?: number, pageSize?: number, q?: string, genreId?: string, status?: string }} [query]
     */
    async listMovies({ page = 1, pageSize = 20, q, genreId, status } = {}) {
      const qPattern =
        typeof q === "string" && q.length > 0
          ? `%${escapeLikePattern(q)}%`
          : undefined;
      const isActive =
        status === undefined
          ? undefined
          : status === CATALOG_STATUSES.ACTIVE;

      const { items, totalItems } = await movieRepository.list({
        page,
        pageSize,
        qPattern,
        genreId,
        isActive,
      });

      return {
        items: items.map(toAdminMovieDto),
        page,
        pageSize,
        totalItems,
      };
    },

    /**
     * @param {string} movieId
     */
    async getMovieById(movieId) {
      const movie = await movieRepository.findById(movieId);
      if (!movie) {
        throw new AppError({
          statusCode: 404,
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: "Không tìm thấy phim.",
        });
      }
      return toAdminMovieDto(movie);
    },

    /**
     * @param {{
     *   title: string,
     *   description: string,
     *   durationMinutes: number,
     *   genreIds: string[],
     *   posterUrl?: string | null,
     * }} input
     */
    async createMovie(input) {
      assertValidPosterUrl(input.posterUrl);

      const created = await movieRepository.withTransaction(async (trx) => {
        await assertValidGenreIds(input.genreIds, trx);
        const inserted = await movieRepository.insert(trx, {
          title: input.title,
          description: input.description,
          duration_minutes: input.durationMinutes,
          poster_url: input.posterUrl ?? null,
        });
        await movieRepository.replaceGenres(trx, inserted.id, input.genreIds);
        return movieRepository.findById(inserted.id, trx);
      });

      if (!created) {
        throw new Error("Created movie could not be reloaded");
      }
      return toAdminMovieDto(created);
    },

    /**
     * @param {string} movieId
     * @param {{
     *   title?: string,
     *   description?: string,
     *   durationMinutes?: number,
     *   genreIds?: string[],
     *   posterUrl?: string | null,
     *   status?: "active" | "archived",
     * }} patch
     */
    async patchMovie(movieId, patch) {
      assertValidPosterUrl(patch.posterUrl);

      const updated = await movieRepository.withTransaction(async (trx) => {
        // Lock the catalog row before checking live showtime references (`system-architecture.md §4.3`).
        const current = await movieRepository.lockById(trx, movieId);
        if (!current) {
          throw new AppError({
            statusCode: 404,
            code: ERROR_CODES.RESOURCE_NOT_FOUND,
            message: "Không tìm thấy phim.",
          });
        }

        if (patch.genreIds !== undefined) {
          await assertValidGenreIds(patch.genreIds, trx);
        }

        /** @type {Record<string, unknown>} */
        const dbPatch = {};
        if (patch.title !== undefined) dbPatch.title = patch.title;
        if (patch.description !== undefined) dbPatch.description = patch.description;
        if (patch.durationMinutes !== undefined) {
          dbPatch.duration_minutes = patch.durationMinutes;
        }
        if (patch.posterUrl !== undefined) dbPatch.poster_url = patch.posterUrl;

        if (patch.status !== undefined) {
          const targetActive = patch.status === CATALOG_STATUSES.ACTIVE;
          if (current.is_active && !targetActive) {
            const liveCount = await showtimeReferenceRepository.countLiveForMovie(
              trx,
              movieId,
            );
            if (liveCount > 0) {
              throw new AppError({
                statusCode: 409,
                code: ERROR_CODES.CATALOG_IN_USE,
                message:
                  "Không thể lưu trữ phim vì đang có suất chiếu mở bán hoặc đang chiếu.",
              });
            }
            dbPatch.is_active = false;
          } else if (!current.is_active && targetActive) {
            dbPatch.is_active = true;
          }
          // Repeated same-state archive/restore is idempotent (`M-06`).
        }

        if (Object.keys(dbPatch).length > 0) {
          await movieRepository.update(trx, movieId, dbPatch);
        }
        if (patch.genreIds !== undefined) {
          await movieRepository.replaceGenres(trx, movieId, patch.genreIds);
        }

        return movieRepository.findById(movieId, trx);
      });

      if (!updated) {
        throw new Error("Updated movie could not be reloaded");
      }
      return toAdminMovieDto(updated);
    },
  };
}
