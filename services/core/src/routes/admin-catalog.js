import { Router } from "express";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import {
  adminGenreListQuerySchema,
  adminMovieListQuerySchema,
  createMovieCreateRequestSchema,
  createMoviePatchRequestSchema,
  genreCreateRequestSchema,
  genrePatchRequestSchema,
} from "@cinema-booking-system/shared/schemas";
import { z } from "zod";
import { createAdminCatalogController } from "../controllers/admin-catalog-controller.js";
import { authorize, createAuthenticate } from "../middlewares/auth.js";
import {
  requireJsonContentType,
  validateBody,
  validateParams,
  validateQuery,
} from "../middlewares/validate.js";
import { createGenreRepository } from "../repositories/genre-repository.js";
import { createMovieRepository } from "../repositories/movie-repository.js";
import { createShowtimeReferenceRepository } from "../repositories/showtime-reference-repository.js";
import { createUserAuthRepository } from "../repositories/user-auth-repository.js";
import { createGenreService } from "../services/genre-service.js";
import { createMovieService } from "../services/movie-service.js";
import { createPosterUploadService } from "../services/poster-upload-service.js";

const movieIdParamSchema = z.strictObject({
  movieId: z.uuid(),
});

const genreIdParamSchema = z.strictObject({
  genreId: z.uuid(),
});

/**
 * Mount Admin genre & movie catalog endpoints (`ADM-11`–`ADM-16B`) under `/api/v1/admin`.
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 *   rateLimiters?: ReturnType<import("../middlewares/rate-limit.js").createCoreRateLimiters>,
 * }} deps
 */
export function createAdminCatalogRouter({ db, config, rateLimiters }) {
  const router = Router();
  const userAuthRepository = createUserAuthRepository(db);
  const authenticate = createAuthenticate({ config, userAuthRepository });
  const requireAdmin = [authenticate, authorize(ROLES.ADMIN)];

  const genreRepository = createGenreRepository(db);
  const movieRepository = createMovieRepository(db);
  const showtimeReferenceRepository = createShowtimeReferenceRepository(db);

  const genreService = createGenreService({ genreRepository });
  const movieService = createMovieService({
    movieRepository,
    genreRepository,
    showtimeReferenceRepository,
    cloudName: config.CLOUDINARY_CLOUD_NAME,
  });
  const posterUploadService = createPosterUploadService({
    cloudName: config.CLOUDINARY_CLOUD_NAME,
    apiKey: config.CLOUDINARY_API_KEY,
    apiSecret: config.CLOUDINARY_API_SECRET,
    uploadPreset: config.CLOUDINARY_POSTER_UPLOAD_PRESET,
    folder: config.CLOUDINARY_POSTER_FOLDER,
  });

  const controller = createAdminCatalogController({
    genreService,
    movieService,
    posterUploadService,
  });

  const movieCreateSchema = createMovieCreateRequestSchema(
    config.CLOUDINARY_CLOUD_NAME,
  );
  const moviePatchSchema = createMoviePatchRequestSchema(
    config.CLOUDINARY_CLOUD_NAME,
  );

  router.use("/api/v1/admin", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  router.get(
    "/api/v1/admin/genres",
    ...requireAdmin,
    validateQuery(adminGenreListQuerySchema),
    controller.listGenres,
  );

  router.post(
    "/api/v1/admin/genres",
    ...requireAdmin,
    requireJsonContentType,
    validateBody(genreCreateRequestSchema),
    controller.createGenre,
  );

  router.patch(
    "/api/v1/admin/genres/:genreId",
    ...requireAdmin,
    validateParams(genreIdParamSchema),
    requireJsonContentType,
    validateBody(genrePatchRequestSchema),
    controller.patchGenre,
  );

  router.get(
    "/api/v1/admin/movies",
    ...requireAdmin,
    validateQuery(adminMovieListQuerySchema),
    controller.listMovies,
  );

  router.post(
    "/api/v1/admin/movies",
    ...requireAdmin,
    requireJsonContentType,
    validateBody(movieCreateSchema),
    controller.createMovie,
  );

  router.post(
    "/api/v1/admin/movies/poster-upload-signature",
    ...requireAdmin,
    ...(rateLimiters?.posterUploadUserLimiter
      ? [rateLimiters.posterUploadUserLimiter]
      : []),
    controller.createPosterUploadSignature,
  );

  router.get(
    "/api/v1/admin/movies/:movieId",
    ...requireAdmin,
    validateParams(movieIdParamSchema),
    controller.getMovie,
  );

  router.patch(
    "/api/v1/admin/movies/:movieId",
    ...requireAdmin,
    validateParams(movieIdParamSchema),
    requireJsonContentType,
    validateBody(moviePatchSchema),
    controller.patchMovie,
  );

  return router;
}
