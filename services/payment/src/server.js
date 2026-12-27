import { safeErrorCode } from "@cinema-booking-system/shared/error-log";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { parseEnv } from "./config/env.js";
import { createLogger } from "./config/logger.js";
import { createDb } from "./db/knex.js";
import { processPendingExecution } from "./services/executions.js";
import { processPendingCompensation, runCompensationRecovery } from "./services/compensations.js";
import { createPaymentResultRelay } from "./services/result-relay.js";

/** @param {Record<string, string | undefined>} [rawEnv] */
export function startServer(rawEnv = process.env) {
  const config = parseEnv(rawEnv);
  const db = createDb(config.PAYMENT_DATABASE_URL);
  const logger = createLogger({ level: config.LOG_LEVEL });
  const recoveryConfig = rawEnv.PAYMENT_COMPENSATION_RECOVERY_COMMAND;
  const recovery = recoveryConfig
    ? Promise.resolve().then(() => {
        const { command, deployment, ...unexpected } = JSON.parse(recoveryConfig);
        if (Object.keys(unexpected).length) throw new Error("Unexpected recovery configuration fields");
        return runCompensationRecovery(db, command, deployment);
      }).then((outcome) => {
        logger.info({ outcome }, "Payment compensation recovery processed");
      }).catch(() => { logger.error("Payment compensation recovery failed"); })
    : undefined;
  const app = createApp({ config, db, logger });
  const relay = config.CORE_WEBHOOK_URL && config.CORE_PAYMENT_EVENTS_API_KEY &&
    config.CORE_WEBHOOK_HMAC_SECRET && config.PAYMENT_EVENTS_SIGNING_KEY
    ? createPaymentResultRelay({ db, logger, coreOrigin: config.CORE_WEBHOOK_URL,
        apiKey: config.CORE_PAYMENT_EVENTS_API_KEY, hmacKey: config.CORE_WEBHOOK_HMAC_SECRET,
        privateKey: config.PAYMENT_EVENTS_SIGNING_KEY })
    : undefined;
  const server = app.listen(config.PORT, () =>
    logger.info({ port: config.PORT }, "Payment service listening"),
  );

  /** @type {Promise<void> | undefined} */
  let activeBatch;
  let stopping = false;

  /** @param {() => Promise<boolean>} processNext */
  async function drain(processNext) {
    for (let count = 0; count < 16 && !stopping; count++) {
      if (!(await processNext())) return;
    }
  }

  const timer = setInterval(() => {
    if (activeBatch || stopping) return;
    activeBatch = (async () => {
      await recovery;
      const results = await Promise.allSettled([
        drain(() => processPendingExecution(db)), relay && drain(relay),
        drain(() => processPendingCompensation(db)),
      ]);
      if (results[0].status === "rejected") logger.error({ errorCode: safeErrorCode(results[0].reason) }, "Payment simulation batch failed");
      if (results[1].status === "rejected") logger.error({ errorCode: safeErrorCode(results[1].reason) }, "Payment result relay batch failed");
      if (results[2].status === "rejected") logger.error({ errorCode: safeErrorCode(results[2].reason) }, "Payment compensation batch failed");
    })().finally(() => { activeBatch = undefined; });
  }, 250);
  timer.unref();

  async function shutdown() {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    process.off("SIGTERM", shutdown);
    process.off("SIGINT", shutdown);
    await Promise.all([recovery, activeBatch, new Promise((done) => server.close(done))]);
    await db.destroy();
  }
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  return { server, shutdown };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  startServer();
