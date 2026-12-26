import {
  OAUTH_FLOW_COOKIE_NAME,
  buildClearOAuthFlowCookieOptions,
  buildOAuthFlowCookieOptions,
} from "../services/google-oauth-service.js";
import {
  REFRESH_COOKIE_NAME,
  buildRefreshCookieOptions,
} from "../services/session-service.js";

/**
 * HTTP controllers for Google OAuth sign-in and account linking (`OAU-00`–`OAU-03`).
 * @param {{
 *   googleOAuthService: ReturnType<import("../services/google-oauth-service.js").createGoogleOAuthService>,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 * }} deps
 */
export function createGoogleOAuthController({ googleOAuthService, config }) {
  const flowCookieOptions = buildOAuthFlowCookieOptions(config);
  const clearFlowCookieOptions = buildClearOAuthFlowCookieOptions(config);
  const refreshCookieOptions = buildRefreshCookieOptions(config);

  function clearFlowCookie(res) {
    res.cookie(OAUTH_FLOW_COOKIE_NAME, "", clearFlowCookieOptions);
  }

  return {
    /**
     * `OAU-00`: GET /api/v1/auth/google/config
     * @param {import("express").Request} _req
     * @param {import("express").Response} res
     */
    getConfig(_req, res) {
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(googleOAuthService.getConfig());
    },

    /**
     * `OAU-01`: POST /api/v1/auth/google/start
     * @param {import("express").Request} _req
     * @param {import("express").Response} res
     */
    async startSignIn(_req, res) {
      res.setHeader("Cache-Control", "no-store");
      const { authorizationUrl, browserBinding } =
        await googleOAuthService.startSignIn();
      res.cookie(OAUTH_FLOW_COOKIE_NAME, browserBinding, flowCookieOptions);
      res.status(200).json({ authorizationUrl });
    },

    /**
     * `OAU-02`: POST /api/v1/auth/google/link/start
     * Preserves the caller's active `refresh_token` cookie; sets `google_oauth_flow`.
     * @param {import("express").Request & { auth?: { userId: string, role: string, sessionVersion: number } }} req
     * @param {import("express").Response} res
     */
    async startLink(req, res) {
      res.setHeader("Cache-Control", "no-store");
      const { authorizationUrl, browserBinding } =
        await googleOAuthService.startLink({
          userId: req.auth.userId,
          role: req.auth.role,
          expectedSessionVersion: req.auth.sessionVersion,
          currentPassword: req.body.currentPassword,
          rawRefreshToken: req.cookies?.[REFRESH_COOKIE_NAME],
        });
      res.cookie(OAUTH_FLOW_COOKIE_NAME, browserBinding, flowCookieOptions);
      res.status(200).json({ authorizationUrl });
    },

    /**
     * `OAU-03`: POST /api/v1/auth/google/callback
     * Always clears `google_oauth_flow`. Sets `refresh_token` only on `sign_in` success;
     * preserves any existing `refresh_token` untouched on cancel/error or `link`.
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     */
    async completeCallback(req, res) {
      res.setHeader("Cache-Control", "no-store");
      try {
        const result = await googleOAuthService.completeCallback({
          state: req.body.state,
          code: req.body.code,
          error: req.body.error,
          iss: req.body.iss,
          rawBrowserBinding: req.cookies?.[OAUTH_FLOW_COOKIE_NAME],
          rawRefreshToken: req.cookies?.[REFRESH_COOKIE_NAME],
        });
        clearFlowCookie(res);
        if (result.purpose === "sign_in") {
          res.cookie(
            REFRESH_COOKIE_NAME,
            result.session.refreshToken,
            refreshCookieOptions,
          );
          res.status(200).json({
            purpose: "sign_in",
            session: {
              accessToken: result.session.accessToken,
              expiresInSeconds: result.session.expiresInSeconds,
              user: result.session.user,
            },
          });
          return;
        }
        res.status(200).json(result);
      } catch (err) {
        clearFlowCookie(res);
        throw err;
      }
    },
  };
}
