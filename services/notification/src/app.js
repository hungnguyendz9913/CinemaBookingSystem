import compression from "compression";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { errorHandler, notFoundHandler } from "./middlewares/error-handler.js";
import { requestIdMiddleware } from "./middlewares/request-id.js";
import { createHealthRouter } from "./routes/health.js";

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

  app.disable("x-powered-by");

  app.use(requestIdMiddleware);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) =>
        /** @type {any} */ (req).requestId ?? String(req.headers["x-request-id"] ?? ""),
    }),
  );
  app.use(helmet());
  app.use(compression());
  app.use(express.json({ limit: config.JSON_BODY_LIMIT }));

  app.use(createHealthRouter(db));

  if (typeof extraRoutes === "function") {
    extraRoutes(app);
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
