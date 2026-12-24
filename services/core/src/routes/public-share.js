import { Router } from "express";
import { createPublicShareController } from "../controllers/public-share-controller.js";
import { createPublicDiscoveryRepository } from "../repositories/public-discovery-repository.js";
import { createPublicShareService } from "../services/public-share-service.js";

/**
 * Mount stateless public SSR sharing routes under `/share` (`ARC-01`, `AD-09`).
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 * }} deps
 */
export function createPublicShareRouter({ db, config }) {
  const router = Router();
  const publicDiscoveryRepository = createPublicDiscoveryRepository(db);
  const publicShareService = createPublicShareService({
    publicDiscoveryRepository,
    appOrigin: config.APP_ORIGIN,
  });
  const controller = createPublicShareController({ publicShareService });

  router.get("/share/movies/:id", controller.renderMovieShare);
  router.get("/share/showtimes/:id", controller.renderShowtimeShare);
  router.get("/share", controller.renderNotFound);
  router.get("/share/*splat", controller.renderNotFound);

  return router;
}
