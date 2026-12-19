import { ROLES } from "@cinema-booking-system/shared/contracts";
import { publishSeatMapSchema, screeningRoomCreateSchema, screeningRoomPatchSchema } from "@cinema-booking-system/shared/schemas";
import { Router } from "express";
import { createSeatMapController } from "../controllers/seat-map-controller.js";
import { createScreeningRoomController } from "../controllers/screening-room-controller.js";
import { authorize, createAuthenticate } from "../middlewares/auth.js";
import { requireJsonContentType, validateBody } from "../middlewares/validate.js";
import { createUserAuthRepository } from "../repositories/user-auth-repository.js";
import { createSeatMapService } from "../services/seat-map-service.js";
import { createScreeningRoomService } from "../services/screening-room-service.js";

/** @type {import("express").RequestHandler} */
const preventCaching = (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  return next();
};

/** @param {{db: import("knex").Knex, config: ReturnType<import("../config/env.js").parseEnv>}} deps */
export function createAdminScreeningRoomRouter({ db, config }) {
  const router = Router();
  const authenticate = createAuthenticate({ config, userAuthRepository: createUserAuthRepository(db) });
  const guard = [preventCaching, authenticate, authorize(ROLES.ADMIN)];
  const controller = createScreeningRoomController(createScreeningRoomService(db));

  router.route("/cinema-clusters/:clusterId/rooms")
    .get(guard, controller.list)
    .post(guard, requireJsonContentType, validateBody(screeningRoomCreateSchema), controller.create);
  router.route("/rooms/:roomId")
    .get(guard, controller.detail)
    .patch(guard, requireJsonContentType, validateBody(screeningRoomPatchSchema), controller.update);
  const seatMap = createSeatMapController(createSeatMapService(db));
  router.get("/rooms/:roomId/seat-map", guard, seatMap.read);
  router.post("/rooms/:roomId/seat-map/versions", guard, requireJsonContentType,
    validateBody(publishSeatMapSchema), seatMap.publish);
  return router;
}
