import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { parseEnv } from "./config/env.js";
import { createLogger } from "./config/logger.js";
import { createDb } from "./db/knex.js";
import { createOutboxWorker } from "./workers/outbox-worker.js";
import { createProofCleanupWorker } from "./workers/proof-cleanup-worker.js";
import { createCompensationDispatcher, createPaymentReconciliationWorker, createPaymentWorker } from "./workers/payment-worker.js";
import { createPasswordManagementService } from "./services/password-management-service.js";
import { createPaymentClient } from "./services/payment-client.js";
import { createTicketIntentWriter } from "./services/ticket-issuance.js";
import { startEmailChangeCleanup } from "./workers/email-change-cleanup.js";
import { startSeatExpiryWorker } from "./workers/seat-expiry-worker.js";
import { attachSeatFeed } from "./services/seat-feed.js";

export { attachSeatFeed };

/**
 * Boot the Core HTTP service with fail-fast environment validation and graceful shutdown.
 * @param {Record<string, string | undefined>} [rawEnv]
 */
export function startServer(rawEnv = process.env) {
  const config = parseEnv(rawEnv);
  const logger = createLogger({ level: config.LOG_LEVEL });
  const db = createDb(config.CORE_DATABASE_URL);
  const writeTicketIntent = createTicketIntentWriter({ config });
  const app = createApp({ config, db, logger, writeTicketIntent });
  const outboxWorker = createOutboxWorker({ db, config, logger });
  outboxWorker.start();
  const proofCleanupWorker = createProofCleanupWorker({ db, logger });
  proofCleanupWorker.start();
  const adminResetRaw = rawEnv.ADMIN_PASSWORD_RESET_COMMAND;
  const adminResetStartup = adminResetRaw
    ? Promise.resolve()
        .then(() => {
          const { commandId, email, operatorId, reason, ...unexpected } =
            JSON.parse(adminResetRaw);
          if (Object.keys(unexpected).length > 0) {
            throw new Error(
              "Unexpected ADMIN_PASSWORD_RESET_COMMAND configuration fields",
            );
          }
          const passwordService = createPasswordManagementService({
            db,
            config,
          });
          return passwordService.issueAdminPasswordResetByOperator({
            commandId,
            email,
            operatorId,
            reason,
            requestId: `startup-op-reset-${randomUUID()}`,
            logger,
          });
        })
        .catch((err) => {
          logger.error(
            { code: err?.code ?? "OPERATOR_RESET_FAILED" },
            "Controlled startup Admin password reset command failed",
          );
        })
    : undefined;
  const paymentClient = config.PAYMENT_SERVICE_URL && config.PAYMENT_S2S_API_KEY
    ? createPaymentClient(config) : undefined;
  const paymentWorker = paymentClient && createPaymentWorker({ db, logger, client: paymentClient, writeTicketIntent });
  const compensationDispatcher = paymentClient && createCompensationDispatcher({ db, logger, client: paymentClient });
  const paymentReconciliationWorker = paymentClient && createPaymentReconciliationWorker({ db, logger, client: paymentClient, writeTicketIntent });
  paymentWorker?.start();
  compensationDispatcher?.start();
  paymentReconciliationWorker?.start();
  const stopEmailCleanup = startEmailChangeCleanup({ db, logger });
  const stopSeatExpiryWorker = startSeatExpiryWorker({ db, logger });

  const server = app.listen(config.PORT, () => {
    logger.info({ port: config.PORT, env: config.NODE_ENV }, "Core service listening");
  });
  const seatFeed = attachSeatFeed(server, { db, config, logger });

  const shutdown = async (signal) => {
    logger.info({ signal }, "Shutting down Core service");
    outboxWorker.stop();
    try {
      const stopSeatFeed = await seatFeed;
      await stopSeatFeed();
    } catch (err) {
      logger.warn({ err }, "Seat feed shutdown failed");
    }
    server.close(async () => {
      await adminResetStartup;
      await proofCleanupWorker.stop();
      await stopSeatExpiryWorker();
      await stopEmailCleanup();
      await paymentWorker?.stop();
      await compensationDispatcher?.stop();
      await paymentReconciliationWorker?.stop();
      await db.destroy();
      process.exit(0);
    });
  };

  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));

  return { server, app, db, config, logger, outboxWorker, proofCleanupWorker };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  startServer();
}
