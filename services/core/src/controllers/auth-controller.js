/**
 * HTTP controllers for public authentication endpoints (register, resend-verification, verify-email).
 * @param {{ registrationService: ReturnType<import("../services/registration-service.js").createRegistrationService> }} deps
 */
export function createAuthController({ registrationService }) {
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
  };
}
