import compression from "compression";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import swaggerUi from "swagger-ui-express";
import { errorHandler, notFoundHandler } from "./middlewares/error-handler.js";
import { createAuthenticate } from "./middlewares/authenticate.js";
import { createCoreRateLimiters } from "./middlewares/rate-limit.js";
import { requestIdMiddleware } from "./middlewares/request-id.js";
import { buildCoreOpenApiDocument } from "./openapi/spec.js";
import { createUserAuthRepository } from "./repositories/user-auth-repository.js";
import { createAdminCatalogRouter } from "./routes/admin-catalog.js";
import { createAdminCinemaClusterRouter } from "./routes/admin-cinema-clusters.js";
import { createAdminPricingRouter } from "./routes/admin-pricing.js";
import { createAdminScreeningRoomRouter } from "./routes/admin-screening-rooms.js";
import { createAuthRouter } from "./routes/auth.js";
import { createHealthRouter } from "./routes/health.js";
import { createPublicDiscoveryRouter } from "./routes/public-discovery.js";
import { createPublicShareRouter } from "./routes/public-share.js";
import { createShowtimeRouter } from "./routes/showtimes.js";

/**
 * Assemble the Core Express 5 application with security perimeter, OpenAPI docs, and middleware pipeline.
 * @param {{
 *   config: ReturnType<import("./config/env.js").parseEnv>,
 *   db: import("knex").Knex,
 *   logger: import("pino").Logger,
 *   extraRoutes?: (app: import("express").Express) => void,
 *   resolveSeatPrices?: import("./routes/showtimes.js").ResolveSeatPrices,
 * }} deps
 */
export function createApp({ config, db, logger, extraRoutes, resolveSeatPrices }) {
  const app = express();
  const allowedOrigins = new Set(config.CORS_ALLOWED_ORIGINS);
  const rateLimiters = createCoreRateLimiters(config);
  const openApiDocument = buildCoreOpenApiDocument();
  const defaultHelmet = helmet();
  const docsHelmet = helmet({ contentSecurityPolicy: false });
  const shareHelmet = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        styleSrc: ["'unsafe-inline'"],
        imgSrc: ["'self'", "https:", "data:"],
        scriptSrc: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
  });

  app.disable("x-powered-by");
  app.set("trust proxy", config.TRUST_PROXY_HOPS);

  app.use(requestIdMiddleware);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) =>
        /** @type {any} */ (req).requestId ?? String(req.headers["x-request-id"] ?? ""),
    }),
  );
  app.use((req, res, next) => {
    const middleware = req.path.startsWith("/docs")
      ? docsHelmet
      : req.path === "/share" || req.path.startsWith("/share/")
        ? shareHelmet
        : defaultHelmet;
    middleware(req, res, next);
  });
  app.use(compression());
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, false);
          return;
        }
        callback(null, allowedOrigins.has(origin));
      },
      credentials: true,
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: config.JSON_BODY_LIMIT }));

  app.use(createHealthRouter(db));
  app.get("/openapi.json", (_req, res) => {
    res.status(200).json(openApiDocument);
  });
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(openApiDocument));
  app.use(rateLimiters.globalIpLimiter);
  app.use(createAuthRouter({ db, config, rateLimiters }));
  app.use(createPublicDiscoveryRouter({ db, rateLimiters }));
  app.use(createPublicShareRouter({ db, config }));
  app.use("/api/v1/admin", createAdminScreeningRoomRouter({ db, config }));
  app.use("/api/v1/admin/cinema-clusters", createAdminCinemaClusterRouter({ db, config }));
  app.use(createAdminPricingRouter({ db, config }));
  app.use(createAdminCatalogRouter({ db, config }));
  const authenticate = createAuthenticate({ config, userAuthRepository: createUserAuthRepository(db) });
  app.use(createShowtimeRouter({ db, config, rateLimiters, authenticate, resolveSeatPrices }));

  if (typeof extraRoutes === "function") {
    extraRoutes(app);
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
