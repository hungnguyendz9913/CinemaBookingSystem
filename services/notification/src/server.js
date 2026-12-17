import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { parseEnv } from "./config/env.js";
import { createLogger } from "./config/logger.js";
import { createDb } from "./db/knex.js";
import { createSmtpWorker } from "./workers/smtp-worker.js";

/**
 * Boot the Notification HTTP service with fail-fast environment validation and graceful shutdown.
 * @param {Record<string, string | undefined>} [rawEnv]
 */
export function startServer(rawEnv = process.env) {
  const config = parseEnv(rawEnv);
  const logger = createLogger({ level: config.LOG_LEVEL });
  const db = createDb(config.NOTIFICATION_DATABASE_URL);
  const app = createApp({ config, db, logger });
  const smtpWorker = createSmtpWorker({ db, config, logger });
  smtpWorker.start();

  const server = app.listen(config.PORT, () => {
    logger.info(
      { port: config.PORT, env: config.NODE_ENV },
      "Notification service listening",
    );
  });

  const shutdown = async (signal) => {
    logger.info({ signal }, "Shutting down Notification service");
    smtpWorker.stop();
    server.close(async () => {
      await db.destroy();
      process.exit(0);
    });
  };

  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));

  return { server, app, db, config, logger, smtpWorker };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  startServer();
}
