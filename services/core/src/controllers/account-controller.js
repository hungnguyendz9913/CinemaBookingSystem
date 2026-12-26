import {
  REFRESH_COOKIE_NAME,
  buildClearRefreshCookieOptions,
} from "../services/session-service.js";

/**
 * HTTP controllers for Customer account endpoints (`ACC-01`..`ACC-05`).
 * Every response carries `Cache-Control: no-store`.
 * @param {{
 *   accountService: ReturnType<import("../services/account-service.js").createAccountService>,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 * }} deps
 */
export function createAccountController({ accountService, config }) {
  const clearCookieOptions = buildClearRefreshCookieOptions(config);

  return {
    /**
     * `ACC-01` `GET /api/v1/account/profile`
     * @param {import("express").Request & { auth?: any }} req
     * @param {import("express").Response} res
     */
    async getProfile(req, res) {
      const profile = await accountService.getProfile({
        userId: req.auth.userId,
      });
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(profile);
    },

    /**
     * `ACC-02` `PATCH /api/v1/account/profile`
     * @param {import("express").Request & { auth?: any }} req
     * @param {import("express").Response} res
     */
    async updateProfile(req, res) {
      const profile = await accountService.updateProfile({
        userId: req.auth.userId,
        sessionVersion: req.auth.sessionVersion,
        fullName: req.body.fullName,
        phone: req.body.phone,
      });
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(profile);
    },

    /**
     * `ACC-03` `GET /api/v1/account/bookings`
     * @param {import("express").Request & { auth?: any, validatedQuery?: any }} req
     * @param {import("express").Response} res
     */
    async listBookings(req, res) {
      const query = req.validatedQuery;
      const page = await accountService.listBookings({
        userId: req.auth.userId,
        page: query.page,
        pageSize: query.pageSize,
        status: query.status,
        dateFrom: query.dateFrom,
        dateTo: query.dateTo,
      });
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(page);
    },

    /**
     * `ACC-04` `POST /api/v1/account/email-changes`
     * @param {import("express").Request & { auth?: any, requestId?: string }} req
     * @param {import("express").Response} res
     */
    async requestEmailChange(req, res) {
      const progress = await accountService.requestEmailChange({
        userId: req.auth.userId,
        sessionVersion: req.auth.sessionVersion,
        newEmail: req.body.newEmail,
        currentPassword: req.body.currentPassword,
        requestId: req.requestId ?? "unknown",
      });
      res.setHeader("Cache-Control", "no-store");
      res.status(202).json(progress);
    },

    /**
     * `ACC-05` `POST /api/v1/account/email-changes/confirm`
     * @param {import("express").Request & { auth?: any, requestId?: string }} req
     * @param {import("express").Response} res
     */
    async confirmEmailChange(req, res) {
      const progress = await accountService.confirmEmailChange({
        userId: req.auth.userId,
        sessionVersion: req.auth.sessionVersion,
        proof: req.body.proof,
        requestId: req.requestId ?? "unknown",
      });
      if (progress?.status === "completed") {
        res.cookie(REFRESH_COOKIE_NAME, "", clearCookieOptions);
      }
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(progress);
    },
  };
}
