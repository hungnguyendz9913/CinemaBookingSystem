import { serializeErrorForLog } from "@cinema-booking-system/shared/error-log";
import compression from "compression";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import swaggerUi from "swagger-ui-express";
import { errorHandler, notFoundHandler } from "./middlewares/error-handler.js";
import { requestIdMiddleware } from "./middlewares/request-id.js";
import { buildNotificationOpenApiDocument } from "./openapi/spec.js";
import { createHealthRouter } from "./routes/health.js";
import { createInternalNotificationsRouter } from "./routes/internal-notifications.js";

/**
 * Assemble the Notification Express 5 application (no browser CORS per AD-01).
 * @param {{
 *   config: ReturnType<import("./config/env.js").parseEnv>,
 *   db: import("knex").Knex,
 *   logger: import("pino").Logger,
 *   extraRoutes?: (app: import("express").Express) => void,
 * }} deps
 */
export function createApp({ config, db, logger, extraRoutes }) {
  const app = express();
  const openApiDocument = buildNotificationOpenApiDocument();

  app.disable("x-powered-by");

  app.use(requestIdMiddleware);
  app.use(
    pinoHttp({
      serializers: { err: serializeErrorForLog },
      logger,
      genReqId: (req) =>
        /** @type {any} */ (req).requestId ?? String(req.headers["x-request-id"] ?? ""),
    }),
  );
  app.use((req, res, next) => {
    const middleware = req.path.startsWith("/docs")
      ? helmet({ contentSecurityPolicy: false })
      : helmet();
    middleware(req, res, next);
  });
  app.use(compression());
  app.use(express.json({ limit: config.JSON_BODY_LIMIT }));

  app.use(createHealthRouter(db));
  app.get("/openapi.json", (_req, res) => {
    res.status(200).json(openApiDocument);
  });
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(openApiDocument));
  app.use(createInternalNotificationsRouter({ db, config }));

  if (typeof extraRoutes === "function") {
    extraRoutes(app);
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
