import { Router } from "express";
import {
  loginRequestSchema,
  registerRequestSchema,
  resendVerificationRequestSchema,
  verifyEmailRequestSchema,
} from "@cinema-booking-system/shared/schemas";
import { createAuthController } from "../controllers/auth-controller.js";
import { createOriginCheck } from "../middlewares/origin-check.js";
import {
  requireJsonContentType,
  validateBody,
} from "../middlewares/validate.js";
import { createRegistrationService } from "../services/registration-service.js";
import { createSessionService } from "../services/session-service.js";

/**
 * Mount all 6 public Auth endpoints under /api/v1/auth.
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 *   rateLimiters: ReturnType<import("../middlewares/rate-limit.js").createCoreRateLimiters>,
 * }} deps
 */
export function createAuthRouter({ db, config, rateLimiters }) {
  const router = Router();
  const registrationService = createRegistrationService({ db, config });
  const sessionService = createSessionService({ db, config });
  const controller = createAuthController({
    registrationService,
    sessionService,
    config,
  });
  const originCheck = createOriginCheck(config.CORS_ALLOWED_ORIGINS);

  router.use("/api/v1/auth", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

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

  router.post(
    "/api/v1/auth/login",
    rateLimiters.loginIpLimiter,
    requireJsonContentType,
    validateBody(loginRequestSchema),
    rateLimiters.loginAccountLimiter,
    controller.login,
  );

  router.post(
    "/api/v1/auth/refresh",
    rateLimiters.refreshIpLimiter,
    originCheck,
    controller.refresh,
  );

  router.post(
    "/api/v1/auth/logout",
    rateLimiters.logoutIpLimiter,
    originCheck,
    controller.logout,
  );

  return router;
}
