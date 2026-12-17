import { Router } from "express";
import {
  registerRequestSchema,
  resendVerificationRequestSchema,
  verifyEmailRequestSchema,
} from "@cinema-booking-system/shared/schemas";
import { createAuthController } from "../controllers/auth-controller.js";
import {
  requireJsonContentType,
  validateBody,
} from "../middlewares/validate.js";
import { createRegistrationService } from "../services/registration-service.js";

/**
 * Mount public Auth endpoints under /api/v1/auth.
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 *   rateLimiters: ReturnType<import("../middlewares/rate-limit.js").createCoreRateLimiters>,
 * }} deps
 */
export function createAuthRouter({ db, config, rateLimiters }) {
  const router = Router();
  const registrationService = createRegistrationService({ db, config });
  const controller = createAuthController({ registrationService });

  router.post(
    "/api/v1/auth/register",
    rateLimiters.registerIpLimiter,
    requireJsonContentType,
    validateBody(registerRequestSchema),
    rateLimiters.sharedEmailCooldownLimiter,
    rateLimiters.sharedEmailHourlyLimiter,
    controller.register,
  );

  router.post(
    "/api/v1/auth/resend-verification",
    rateLimiters.resendIpLimiter,
    requireJsonContentType,
    validateBody(resendVerificationRequestSchema),
    rateLimiters.sharedEmailCooldownLimiter,
    rateLimiters.sharedEmailHourlyLimiter,
    controller.resendVerification,
  );

  router.post(
    "/api/v1/auth/verify-email",
    rateLimiters.verifyIpLimiter,
    requireJsonContentType,
    validateBody(verifyEmailRequestSchema),
    controller.verifyEmail,
  );

  return router;
}
