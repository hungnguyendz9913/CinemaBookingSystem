import { ROLES } from "@cinema-booking-system/shared/contracts";
import {
  operationsReportOptionsQuerySchema,
  operationsReportQuerySchema,
} from "@cinema-booking-system/shared/schemas";
import { Router } from "express";
import { createReportingController } from "../controllers/reporting-controller.js";
import { authorize, scopeToCinema } from "../middlewares/auth.js";
import { validateQuery } from "../middlewares/validate.js";
import { createReportingRepository } from "../repositories/reporting-repository.js";
import { createReportingService } from "../services/reporting-service.js";

/**
 * Mount Manager & Admin scoped business reporting routes (`OPS-12`, `OPS-13`).
 * @param {{
 *   db: import("knex").Knex,
 *   authenticate: import("express").RequestHandler,
 * }} deps
 */
export function createOperationsReportsRouter({ db, authenticate }) {
  const router = Router();
  const repo = createReportingRepository(db);
  const service = createReportingService(repo);
  const controller = createReportingController(service);

  router.use(
    authenticate,
    authorize(ROLES.MANAGER, ROLES.ADMIN),
    scopeToCinema(),
  );

  router.get(
    "/",
    validateQuery(operationsReportQuerySchema),
    controller.getReport,
  );
  router.get(
    "/options",
    validateQuery(operationsReportOptionsQuerySchema),
    controller.getOptions,
  );

  return router;
}
