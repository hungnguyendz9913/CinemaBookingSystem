import { Router } from "express";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import {
  accountBookingsQuerySchema,
  accountProfilePatchSchema,
  emailChangeConfirmRequestSchema,
  emailChangeRequestSchema,
} from "@cinema-booking-system/shared/schemas";
import { createAccountController } from "../controllers/account-controller.js";
import { authorize } from "../middlewares/authorize.js";
import {
  requireJsonContentType,
  validateBody,
  validateQuery,
} from "../middlewares/validate.js";
import { createAccountService } from "../services/account-service.js";

/**
 * Mount Customer-only private account routes (`ACC-01`..`ACC-05`) under `/api/v1/account`.
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 *   rateLimiters: ReturnType<import("../middlewares/rate-limit.js").createCoreRateLimiters>,
 *   authenticate: import("express").RequestHandler,
 * }} deps
 */
export function createAccountRouter({
  db,
  config,
  rateLimiters,
  authenticate,
}) {
  const router = Router();
  const accountService = createAccountService({ db, config });
  const controller = createAccountController({ accountService, config });
  const requireCustomer = authorize(ROLES.CUSTOMER);

  router.get(
    "/api/v1/account/profile",
    authenticate,
    requireCustomer,
    controller.getProfile,
  );

  router.patch(
    "/api/v1/account/profile",
    authenticate,
    requireCustomer,
    requireJsonContentType,
    validateBody(accountProfilePatchSchema),
    controller.updateProfile,
  );

  router.get(
    "/api/v1/account/bookings",
    authenticate,
    requireCustomer,
    validateQuery(accountBookingsQuerySchema),
    controller.listBookings,
  );

  router.post(
    "/api/v1/account/email-changes",
    authenticate,
    requireCustomer,
    rateLimiters.emailChangeReauthIpLimiter,
    rateLimiters.emailChangeReauthAccountLimiter,
    requireJsonContentType,
    validateBody(emailChangeRequestSchema),
    controller.requestEmailChange,
  );

  router.post(
    "/api/v1/account/email-changes/confirm",
    authenticate,
    requireCustomer,
    rateLimiters.emailChangeConfirmIpLimiter,
    rateLimiters.emailChangeConfirmFailLimiter,
    requireJsonContentType,
    validateBody(emailChangeConfirmRequestSchema),
    controller.confirmEmailChange,
  );

  return router;
}
