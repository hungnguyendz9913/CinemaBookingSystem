import { S2S_CONTRACTS } from "@cinema-booking-system/shared/contracts";
import {
  createPaymentExecutionSchema,
  paymentOperationParamsSchema,
} from "@cinema-booking-system/shared/schemas";
import compression from "compression";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import swaggerUi from "swagger-ui-express";
import { checkDbHealth } from "./db/knex.js";
import { errorHandler, notFoundHandler } from "./middlewares/error-handler.js";
import { requestIdMiddleware } from "./middlewares/request-id.js";
import { createS2sAuthMiddleware } from "./middlewares/s2s-auth.js";
import { requireJsonContentType } from "./middlewares/validate.js";
import { buildPaymentOpenApiDocument } from "./openapi/spec.js";
import { createExecution, readExecution } from "./services/executions.js";

/** @param {{db: import('knex').Knex, config: Pick<ReturnType<import('./config/env.js').parseEnv>, 'CORE_PAYMENT_API_KEY_HASH' | 'CORE_S2S_ED25519_PUBLIC_KEY' | 'JSON_BODY_LIMIT'>, logger: import('pino').Logger, clock?: () => Date}} dependencies */
export function createApp({ db, config, logger, clock }) {
  const app = express();
  app.disable("x-powered-by");
  app.use(requestIdMiddleware);
  app.use(pinoHttp({ logger, genReqId: (req) => resRequestId(req) }));
  const perimeter = helmet();
  const docsPerimeter = helmet({ contentSecurityPolicy: false });
  app.use((req, res, next) =>
    (req.path === "/docs" || req.path.startsWith("/docs/")
      ? docsPerimeter
      : perimeter)(req, res, next),
  );
  app.use(compression());
  app.get("/health", async (_req, res) => {
    const ready = await checkDbHealth(db);
    res
      .status(ready ? 200 : 503)
      .json({
        status: ready ? "ok" : "degraded",
        service: "payment",
        db: ready ? "up" : "down",
        timestamp: new Date().toISOString(),
      });
  });
  const router = express.Router();
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  router.post(
    "/",
    createS2sAuthMiddleware(config, {
      requiredScope: S2S_CONTRACTS.PAYMENT_WRITE_SCOPE,
    }),
    requireJsonContentType,
    express.json({ limit: config.JSON_BODY_LIMIT }),
    async (req, res) => {
      const data = createPaymentExecutionSchema.parse(req.body);
      const execution = await createExecution(
        db,
        sender(req),
        resRequestId(req),
        data,
        clock,
      );
      res.status(202).json(execution);
    },
  );
  router.get(
    "/by-operation/:operationId",
    createS2sAuthMiddleware(config, {
      requiredScope: S2S_CONTRACTS.PAYMENT_READ_SCOPE,
    }),
    async (req, res) => {
      const { operationId } = paymentOperationParamsSchema.parse(req.params);
      res.json(await readExecution(db, sender(req), operationId.toLowerCase()));
    },
  );
  app.use("/api/v1/internal/payment-attempts", router);
  const openapi = buildPaymentOpenApiDocument();
  app.get("/openapi.json", (_req, res) => res.json(openapi));
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(openapi));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

/** @param {import('node:http').IncomingMessage & {requestId?: string}} req */
function resRequestId(req) {
  return req.requestId ?? "unknown";
}

/** @param {import('express').Request & {s2s?: {senderService: string}}} req */
function sender(req) {
  if (!req.s2s) throw new Error("Authenticated sender required");
  return req.s2s.senderService;
}
