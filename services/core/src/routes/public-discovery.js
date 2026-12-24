import { Router } from "express";
import {
  publicCinemaClustersQuerySchema,
  publicMovieIdParamSchema,
  publicMoviesQuerySchema,
  publicShowtimesQuerySchema,
  publicSuggestionsQuerySchema,
} from "@cinema-booking-system/shared/schemas";
import { createPublicDiscoveryController } from "../controllers/public-discovery-controller.js";
import { validateParams, validateQuery } from "../middlewares/validate.js";
import { createPublicDiscoveryRepository } from "../repositories/public-discovery-repository.js";
import { createPublicDiscoveryService } from "../services/public-discovery-service.js";

/**
 * Mark public discovery responses uncacheable (`M-08`), including validation/not-found errors.
 * @param {import("express").Request} _req
 * @param {import("express").Response} res
 * @param {import("express").NextFunction} next
 */
function setNoStore(_req, res, next) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

/**
 * Mount public discovery endpoints (`PUB-01`–`PUB-05`) under `/api/v1`.
 * @param {{
 *   db: import("knex").Knex,
 *   rateLimiters: ReturnType<import("../middlewares/rate-limit.js").createCoreRateLimiters>,
 * }} deps
 */
export function createPublicDiscoveryRouter({ db, rateLimiters }) {
  const router = Router();
  const publicDiscoveryRepository = createPublicDiscoveryRepository(db);
  const publicDiscoveryService = createPublicDiscoveryService({
    publicDiscoveryRepository,
  });
  const controller = createPublicDiscoveryController({
    publicDiscoveryService,
  });

  router.get(
    "/api/v1/movies",
    setNoStore,
    validateQuery(publicMoviesQuerySchema),
    controller.listMovies,
  );

  router.get(
    "/api/v1/movies/suggestions",
    setNoStore,
    rateLimiters.suggestionsIpLimiter,
    validateQuery(publicSuggestionsQuerySchema),
    controller.listSuggestions,
  );

  router.get(
    "/api/v1/movies/:movieId",
    setNoStore,
    validateParams(publicMovieIdParamSchema),
    controller.getMovieDetail,
  );

  router.get(
    "/api/v1/cinema-clusters",
    setNoStore,
    validateQuery(publicCinemaClustersQuerySchema),
    controller.listCinemaClusters,
  );

  router.get(
    "/api/v1/showtimes",
    setNoStore,
    validateQuery(publicShowtimesQuerySchema),
    controller.listShowtimes,
  );

  return router;
}
