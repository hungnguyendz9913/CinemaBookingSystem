import { S2S_CONTRACTS } from "@cinema-booking-system/shared/contracts";
import { scrubOutboxPayload } from "../services/payload-crypto.js";

const USER_PROFILE_COLUMNS = [
  "id",
  "email",
  "full_name",
  "phone",
  "password_hash",
  "role_code",
  "cinema_cluster_id",
  "email_verified_at",
  "session_version",
  "is_locked",
];

/**
 * Compute inclusive start / exclusive end UTC instants for `Asia/Ho_Chi_Minh` (+07:00) calendar dates.
 * @param {string | undefined} dateFrom
 * @param {string | undefined} dateTo
 * @returns {{ startUtc: string | null, endExclusiveUtc: string | null }}
 */
function buildIctDateRangeBounds(dateFrom, dateTo) {
  let startUtc = null;
  let endExclusiveUtc = null;

  if (dateFrom) {
    startUtc = new Date(`${dateFrom}T00:00:00+07:00`).toISOString();
  }
  if (dateTo) {
    const endStart = new Date(`${dateTo}T00:00:00+07:00`);
    endExclusiveUtc = new Date(
      endStart.getTime() + 24 * 60 * 60 * 1000,
    ).toISOString();
  }

  return { startUtc, endExclusiveUtc };
}

/**
 * Repository for Customer account profile, owned booking history, and dual-mailbox email change
 * (`ACC-01`..`ACC-05`, `BR-99`, `BR-109`, `BR-111`).
 * @param {import("knex").Knex} db
 */
