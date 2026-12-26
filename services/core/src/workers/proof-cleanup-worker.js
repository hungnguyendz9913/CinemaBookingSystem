import { createPasswordManagementRepository } from "../repositories/password-management-repository.js";

const DEFAULT_CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Bounded periodic cleanup worker removing terminated `password_reset` proofs
 * and `password_reset_rate_events` aged > 24 hours (`system-architecture.md §5.4`, `D-11`).
 * Preserves active resets and all non-`password_reset` (`email_verification`, `operational_invitation`) tokens.
 *
 * @param {{
 *   db: import("knex").Knex,
 *   logger: import("pino").Logger,
 *   repository?: Pick<ReturnType<typeof createPasswordManagementRepository>, "purgeExpiredResetArtifacts">,
 *   intervalMs?: number,
 * }} deps
 */
export function createProofCleanupWorker({
  db,
  logger,
  repository,
  intervalMs = DEFAULT_CLEANUP_INTERVAL_MS,
}) {
  const repo = repository ?? createPasswordManagementRepository(db);

  /** @type {ReturnType<typeof setInterval> | null} */
  let timer = null;
  /** @type {Promise<{ deletedResetTokens: number, deletedRateEvents: number }> | null} */
  let inFlight = null;
  let stopping = false;

  /**
   * Run one bounded purge sweep immediately.
   */
  async function runOnce() {
    if (inFlight) {
      return inFlight;
    }
    inFlight = (async () => {
      try {
        const result = await repo.purgeExpiredResetArtifacts();
        if (result.deletedResetTokens > 0 || result.deletedRateEvents > 0) {
          logger.info(
            {
              event: "password_reset_cleanup_completed",
              deletedResetTokens: result.deletedResetTokens,
              deletedRateEvents: result.deletedRateEvents,
            },
            "Purged aged password-reset artifacts (>24h)",
          );
        }
        return result;
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  }

  function start() {
    if (timer || stopping) return;
    timer = setInterval(() => {
      if (stopping || inFlight) return;
      void runOnce().catch((err) => {
        logger.error({ err }, "Password-reset artifact cleanup sweep failed");
      });
    }, intervalMs);
    timer.unref();
  }

  async function stop() {
    stopping = true;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (inFlight) {
      try {
        await inFlight;
      } catch {
        // Error already logged by caller/interval handler.
      }
    }
  }

  return { start, stop, runOnce };
}
