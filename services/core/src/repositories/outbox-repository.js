import { scrubOutboxPayload } from "../services/payload-crypto.js";

/**
 * Repository for Core durable transactional outbox claiming, lease guarding, and outcome persistence.
 * Strictly operates on core_outbox_events per doc/database-design.md §2.5.
 * @param {import("knex").Knex} db
 */
export function createOutboxRepository(db) {
  return {
    /**
     * Claim the next due notification outbox row using FOR UPDATE SKIP LOCKED with a bounded lease.
     * Increments attempts BEFORE external I/O so restarts/expired leases never reset the retry budget.
     * @param {{ leaseSeconds: number, maxAttempts: number }} options
     */
    async claimNextNotificationEvent({ leaseSeconds, maxAttempts }) {
      return db.transaction(async (trx) => {
        const selected = await trx.raw(
          `
          SELECT *, clock_timestamp() AS db_now
          FROM core_outbox_events
          WHERE target_service = 'notification'
            AND (
              (status = 'pending' AND next_retry_at <= clock_timestamp())
              OR (status = 'processing' AND locked_until IS NOT NULL AND locked_until <= clock_timestamp())
            )
          ORDER BY next_retry_at ASC, created_at ASC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
          `,
        );

        const row = selected.rows[0];
        if (!row) {
          return { kind: "empty" };
        }

        const dbNow = new Date(row.db_now);
        const sendBefore = row.payload?.sendBefore
          ? new Date(row.payload.sendBefore)
          : null;

        if (!row.payload?.encrypted || (sendBefore && sendBefore <= dbNow)) {
          const expired = Boolean(sendBefore && sendBefore <= dbNow);
          const reason = expired ? "proof_expired" : "missing_payload";
          await trx("core_outbox_events")
            .where({ id: row.id })
            .update({
              status: "failed_terminal",
              locked_until: null,
              last_error: reason,
              payload: scrubOutboxPayload(row.payload, reason),
              updated_at: trx.raw("clock_timestamp()"),
            });
          return {
            kind: "short_circuit",
            outcome: expired ? "expired" : "failed_terminal",
            id: row.id,
          };
        }

        if (row.attempts >= maxAttempts) {
          await trx("core_outbox_events")
            .where({ id: row.id })
            .update({
              status: "failed_terminal",
              locked_until: null,
              last_error: "max_attempts_exceeded",
              payload: scrubOutboxPayload(row.payload, "max_attempts_exceeded"),
              updated_at: trx.raw("clock_timestamp()"),
            });
          return {
            kind: "short_circuit",
            outcome: "failed_terminal",
            id: row.id,
          };
        }

        const leaseUntil = new Date(dbNow.getTime() + leaseSeconds * 1000);
        const [claimed] = await trx("core_outbox_events")
          .where({ id: row.id })
          .update({
            status: "processing",
            attempts: row.attempts + 1,
            locked_until: leaseUntil,
            updated_at: trx.raw("clock_timestamp()"),
          })
          .returning("*");

        return { kind: "claimed", row: claimed, leaseUntil };
      });
    },

    /**
     * Commit a delivery outcome strictly when the caller still owns the current unexpired lease.
     * @param {{
     *   row: any,
     *   leaseUntil: Date,
     *   nextStatus: "delivered" | "pending" | "failed_terminal",
     *   lastError: string | null,
     *   delaySeconds?: number,
     *   scrubReason?: string,
     * }} params
     */
    async commitClaimedOutcome({
      row,
      leaseUntil,
      nextStatus,
      lastError,
      delaySeconds,
      scrubReason,
    }) {
      const payloadToSave = scrubReason
        ? scrubOutboxPayload(row.payload, scrubReason)
        : row.payload;

      /** @type {Record<string, any>} */
      const patch = {
        status: nextStatus,
        locked_until: null,
        last_error: lastError,
        payload: payloadToSave,
        updated_at: db.raw("clock_timestamp()"),
      };

      if (nextStatus === "pending" && typeof delaySeconds === "number") {
        patch.next_retry_at = db.raw(
          "clock_timestamp() + make_interval(secs => ?)",
          [delaySeconds],
        );
      }

      const updatedCount = await db("core_outbox_events")
        .where({
          id: row.id,
          status: "processing",
          attempts: row.attempts,
          locked_until: leaseUntil,
        })
        .andWhereRaw("locked_until > clock_timestamp()")
        .update(patch);

      return updatedCount > 0;
    },
  };
}
