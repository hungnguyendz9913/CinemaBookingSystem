import { Router } from "express";
import { S2S_CONTRACTS } from "@cinema-booking-system/shared/contracts";
import {
  createNotificationJobRequestSchema,
  notificationJobStatusParamsSchema,
} from "@cinema-booking-system/shared/schemas";
import { createNotificationController } from "../controllers/notification-controller.js";
import { createS2sAuthMiddleware } from "../middlewares/s2s-auth.js";
import {
  requireJsonContentType,
  validateBody,
  validateParams,
} from "../middlewares/validate.js";
import { createNotificationService } from "../services/notification-service.js";

/**
 * Mount S2S internal notification intake (S2S-06) and status lookup (S2S-07) routes
 * under /api/v1/internal/notifications.
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 * }} deps
 */
export function createInternalNotificationsRouter({ db, config }) {
  const router = Router();
  const s2sWriteAuth = createS2sAuthMiddleware(config, {
    requiredScope: S2S_CONTRACTS.NOTIFICATION_WRITE_SCOPE,
  });
  const s2sReadAuth = createS2sAuthMiddleware(config, {
    requiredScope: S2S_CONTRACTS.NOTIFICATION_READ_SCOPE,
  });
  const notificationService = createNotificationService({ db, config });
  const controller = createNotificationController({ notificationService });

  router.use("/api/v1/internal/notifications", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  router.post(
    "/api/v1/internal/notifications/jobs",
    s2sWriteAuth,
    requireJsonContentType,
    validateBody(createNotificationJobRequestSchema),
    controller.createJob,
  );

  router.get(
    "/api/v1/internal/notifications/jobs/:deliveryId",
    s2sReadAuth,
    validateParams(notificationJobStatusParamsSchema),
    controller.getJobStatus,
  );

  return router;
}
