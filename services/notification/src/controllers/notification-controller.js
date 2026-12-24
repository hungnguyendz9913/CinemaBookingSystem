/**
 * HTTP controller for S2S internal notification job intake.
 * @param {{ notificationService: ReturnType<import("../services/notification-service.js").createNotificationService> }} deps
 */
export function createNotificationController({ notificationService }) {
  return {
    /**
     * @param {import("express").Request & { requestId?: string, s2s?: { senderService: string } }} req
     * @param {import("express").Response} res
     */
    async createJob(req, res) {
      const result = await notificationService.intakeJob({
        senderService: req.s2s?.senderService ?? "core-service",
        requestId: req.requestId ?? "unknown",
        body: req.body,
      });
      res.status(result.statusCode).json(result.body);
    },

    /**
     * @param {import("express").Request & { requestId?: string, s2s?: { senderService: string } }} req
     * @param {import("express").Response} res
     */
    async getJobStatus(req, res) {
      const status = await notificationService.getJobStatus({
        senderService: req.s2s?.senderService ?? "core-service",
        deliveryId: String(req.params.deliveryId),
      });
      res.status(200).json(status);
    },
  };
}
