import { serializeErrorForLog } from "@cinema-booking-system/shared/error-log";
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
import { createAccountRouter } from "./routes/account.js";
import { createAdminCatalogRouter } from "./routes/admin-catalog.js";
import { createAdminCinemaClusterRouter } from "./routes/admin-cinema-clusters.js";
import { createAdminPricingRouter } from "./routes/admin-pricing.js";
import { createAdminScreeningRoomRouter } from "./routes/admin-screening-rooms.js";
import { createAdminUsersRouter } from "./routes/admin-users.js";
import { createAuthRouter } from "./routes/auth.js";
import { createBookingLookupRouter } from "./routes/booking-lookup.js";
import { createCheckInRouter } from "./routes/check-in.js";
import { createOperationalBookingsRouter } from "./routes/operational-bookings.js";
import { createHealthRouter } from "./routes/health.js";
import { createOperationsReportsRouter } from "./routes/operations-reports.js";
import { createPaymentEventRouter } from "./routes/payment-events.js";
import { createPublicDiscoveryRouter } from "./routes/public-discovery.js";
import { createPublicShareRouter } from "./routes/public-share.js";
import { createShowtimeRouter } from "./routes/showtimes.js";
import { createNotificationClient } from "./services/notification-client.js";
import { createPaymentClient } from "./services/payment-client.js";
import { reconcilePaymentEvent } from "./services/payment-reconciliation.js";
import { createTicketIntentWriter } from "./services/ticket-issuance.js";

/**
 * Assemble the Core Express 5 application with security perimeter, OpenAPI docs, and middleware pipeline.
 * @param {{
 *   config: ReturnType<import("./config/env.js").parseEnv>,
 *   db: import("knex").Knex,
 *   logger: import("pino").Logger,
 *   extraRoutes?: (app: import("express").Express) => void,
 *   resolveSeatPrices?: import("./routes/showtimes.js").ResolveSeatPrices,
 *   paymentClient?: import("./services/payment-client.js").PaymentClient,
 *   notificationClient?: import("./services/notification-client.js").NotificationClient,
 *   applyPaymentResult?: import("./routes/payment-events.js").ApplyPaymentResult,
 *   paymentEventClock?: () => Date,
 *   writeTicketIntent?: import("./services/payment-disposition.js").WriteTicketIntent,
 *   googleOidcClient?: import("./services/google-oidc-client.js").GoogleOidcClient,
 * }} deps
 */
export function createApp({ config, db, logger, extraRoutes, resolveSeatPrices, paymentClient, notificationClient, applyPaymentResult, paymentEventClock, writeTicketIntent, googleOidcClient }) {
  const app = express();
  const ticketIntentWriter =
    writeTicketIntent === undefined
      ? createTicketIntentWriter({ config })
      : writeTicketIntent;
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
      serializers: {
        err: serializeErrorForLog,
        req(req) {
          const path = req.url?.split("?")[0];
          if (
            path === "/api/v1/admin/users" ||
            path?.startsWith("/api/v1/admin/users/") ||
            path?.startsWith("/api/v1/auth/google")
          ) {
            return { id: req.id, method: req.method, url: path };
          }
          return req;
        },
      },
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
  app.use(["/api/v1/auth", "/api/v1/account", "/api/v1/operations/reports", "/api/v1/booking-lookup", "/api/v1/bookings/:bookingId/detail", "/api/v1/bookings/:bookingId/cancel"], (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.use("/api/v1/bookings/:bookingId/payment-attempts", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  if (config.PAYMENT_EVENTS_API_KEY_HASH && config.PAYMENT_EVENTS_PUBLIC_KEY && config.PAYMENT_WEBHOOK_HMAC_SECRET) {
    app.use(createPaymentEventRouter({
      db,
      apiKeyHash: config.PAYMENT_EVENTS_API_KEY_HASH,
      publicKey: config.PAYMENT_EVENTS_PUBLIC_KEY,
      hmacKey: config.PAYMENT_WEBHOOK_HMAC_SECRET,
      bodyLimit: config.JSON_BODY_LIMIT,
      clock: paymentEventClock,
      applyPaymentResult: applyPaymentResult ?? ((tx, event, id) => reconcilePaymentEvent(tx, event, id, ticketIntentWriter)),
    }));
  }
  app.use(express.json({ limit: config.JSON_BODY_LIMIT }));

  app.use(createHealthRouter(db));
  app.get("/openapi.json", (_req, res) => {
    res.status(200).json(openApiDocument);
  });
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(openApiDocument));
  app.use(rateLimiters.globalIpLimiter);
  const authenticate = createAuthenticate({ config, userAuthRepository: createUserAuthRepository(db) });
  app.use(createAuthRouter({ db, config, rateLimiters, authenticate, googleOidcClient }));
  app.use(createPublicDiscoveryRouter({ db, rateLimiters }));
  app.use(createPublicShareRouter({ db, config }));
  app.use("/api/v1/admin", createAdminScreeningRoomRouter({ db, config }));
  app.use("/api/v1/admin/cinema-clusters", createAdminCinemaClusterRouter({ db, config }));
  app.use("/api/v1/admin/users", createAdminUsersRouter({ db, config, rateLimiters }));
  app.use(createAdminPricingRouter({ db, config }));
  app.use(createAdminCatalogRouter({ db, config, rateLimiters }));
  const payment = paymentClient ?? (config.PAYMENT_SERVICE_URL && config.PAYMENT_S2S_API_KEY ? createPaymentClient(config) : undefined);
  const notification =
    notificationClient ??
    (config.NOTIFICATION_SERVICE_URL && config.NOTIFICATION_S2S_API_KEY
      ? createNotificationClient(config)
      : undefined);
  app.use("/api/v1/operations/reports", createOperationsReportsRouter({ db, authenticate }));
  app.use(createAccountRouter({ db, config, rateLimiters, authenticate }));
  app.use(createBookingLookupRouter({ db, config, rateLimiters, authenticate, notificationClient: notification, logger }));
  app.use(createOperationalBookingsRouter({ db, authenticate }));
  app.use(createCheckInRouter({ db, authenticate, rateLimiters }));
  app.use(createShowtimeRouter({ db, config, logger, rateLimiters, authenticate, resolveSeatPrices, payment, notificationClient: notification, writeTicketIntent: ticketIntentWriter }));

  if (typeof extraRoutes === "function") {
    extraRoutes(app);
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
