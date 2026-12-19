import { ROLES } from "@cinema-booking-system/shared/contracts";
import { cinemaClusterCreateSchema, cinemaClusterPatchSchema } from "@cinema-booking-system/shared/schemas";
import { Router } from "express";
import { createCinemaClusterController } from "../controllers/cinema-cluster-controller.js";
import { authorize, createAuthenticate } from "../middlewares/auth.js";
import { requireJsonContentType, validateBody } from "../middlewares/validate.js";
import { createUserAuthRepository } from "../repositories/user-auth-repository.js";
import { createCinemaClusterService } from "../services/cinema-cluster-service.js";

/** @param {{db: import("knex").Knex, config: ReturnType<import("../config/env.js").parseEnv>}} deps */
export function createAdminCinemaClusterRouter({ db, config }) {
  const router = Router();
  const authenticate = createAuthenticate({ config, userAuthRepository: createUserAuthRepository(db) });
  const controller = createCinemaClusterController(createCinemaClusterService(db));

  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  router.use(authenticate, authorize(ROLES.ADMIN));
  router.get("/", controller.list);
  router.get("/:clusterId", controller.detail);
  router.post("/", requireJsonContentType, validateBody(cinemaClusterCreateSchema), controller.create);
  router.patch("/:clusterId", requireJsonContentType, validateBody(cinemaClusterPatchSchema), controller.update);
  return router;
}
