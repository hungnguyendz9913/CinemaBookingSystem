import { Router } from "express";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import {
  changePasswordRequestSchema,
  forgotPasswordRequestSchema,
  googleCallbackRequestSchema,
  googleLinkStartRequestSchema,
  googleSignInStartRequestSchema,
  loginRequestSchema,
  registerRequestSchema,
  resendVerificationRequestSchema,
  resetPasswordRequestSchema,
  verifyEmailRequestSchema,
} from "@cinema-booking-system/shared/schemas";
import { createAuthController } from "../controllers/auth-controller.js";
import { createGoogleOAuthController } from "../controllers/google-oauth-controller.js";
import { createAuthenticate } from "../middlewares/authenticate.js";
import { authorize } from "../middlewares/authorize.js";
import { createOriginCheck } from "../middlewares/origin-check.js";
import {
  requireJsonContentType,
  validateBody,
} from "../middlewares/validate.js";
import { createUserAuthRepository } from "../repositories/user-auth-repository.js";
import { createGoogleOAuthService } from "../services/google-oauth-service.js";
import { createPasswordManagementService } from "../services/password-management-service.js";
import { createRegistrationService } from "../services/registration-service.js";
import { createSessionService } from "../services/session-service.js";

/**
 * Mount Auth, Password Management, and Google OAuth endpoints under /api/v1/auth.
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 *   rateLimiters: ReturnType<import("../middlewares/rate-limit.js").createCoreRateLimiters>,
 *   authenticate?: ReturnType<typeof createAuthenticate>,
 *   googleOidcClient?: import("../services/google-oidc-client.js").GoogleOidcClient,
 * }} deps
 */
export function createAuthRouter({
  db,
  config,
  rateLimiters,
  authenticate,
  googleOidcClient,
}) {
  const router = Router();
  const registrationService = createRegistrationService({ db, config });
  const sessionService = createSessionService({ db, config });
  const passwordManagementService = createPasswordManagementService({
    db,
    config,
  });
  const googleOAuthService = createGoogleOAuthService({
    db,
    config,
    oidcClient: googleOidcClient,
    sessionService,
  });
  const authMiddleware =
    authenticate ??
    createAuthenticate({
      config,
      userAuthRepository: createUserAuthRepository(db),
    });
  const controller = createAuthController({
    registrationService,
    sessionService,
    passwordManagementService,
    config,
  });
  const googleController = createGoogleOAuthController({
    googleOAuthService,
    config,
  });
  const originCheck = createOriginCheck(config.CORS_ALLOWED_ORIGINS);
  const requireCustomer = authorize(ROLES.CUSTOMER);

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

  router.post(
    "/api/v1/auth/change-password",
    authMiddleware,
    rateLimiters.changePasswordIpLimiter,
    rateLimiters.changePasswordUserLimiter,
    requireJsonContentType,
    validateBody(changePasswordRequestSchema),
    controller.changePassword,
  );

  router.post(
    "/api/v1/auth/forgot-password",
    requireJsonContentType,
    validateBody(forgotPasswordRequestSchema),
    controller.forgotPassword,
  );

  router.post(
    "/api/v1/auth/reset-password",
    rateLimiters.passwordResetRedeemIpLimiter,
    requireJsonContentType,
    validateBody(resetPasswordRequestSchema),
    controller.resetPassword,
  );

  router.get("/api/v1/auth/google/config", googleController.getConfig);

  router.post(
    "/api/v1/auth/google/start",
    rateLimiters.oauthStartIpLimiter,
    originCheck,
    requireJsonContentType,
    validateBody(googleSignInStartRequestSchema),
    googleController.startSignIn,
  );

  router.post(
    "/api/v1/auth/google/link/start",
    authMiddleware,
    requireCustomer,
    originCheck,
    rateLimiters.oauthStartIpLimiter,
    rateLimiters.oauthLinkReauthIpLimiter,
    rateLimiters.oauthLinkReauthAccountLimiter,
    requireJsonContentType,
    validateBody(googleLinkStartRequestSchema),
    googleController.startLink,
  );

  router.post(
    "/api/v1/auth/google/callback",
    rateLimiters.oauthCallbackIpLimiter,
    originCheck,
    requireJsonContentType,
    validateBody(googleCallbackRequestSchema),
    googleController.completeCallback,
  );

  return router;
}
