import { reapExpiredHolds } from "../repositories/seat-hold-repository.js";

/** @param {{db: import("knex").Knex, logger: import("pino").Logger}} options */
export function startSeatExpiryWorker({ db, logger }) {
  let stopped = false;
  let running = Promise.resolve();
  let timeout;
  function schedule() {
    if (stopped) return;
    timeout = setTimeout(() => {
      running = reapExpiredHolds(db).then(() => {}, (error) => {
        logger.error({ err: error }, "Seat expiry scan failed");
      }).finally(schedule);
    }, 1000);
    timeout.unref();
  }
  schedule();
  return async () => {
    stopped = true;
    clearTimeout(timeout);
    await running;
  };
}
