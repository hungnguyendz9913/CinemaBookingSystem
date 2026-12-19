import { Router } from "express";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import {
  comboCreateSchema,
  comboIdParamSchema,
  comboPatchSchema,
  listCombosQuerySchema,
  listPriceTablesQuerySchema,
  priceTableIdParamSchema,
  priceTablePatchSchema,
  priceTableWriteSchema,
} from "@cinema-booking-system/shared/schemas";
import { createConcessionComboController } from "../controllers/concession-combo-controller.js";
import { createPricingController } from "../controllers/pricing-controller.js";
import { authorize, createAuthenticate } from "../middlewares/auth.js";
import {
  requireJsonContentType,
  validateBody,
  validateParams,
  validateQuery,
} from "../middlewares/validate.js";
import { createConcessionComboRepository } from "../repositories/concession-combo-repository.js";
import { createPriceTableRepository } from "../repositories/price-table-repository.js";
import { createUserAuthRepository } from "../repositories/user-auth-repository.js";
import { createConcessionComboService } from "../services/concession-combo-service.js";
import { createPricingService } from "../services/pricing-service.js";

/**
 * Mount the 8 Admin Pricing & Concession Combo endpoints (`ADM-17`–`ADM-24`, `doc/api-design.md §5.3`).
 * All routes enforce `Cache-Control: no-store`, Bearer JWT + live `users` check, and `admin` role.
 *
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 *   pricingDeps?: {
 *     findShowtimeForPricing?: (showtimeId: string) => Promise<import("../repositories/price-table-repository.js").ShowtimePricingDbRow | null>,
 *   },
 * }} deps
 */
export function createAdminPricingRouter({ db, config, pricingDeps = {} }) {
  const router = Router();
  const userAuthRepository = createUserAuthRepository(db);
  const authenticate = createAuthenticate({ config, userAuthRepository });
  const requireAdmin = authorize(ROLES.ADMIN);

  const priceTableRepository = createPriceTableRepository(db, pricingDeps);
  const concessionComboRepository = createConcessionComboRepository(db);
  const pricingService = createPricingService({
    priceTableRepository,
    concessionComboRepository,
  });
  const concessionComboService = createConcessionComboService({
    concessionComboRepository,
  });

  const pricingController = createPricingController({ pricingService });
  const comboController = createConcessionComboController({
    concessionComboService,
  });

  const noStore = (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  };

  /* Price Tables (ADM-17 .. ADM-20) */
  router.get(
    "/api/v1/admin/price-tables",
    noStore,
    authenticate,
    requireAdmin,
    validateQuery(listPriceTablesQuerySchema),
    pricingController.list,
  );

  router.post(
    "/api/v1/admin/price-tables",
    noStore,
    authenticate,
    requireAdmin,
    requireJsonContentType,
    validateBody(priceTableWriteSchema),
    pricingController.create,
  );

  router.get(
    "/api/v1/admin/price-tables/:priceTableId",
    noStore,
    authenticate,
    requireAdmin,
    validateParams(priceTableIdParamSchema),
    pricingController.getById,
  );

  router.patch(
    "/api/v1/admin/price-tables/:priceTableId",
    noStore,
    authenticate,
    requireAdmin,
    validateParams(priceTableIdParamSchema),
    requireJsonContentType,
    validateBody(priceTablePatchSchema),
    pricingController.update,
  );

  /* Concession Combos (ADM-21 .. ADM-24) */
  router.get(
    "/api/v1/admin/concession-combos",
    noStore,
    authenticate,
    requireAdmin,
    validateQuery(listCombosQuerySchema),
    comboController.list,
  );

  router.post(
    "/api/v1/admin/concession-combos",
    noStore,
    authenticate,
    requireAdmin,
    requireJsonContentType,
    validateBody(comboCreateSchema),
    comboController.create,
  );

  router.get(
    "/api/v1/admin/concession-combos/:comboId",
    noStore,
    authenticate,
    requireAdmin,
    validateParams(comboIdParamSchema),
    comboController.getById,
  );

  router.patch(
    "/api/v1/admin/concession-combos/:comboId",
    noStore,
    authenticate,
    requireAdmin,
    validateParams(comboIdParamSchema),
    requireJsonContentType,
    validateBody(comboPatchSchema),
    comboController.update,
  );

  return router;
}
