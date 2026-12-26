import { createGoogleOAuthRepository } from "../repositories/google-oauth-repository.js";
import { createPasswordManagementRepository } from "../repositories/password-management-repository.js";

const DEFAULT_CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Bounded periodic cleanup worker removing terminated `password_reset` proofs,
 * `password_reset_rate_events`, and expired/consumed `oauth_flows` aged > 24 hours
 * (while scrubbing PKCE ciphertexts immediately on expiry) (`system-architecture.md §5.4`, `D-11`, `EXT-04`).
 * Preserves active resets, live unconsumed OAuth flows, and all non-`password_reset` tokens.
 *
 * @param {{
 *   db?: import("knex").Knex,
 *   logger: import("pino").Logger,
 *   repository?: Pick<ReturnType<typeof createPasswordManagementRepository>, "purgeExpiredResetArtifacts">,
 *   oauthRepository?: Pick<ReturnType<typeof createGoogleOAuthRepository>, "purgeExpiredOauthFlows">,
 *   intervalMs?: number,
 * }} deps
 */
export function createProofCleanupWorker({
  db,
  logger,
  repository,
  oauthRepository,
  intervalMs = DEFAULT_CLEANUP_INTERVAL_MS,
}) {
  const repo =
    repository ??
    createPasswordManagementRepository(/** @type {import("knex").Knex} */ (db));
  const oauthRepo =
    oauthRepository ??
    (typeof db === "function" ? createGoogleOAuthRepository(db) : null);

  /** @type {ReturnType<typeof setInterval> | null} */
  let timer = null;
  /** @type {Promise<{ deletedResetTokens: number, deletedRateEvents: number, scrubbedOauthFlows: number, deletedOauthFlows: number }> | null} */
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
        const resetResult = await repo.purgeExpiredResetArtifacts();
        const oauthResult = oauthRepo
          ? await oauthRepo.purgeExpiredOauthFlows()
          : { scrubbedOauthFlows: 0, deletedOauthFlows: 0 };
        const result = {
          ...resetResult,
          ...oauthResult,
        };
        if (
          result.deletedResetTokens > 0 ||
          result.deletedRateEvents > 0 ||
          result.scrubbedOauthFlows > 0 ||
          result.deletedOauthFlows > 0
        ) {
          logger.info(
            {
              event: "proof_and_oauth_cleanup_completed",
              deletedResetTokens: result.deletedResetTokens,
              deletedRateEvents: result.deletedRateEvents,
              scrubbedOauthFlows: result.scrubbedOauthFlows,
              deletedOauthFlows: result.deletedOauthFlows,
            },
            "Purged aged password-reset and OAuth flow artifacts",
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
