import { Router } from "express";
import { createNotificationJobRequestSchema } from "@cinema-booking-system/shared/schemas";
import { createNotificationController } from "../controllers/notification-controller.js";
import { createS2sAuthMiddleware } from "../middlewares/s2s-auth.js";
import {
  requireJsonContentType,
  validateBody,
} from "../middlewares/validate.js";
import { createNotificationService } from "../services/notification-service.js";

/**
 * Mount S2S internal notification intake routes under /api/v1/internal/notifications.
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 * }} deps
 */
export function createInternalNotificationsRouter({ db, config }) {
  const router = Router();
  const s2sAuth = createS2sAuthMiddleware(config);
  const notificationService = createNotificationService({ db, config });
  const controller = createNotificationController({ notificationService });

  router.post(
    "/api/v1/internal/notifications/jobs",
    s2sAuth,
    requireJsonContentType,
    validateBody(createNotificationJobRequestSchema),
    controller.createJob,
  );

  return router;
}