export function createAccountRepository(db) {
  return {
    /**
     * Fetch PostgreSQL authoritative clock_timestamp().
     * @param {import("knex").Knex | import("knex").Knex.Transaction} conn
     * @returns {Promise<Date>}
     */
    async getDbNow(conn = db) {
      const result = await conn.raw("SELECT clock_timestamp() AS now");
      return new Date(result.rows[0].now);
    },

    /**
     * Read Customer profile row by user id.
     * @param {import("knex").Knex | import("knex").Knex.Transaction} conn
     * @param {string} userId
     */
    async findUserProfileById(conn, userId) {
      const row = await conn("users")
        .select(USER_PROFILE_COLUMNS)
        .where({ id: userId })
        .first();
      return row ?? null;
    },

    /**
     * Lock Customer profile row by user id for update.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} userId
     */
    async findUserProfileByIdForUpdate(trx, userId) {
      const row = await trx("users")
        .select(USER_PROFILE_COLUMNS)
        .where({ id: userId })
        .forUpdate()
        .first();
      return row ?? null;
    },

    /**
     * Read the Customer's linked Google identity metadata (`ACC-01`/`ACC-02`).
     * Never selects or returns `provider_subject` (`SEC-08`).
     * @param {import("knex").Knex | import("knex").Knex.Transaction} conn
     * @param {string} userId
     */
    async findGoogleIdentityByUserId(conn, userId) {
      const row = await conn("oauth_identities")
        .select(["id", "provider", "created_at"])
        .where({ user_id: userId, provider: "google" })
        .first();
      return row ?? null;
    },

    /**
     * Check whether a normalized email is already owned by another account.
     * @param {import("knex").Knex | import("knex").Knex.Transaction} conn
     * @param {string} email
     * @param {string} [excludeUserId]
     * @returns {Promise<boolean>}
     */
    async isEmailRegistered(conn, email, excludeUserId) {
      const query = conn("users").select("id").where({ email });
      if (excludeUserId) {
        query.whereNot({ id: excludeUserId });
      }
      const row = await query.first();
      return Boolean(row);
    },

    /**
     * Update permitted Customer profile fields (`full_name`, `phone`) atomically without touching bookings.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} userId
     * @param {{ full_name?: string, phone?: string | null }} patch
     */
    async updateUserProfile(trx, userId, patch) {
      const [updated] = await trx("users")
        .where({ id: userId })
        .update({
          ...patch,
          updated_at: trx.raw("clock_timestamp()"),
        })
        .returning(USER_PROFILE_COLUMNS);
      return updated ?? null;
    },

    /**
     * Read the Customer's single open (`status = 'pending'`) email-change request with authoritative DB clock.
     * @param {import("knex").Knex | import("knex").Knex.Transaction} conn
     * @param {string} userId
     */
    async findOpenEmailChangeByUserId(conn, userId) {
      const result = await conn.raw(
        `
        SELECT *, clock_timestamp() AS db_now
        FROM email_change_requests
        WHERE user_id = ?
          AND status = 'pending'
        LIMIT 1
        `,
        [userId],
      );
      return result.rows[0] ?? null;
    },

    /**
     * Lock the Customer's single open (`status = 'pending'`) email-change request for update.
     * Call after locking `users` for the same `userId` to preserve uniform lock order.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} userId
     */
    async findOpenEmailChangeByUserIdForUpdate(trx, userId) {
      const result = await trx.raw(
        `
        SELECT *, clock_timestamp() AS db_now
        FROM email_change_requests
        WHERE user_id = ?
          AND status = 'pending'
        LIMIT 1
        FOR UPDATE
        `,
        [userId],
      );
      return result.rows[0] ?? null;
    },

    /**
     * Read durable rolling 1-hour email-change issuance statistics using `idx_email_change_user_created`.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} userId
     */
    async getRecentEmailChangeStats(trx, userId) {
      const result = await trx.raw(
        `
        SELECT
          COUNT(*)::int AS hourly_count,
          MAX(created_at) AS latest_created_at,
          MIN(created_at) AS oldest_in_hour,
          clock_timestamp() AS db_now
        FROM email_change_requests
        WHERE user_id = ?
          AND created_at > clock_timestamp() - interval '1 hour'
        `,
        [userId],
      );
      const row = result.rows[0];
      return {
        hourlyCount: Number(row.hourly_count ?? 0),
        latestCreatedAt: row.latest_created_at
          ? new Date(row.latest_created_at)
          : null,
        oldestInHour: row.oldest_in_hour ? new Date(row.oldest_in_hour) : null,
        dbNow: new Date(row.db_now),
      };
    },

    /**
     * Close and scrub a terminal `email_change_requests` row (`proposed_email` and proof hashes set to NULL).
     * @param {import("knex").Knex.Transaction} trx
     * @param {{
     *   requestId: string,
     *   status: "replaced" | "expired" | "revoked" | "conflict" | "completed",
     *   markMailboxConfirmed?: "current" | "proposed",
     * }} params
     */
    async closeAndScrubEmailChangeRequest(
      trx,
      { requestId, status, markMailboxConfirmed },
    ) {
      /** @type {Record<string, any>} */
      const patch = {
        status,
        proposed_email: null,
        current_proof_hash: null,
        proposed_proof_hash: null,
        closed_at: trx.raw("clock_timestamp()"),
      };
      if (markMailboxConfirmed === "current") {
        patch.current_confirmed_at = trx.raw("clock_timestamp()");
      } else if (markMailboxConfirmed === "proposed") {
        patch.proposed_confirmed_at = trx.raw("clock_timestamp()");
      }
      await trx("email_change_requests").where({ id: requestId }).update(patch);
    },

    /**
     * Close and scrub any currently pending `email_change_requests` rows for a user.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} userId
     * @param {"replaced" | "expired" | "revoked"} status
     */
    async closeOpenEmailChangesForUser(trx, userId, status) {
      await trx("email_change_requests")
        .where({ user_id: userId, status: "pending" })
        .update({
          status,
          proposed_email: null,
          current_proof_hash: null,
          proposed_proof_hash: null,
          closed_at: trx.raw("clock_timestamp()"),
        });
    },

    /**
     * Record the first mailbox confirmation timestamp on an open email-change request.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} requestId
     * @param {"current" | "proposed"} mailbox
     */
    async markEmailChangeMailboxConfirmed(trx, requestId, mailbox) {
      const column =
        mailbox === "current"
          ? "current_confirmed_at"
          : "proposed_confirmed_at";
      const [updated] = await trx("email_change_requests")
        .where({ id: requestId, status: "pending" })
        .update({ [column]: trx.raw("clock_timestamp()") })
        .returning("*");
      return updated ?? null;
    },

    /**
     * Insert a new pending dual-mailbox email-change request row.
     * @param {import("knex").Knex.Transaction} trx
     * @param {{
     *   userId: string,
     *   proposedEmail: string,
     *   issuedSessionVersion: number,
     *   currentProofHash: string,
     *   proposedProofHash: string,
     *   expiresAt: Date,
     * }} input
     */
    async insertEmailChangeRequest(
      trx,
      {
        userId,
        proposedEmail,
        issuedSessionVersion,
        currentProofHash,
        proposedProofHash,
        expiresAt,
      },
    ) {
      const [inserted] = await trx("email_change_requests")
        .insert({
          user_id: userId,
          proposed_email: proposedEmail,
          issued_session_version: issuedSessionVersion,
          current_proof_hash: currentProofHash,
          proposed_proof_hash: proposedProofHash,
          status: "pending",
          expires_at: expiresAt,
        })
        .returning("*");
      return inserted;
    },

    /**
     * Supersede and scrub any pending `email_change_confirmation` outbox jobs for a user.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} userId
     */
    async supersedePendingEmailChangeOutbox(trx, userId) {
      const pendingRows = await trx("core_outbox_events")
        .where({
          aggregate_id: userId,
          target_service: "notification",
          event_type: S2S_CONTRACTS.EMAIL_CHANGE_CONFIRMATION_EVENT_TYPE,
          status: "pending",
        })
        .select("id", "payload")
        .forUpdate();

      for (const row of pendingRows) {
        await trx("core_outbox_events")
          .where({ id: row.id })
          .update({
            status: "failed_terminal",
            last_error: "superseded",
            locked_until: null,
            payload: scrubOutboxPayload(row.payload, "superseded"),
            updated_at: trx.raw("clock_timestamp()"),
          });
      }
    },

    /**
     * Insert an encrypted transactional outbox event row.
     * @param {import("knex").Knex.Transaction} trx
     * @param {{
     *   operationId: string,
     *   targetService: "notification",
     *   eventType: string,
     *   aggregateId: string,
     *   payload: Record<string, any>,
     *   requestId: string,
     * }} input
     */
    async insertOutboxEvent(
      trx,
      {
        operationId,
        targetService,
        eventType,
        aggregateId,
        payload,
        requestId,
      },
    ) {
      const [inserted] = await trx("core_outbox_events")
        .insert({
          operation_id: operationId,
          target_service: targetService,
          event_type: eventType,
          aggregate_id: aggregateId,
          payload,
          request_id: requestId,
          status: "pending",
        })
        .returning("*");
      return inserted;
    },

    /**
     * Attempt to commit the user's new verified email and bump `session_version` inside a PostgreSQL
     * SAVEPOINT so concurrent unique-email conflicts (`23505`) can be caught without aborting the transaction.
     * @param {import("knex").Knex.Transaction} trx
     * @param {{ userId: string, newEmail: string }} params
     * @returns {Promise<{ ok: true, changedAt: Date } | { ok: false, reason: "unique_violation" }>}
     */
    async tryCommitUserEmailChange(trx, { userId, newEmail }) {
      await trx.raw("SAVEPOINT update_user_email");
      try {
        const result = await trx.raw(
          `
          UPDATE users
          SET email = ?,
              email_verified_at = clock_timestamp(),
              session_version = session_version + 1,
              updated_at = clock_timestamp()
          WHERE id = ?
          RETURNING updated_at
          `,
          [newEmail, userId],
        );
        await trx.raw("RELEASE SAVEPOINT update_user_email");
        return {
          ok: true,
          changedAt: new Date(result.rows[0].updated_at),
        };
      } catch (err) {
        const pgCode =
          err && typeof err === "object" && "code" in err
            ? String(err.code)
            : "";
        if (pgCode === "23505") {
          await trx.raw("ROLLBACK TO SAVEPOINT update_user_email");
          await trx.raw("RELEASE SAVEPOINT update_user_email");
          return { ok: false, reason: "unique_violation" };
        }
        throw err;
      }
    },

    /**
     * Serialize with concurrent `/auth/refresh` rotations via per-family advisory locks and revoke all
     * active refresh token families + unused account proof tokens for the user (`BR-109`, `BR-111`).
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} userId
     */
    async revokeAllUserSessionsAndTokens(trx, userId) {
      const families = await trx("refresh_tokens")
        .distinct("family_id")
        .where({ user_id: userId })
        .whereNull("revoked_at")
        .orderBy("family_id", "asc");

      for (const { family_id: familyId } of families) {
        await trx.raw(
          "SELECT pg_advisory_xact_lock(hashtextextended('refresh_family:' || ?::text, 0))",
          [familyId],
        );
      }

      await trx("refresh_tokens")
        .where({ user_id: userId })
        .whereNull("revoked_at")
        .update({
          revoked_at: trx.raw("clock_timestamp()"),
          // BR-111 does not introduce a new refresh-token reason.
          revoked_reason: null,
        });

      await trx("account_tokens")
        .where({ user_id: userId })
        .whereNull("revoked_at")
        .whereNull("consumed_at")
        .update({
          revoked_at: trx.raw("clock_timestamp()"),
        });
    },

    /**
     * List strictly owned bookings for a Customer with optional status & ICT date range filters,
     * sorted by `scheduled_start DESC, id DESC`, batch-loading active seat labels without N+1 queries.
     * @param {{
     *   userId: string,
     *   page: number,
     *   pageSize: number,
     *   status?: "pending" | "confirmed" | "expired" | "cancelled",
     *   dateFrom?: string,
     *   dateTo?: string,
     * }} query
     */
    async listOwnedBookings({
      userId,
      page,
      pageSize,
      status,
      dateFrom,
      dateTo,
    }) {
      const { startUtc, endExclusiveUtc } = buildIctDateRangeBounds(
        dateFrom,
        dateTo,
      );

      const baseQuery = db("bookings as b")
        .innerJoin("showtimes as s", "s.id", "b.showtime_id")
        .innerJoin("movies as m", "m.id", "s.movie_id")
        .innerJoin("screening_rooms as r", "r.id", "s.screening_room_id")
        .innerJoin("cinema_clusters as c", "c.id", "r.cinema_cluster_id")
        .where("b.user_id", userId);

      if (status) {
        baseQuery.andWhere("b.status", status);
      }
      if (startUtc) {
        baseQuery.andWhere("s.scheduled_start", ">=", startUtc);
      }
      if (endExclusiveUtc) {
        baseQuery.andWhere("s.scheduled_start", "<", endExclusiveUtc);
      }

      const countRow = await baseQuery.clone().count("b.id as count").first();
      const totalItems = Number(countRow?.count ?? 0);

      if (totalItems === 0) {
        return { rows: [], seatLabelsByBookingId: new Map(), totalItems: 0 };
      }

      const rows = await baseQuery
        .clone()
        .select(
          "b.id",
          "m.title as movie_title",
          "c.name as cinema_name",
          "s.scheduled_start",
          "b.status",
          "b.is_locked",
          "b.total_amount_vnd",
          db.raw(
            `EXISTS (
              SELECT 1
              FROM seat_selections ss
              WHERE ss.booking_id = b.id
                AND ss.is_active = TRUE
                AND (ss.price_table_id IS NOT NULL OR ss.unit_price_vnd > 0)
            ) AS has_priced_selection`,
          ),
        )
        .orderBy([
          { column: "s.scheduled_start", order: "desc" },
          { column: "b.id", order: "desc" },
        ])
        .limit(pageSize)
        .offset((page - 1) * pageSize);

      /** @type {Map<string, string[]>} */
      const seatLabelsByBookingId = new Map();
      const bookingIds = rows.map((row) => row.id);

      if (bookingIds.length > 0) {
        const seatRows = await db("seat_selections as ss")
          .innerJoin(
            "seat_selection_items as ssi",
            "ssi.seat_selection_id",
            "ss.id",
          )
          .innerJoin("showtime_seats as sts", "sts.id", "ssi.showtime_seat_id")
          .innerJoin("seats as st", "st.id", "sts.seat_id")
          .whereIn("ss.booking_id", bookingIds)
          .andWhere("ss.is_active", true)
          .select("ss.booking_id", "st.seat_label", "st.grid_y", "st.grid_x")
          .orderBy([
            { column: "ss.booking_id", order: "asc" },
            { column: "st.grid_y", order: "asc" },
            { column: "st.grid_x", order: "asc" },
            { column: "st.seat_label", order: "asc" },
          ]);

        for (const seatRow of seatRows) {
          const list = seatLabelsByBookingId.get(seatRow.booking_id) ?? [];
          if (!list.includes(seatRow.seat_label)) {
            list.push(seatRow.seat_label);
          }
          seatLabelsByBookingId.set(seatRow.booking_id, list);
        }

        // Fallback to seat_selections.unit_label if a booking has active selections without item rows
        const missingIds = bookingIds.filter(
          (id) => (seatLabelsByBookingId.get(id)?.length ?? 0) === 0,
        );
        if (missingIds.length > 0) {
          const fallbackRows = await db("seat_selections")
            .whereIn("booking_id", missingIds)
            .andWhere("is_active", true)
            .select("booking_id", "unit_label")
            .orderBy(["booking_id", "unit_label"]);
          for (const row of fallbackRows) {
            const list = seatLabelsByBookingId.get(row.booking_id) ?? [];
            if (!list.includes(row.unit_label)) {
              list.push(row.unit_label);
            }
            seatLabelsByBookingId.set(row.booking_id, list);
          }
        }
      }

      return { rows, seatLabelsByBookingId, totalItems };
    },
  };
}
