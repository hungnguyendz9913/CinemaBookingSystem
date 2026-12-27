import { safeErrorCode } from "@cinema-booking-system/shared/error-log";
/**
 * The conditional UPDATE rechecks pending status after concurrent confirmation.
 * Expiration is effective at expires_at even if Core was offline at the deadline.
 * @param {import("knex").Knex} db
 */
export async function cleanupEmailChanges(db) {
  await db("email_change_requests")
    .where({ status: "pending" })
    .where("expires_at", "<=", db.raw("statement_timestamp()"))
    .update({
      status: "expired",
      closed_at: db.ref("expires_at"),
      proposed_email: null,
      current_proof_hash: null,
      proposed_proof_hash: null,
    });
  await db("email_change_requests")
    .where(
      "closed_at",
      "<=",
      db.raw("statement_timestamp() - interval '24 hours'"),
    )
    .delete();
}

/** @param {{db: import("knex").Knex, logger: import("pino").Logger}} options */
export function startEmailChangeCleanup({ db, logger }) {
  /** @type {Promise<void> | undefined} */
  let running;
  function tick() {
    if (running) return;
    running = cleanupEmailChanges(db)
      .catch((error) => {
        logger.error({ errorCode: safeErrorCode(error) }, "Email change cleanup failed");
      })
      .finally(() => {
        running = undefined;
      });
  }
  tick();
  const timer = setInterval(tick, 60_000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
