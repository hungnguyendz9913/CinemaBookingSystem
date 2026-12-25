import {
  REFRESH_COOKIE_NAME,
  buildClearRefreshCookieOptions,
  buildRefreshCookieOptions,
} from "../services/session-service.js";

/**
 * HTTP controllers for authentication & password management endpoints:
 * register, resend-verification, verify-email, login, refresh, logout, change-password.
 * @param {{
 *   registrationService: ReturnType<import("../services/registration-service.js").createRegistrationService>,
 *   sessionService: ReturnType<import("../services/session-service.js").createSessionService>,
 *   passwordManagementService?: ReturnType<import("../services/password-management-service.js").createPasswordManagementService>,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 * }} deps
 */
export function createAuthController({
  registrationService,
  sessionService,
  passwordManagementService,
  config,
}) {
  const refreshCookieOptions = buildRefreshCookieOptions(config);
  const clearCookieOptions = buildClearRefreshCookieOptions(config);

  /**
   * Write a no-store 200 session JSON response with the rotated/issued refresh cookie.
   * @param {import("express").Response} res
   * @param {{ accessToken: string, expiresInSeconds: number, user: Record<string, unknown>, refreshToken: string }} session
   */
  function sendSessionResponse(res, session) {
    res.cookie(REFRESH_COOKIE_NAME, session.refreshToken, refreshCookieOptions);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      accessToken: session.accessToken,
      expiresInSeconds: session.expiresInSeconds,
      user: session.user,
    });
  }

  /**
   * Expire the refresh_token cookie immediately (`Max-Age=0`).
   * @param {import("express").Response} res
   */
  function clearSessionCookie(res) {
    res.cookie(REFRESH_COOKIE_NAME, "", clearCookieOptions);
  }

  return {
    /**
     * @param {import("express").Request & { requestId?: string }} req
     * @param {import("express").Response} res
     */
    async register(req, res) {
      const result = await registrationService.register({
        fullName: req.body.fullName,
        email: req.body.email,
        requestId: req.requestId ?? "unknown",
      });
      res.setHeader("Cache-Control", "no-store");
      res.status(202).json(result);
    },

    /**
     * @param {import("express").Request & { requestId?: string }} req
     * @param {import("express").Response} res
     */
    async resendVerification(req, res) {
      const result = await registrationService.resendVerification({
        email: req.body.email,
        requestId: req.requestId ?? "unknown",
      });
      res.setHeader("Cache-Control", "no-store");
      res.status(202).json(result);
    },

    /**
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     */
    async verifyEmail(req, res) {
      const result = await registrationService.verifyEmail({
        token: req.body.token,
        password: req.body.password,
      });
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(result);
    },

    /**
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     */
    async login(req, res) {
      const session = await sessionService.login({
        email: req.body.email,
        password: req.body.password,
      });
      sendSessionResponse(res, session);
    },

    /**
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     */
    async refresh(req, res) {
      res.setHeader("Cache-Control", "no-store");
      try {
        const session = await sessionService.refresh({
          rawRefreshToken: req.cookies?.[REFRESH_COOKIE_NAME],
        });
        sendSessionResponse(res, session);
      } catch (err) {
        clearSessionCookie(res);
        throw err;
      }
    },

    /**
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     */
    async logout(req, res) {
      await sessionService.logout({
        rawRefreshToken: req.cookies?.[REFRESH_COOKIE_NAME],
      });
      clearSessionCookie(res);
      res.setHeader("Cache-Control", "no-store");
      res.status(204).end();
    },

    /**
     * Authenticated local password change (CRD-01, BR-109).
     * @param {import("express").Request & { requestId?: string, auth?: { userId: string, sessionVersion: number } }} req
     * @param {import("express").Response} res
     */
    async changePassword(req, res) {
      const result = await passwordManagementService.changePassword({
        userId: req.auth.userId,
        expectedSessionVersion: req.auth.sessionVersion,
        currentPassword: req.body.currentPassword,
        newPassword: req.body.newPassword,
        requestId: req.requestId ?? "unknown",
      });
      clearSessionCookie(res);
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(result);
    },

    /**
     * Public enumeration-resistant password recovery request (CRD-02, BR-110).
     * @param {import("express").Request & { requestId?: string }} req
     * @param {import("express").Response} res
     */
    async forgotPassword(req, res) {
      const result = await passwordManagementService.requestPasswordReset({
        email: req.body.email,
        clientIp: req.ip || "127.0.0.1",
        requestId: req.requestId ?? "unknown",
      });
      res.setHeader("Cache-Control", "no-store");
      res.status(202).json(result);
    },

    /**
     * One-time password reset proof redemption (CRD-03, BR-110).
     * Never signs the caller in; always clears any active refresh_token cookie.
     * @param {import("express").Request & { requestId?: string }} req
     * @param {import("express").Response} res
     */
    async resetPassword(req, res) {
      const result = await passwordManagementService.resetPassword({
        token: req.body.token,
        newPassword: req.body.newPassword,
        requestId: req.requestId ?? "unknown",
      });
      clearSessionCookie(res);
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(result);
    },
  };
}
