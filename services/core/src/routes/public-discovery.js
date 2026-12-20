import { Router } from "express";
import { publicMoviesQuerySchema } from "@cinema-booking-system/shared/schemas";
import { createPublicDiscoveryController } from "../controllers/public-discovery-controller.js";
import { validateQuery } from "../middlewares/validate.js";
import { createPublicDiscoveryRepository } from "../repositories/public-discovery-repository.js";
import { createPublicDiscoveryService } from "../services/public-discovery-service.js";

/**
 * Mount public discovery endpoints (`PUB-01`–`PUB-05`) under `/api/v1`.
 * @param {{
 *   db: import("knex").Knex,
 * }} deps
 */
export function createPublicDiscoveryRouter({ db }) {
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
    validateQuery(publicMoviesQuerySchema),
    controller.listMovies,
  );

  return router;
}
