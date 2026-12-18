import {
  REFRESH_COOKIE_NAME,
  buildClearRefreshCookieOptions,
  buildRefreshCookieOptions,
} from "../services/session-service.js";

/**
 * HTTP controllers for public authentication endpoints:
 * register, resend-verification, verify-email, login, refresh, logout.
 * @param {{
 *   registrationService: ReturnType<import("../services/registration-service.js").createRegistrationService>,
 *   sessionService: ReturnType<import("../services/session-service.js").createSessionService>,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 * }} deps
 */
export function createAuthController({
  registrationService,
  sessionService,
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
  };
}
