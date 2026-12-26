import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "../config/env.js";
import { createLogger } from "../config/logger.js";
import { createDb } from "../db/knex.js";
import { createPasswordManagementService } from "../services/password-management-service.js";

/**
 * Parse CLI flags for operator-initiated Admin password recovery (`BR-110`, `D-10`).
 * @param {string[]} argv
 */
export function parseAdminResetArgs(argv) {
  /** @type {Record<string, string>} */
  const parsed = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const eqIndex = arg.indexOf("=");
    if (eqIndex > 2) {
      parsed[arg.slice(2, eqIndex)] = arg.slice(eqIndex + 1);
    } else {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        parsed[key] = next;
        i += 1;
      }
    }
  }

  return {
    commandId: parsed["command-id"] ?? "",
    email: parsed.email ?? "",
    operatorId: parsed["operator-id"] ?? "",
    reason: parsed.reason ?? "",
    requestId: parsed["request-id"] || `op-reset-${randomUUID()}`,
  };
}

/**
 * Execute operator-initiated Admin password recovery and write ONLY sanitized JSON to stdout.
 * Never logs or prints raw reset tokens, reset URLs, or target email addresses.
 * @param {{
 *   argv?: string[],
 *   rawEnv?: Record<string, string | undefined>,
 *   db?: import("knex").Knex,
 *   config?: ReturnType<typeof parseEnv>,
 *   logger?: import("pino").Logger,
 *   writeStdout?: (line: string) => void,
 * }} [options]
 */
export async function runAdminPasswordResetCli({
  argv = process.argv.slice(2),
  rawEnv = process.env,
  db: injectedDb,
  config: injectedConfig,
  logger: injectedLogger,
  writeStdout = (line) => process.stdout.write(`${line}\n`),
} = {}) {
  const args = parseAdminResetArgs(argv);
  const config = injectedConfig ?? parseEnv(rawEnv);
  const logger = injectedLogger ?? createLogger({ level: config.LOG_LEVEL });
  const ownsDb = !injectedDb;
  const db = injectedDb ?? createDb(config.CORE_DATABASE_URL);

  try {
    const service = createPasswordManagementService({ db, config });
    const outcome = await service.issueAdminPasswordResetByOperator({
      commandId: args.commandId,
      email: args.email,
      operatorId: args.operatorId,
      reason: args.reason,
      requestId: args.requestId,
      logger,
    });
    writeStdout(JSON.stringify(outcome));
    return outcome;
  } finally {
    if (ownsDb) {
      await db.destroy();
    }
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  runAdminPasswordResetCli().catch((err) => {
    const safeError = {
      code: err?.code ?? "OPERATOR_RESET_FAILED",
      message: err instanceof Error ? err.message : "Operator reset failed",
    };
    process.stderr.write(`${JSON.stringify(safeError)}\n`);
    process.exit(1);
  });
}
