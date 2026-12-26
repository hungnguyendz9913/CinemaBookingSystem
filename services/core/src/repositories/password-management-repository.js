import { S2S_CONTRACTS } from "@cinema-booking-system/shared/contracts";
import { scrubOutboxPayload } from "../services/payload-crypto.js";

const PASSWORD_RESET_TOKEN_TYPE = "password_reset";
const PASSWORD_RESET_OUTBOX_EVENT_TYPE =
  S2S_CONTRACTS.PASSWORD_RESET_EVENT_TYPE;
const EMAIL_CHANGE_CONFIRMATION_OUTBOX_EVENT_TYPE =
  S2S_CONTRACTS.EMAIL_CHANGE_CONFIRMATION_EVENT_TYPE;

const USER_PASSWORD_COLUMNS = [
  "id",
  "email",
  "full_name",
  "password_hash",
  "role_code",
  "cinema_cluster_id",
  "email_verified_at",
  "session_version",
  "is_locked",
];

/**
 * Repository for authenticated password changes, proof revocation, and credential-notice outbox persistence.
 * @param {import("knex").Knex} db
 */
export function createPasswordManagementRepository(db) {
  return {
    /**
     * Fetch PostgreSQL authoritative clock_timestamp().
     * @param {import("knex").Knex.Transaction} trx
     * @returns {Promise<Date>}
     */
    async getDbNow(trx) {
      const result = await trx.raw("SELECT clock_timestamp() AS now");
      return new Date(result.rows[0].now);
    },

    /**
     * Non-locking read of user credential state for pre-transaction verification.
     * @param {string} userId
     */
    async findUserForPasswordChange(userId) {
      const row = await db("users")
        .select(USER_PASSWORD_COLUMNS)
        .where({ id: userId })
        .first();
      return row ?? null;
    },

    /**
     * Lock a user row by primary key inside an active transaction (`AD-02`).
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} userId
     */
    async findUserByIdForUpdate(trx, userId) {
      const row = await trx("users")
        .select(USER_PASSWORD_COLUMNS)
        .where({ id: userId })
        .forUpdate()
        .first();
      return row ?? null;
    },

    /**
     * Lock a user row by normalized email inside an active transaction (`AD-02`).
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} normalizedEmail
     */
    async findUserByEmailForUpdate(trx, normalizedEmail) {
      const row = await trx("users")
        .select(USER_PASSWORD_COLUMNS)
        .whereRaw("LOWER(email) = ?", [normalizedEmail])
        .forUpdate()
        .first();
      return row ?? null;
    },

    /**
     * Acquire PostgreSQL transaction-scoped advisory locks in deterministic sorted order
     * to serialize concurrent rolling rate-limit checks (`D-07`).
     * @param {import("knex").Knex.Transaction} trx
     * @param {string[]} lockKeys
     */
    async acquireResetRateLocks(trx, lockKeys) {
      const sortedKeys = [...new Set(lockKeys)].sort();
      for (const key of sortedKeys) {
        await trx.raw("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", [
          key,
        ]);
      }
    },

    /**
     * Read rolling 1-hour email & optional IP rate-limit statistics against `clock_timestamp()` (`D-07`).
     * @param {import("knex").Knex.Transaction} trx
     * @param {{ emailDigest: string, ipDigest?: string | null }} input
     */
    async getRollingResetRateStats(trx, { emailDigest, ipDigest = null }) {
      const result = await trx.raw(
        `
        SELECT
          clock_timestamp() AS db_now,
          (
            SELECT MAX(created_at)
            FROM password_reset_rate_events
            WHERE key_type = 'email'
              AND key_digest = ?
              AND created_at > clock_timestamp() - interval '1 hour'
          ) AS latest_email_at,
          (
            SELECT COUNT(*)::int
            FROM password_reset_rate_events
            WHERE key_type = 'email'
              AND key_digest = ?
              AND created_at > clock_timestamp() - interval '1 hour'
          ) AS email_hourly_count,
          (
            SELECT MIN(created_at)
            FROM password_reset_rate_events
            WHERE key_type = 'email'
              AND key_digest = ?
              AND created_at > clock_timestamp() - interval '1 hour'
          ) AS oldest_email_in_hour,
          CASE WHEN ?::text IS NULL THEN 0 ELSE (
            SELECT COUNT(*)::int
            FROM password_reset_rate_events
            WHERE key_type = 'ip'
              AND key_digest = ?
              AND created_at > clock_timestamp() - interval '1 hour'
          ) END AS ip_hourly_count,
          CASE WHEN ?::text IS NULL THEN NULL ELSE (
            SELECT MIN(created_at)
            FROM password_reset_rate_events
            WHERE key_type = 'ip'
              AND key_digest = ?
              AND created_at > clock_timestamp() - interval '1 hour'
          ) END AS oldest_ip_in_hour
        `,
        [
          emailDigest,
          emailDigest,
          emailDigest,
          ipDigest,
          ipDigest,
          ipDigest,
          ipDigest,
        ],
      );
      const row = result.rows[0];
      return {
        dbNow: new Date(row.db_now),
        latestEmailEventAt: row.latest_email_at
          ? new Date(row.latest_email_at)
          : null,
        emailHourlyCount: Number(row.email_hourly_count ?? 0),
        oldestEmailInHour: row.oldest_email_in_hour
          ? new Date(row.oldest_email_in_hour)
          : null,
        ipHourlyCount: Number(row.ip_hourly_count ?? 0),
        oldestIpInHour: row.oldest_ip_in_hour
          ? new Date(row.oldest_ip_in_hour)
          : null,
      };
    },

    /**
     * Persist one durable rolling-window event in `password_reset_rate_events` (`D-07`).
     * @param {import("knex").Knex.Transaction} trx
     * @param {{ keyType: "email" | "ip", keyDigest: string }} input
     */
    async recordResetRateEvent(trx, { keyType, keyDigest }) {
      await trx("password_reset_rate_events").insert({
        key_type: keyType,
        key_digest: keyDigest,
        created_at: trx.raw("clock_timestamp()"),
      });
    },

    /**
     * Insert a single-use 30-minute `password_reset` proof bound to live `session_version`
     * and verified email digest (`BR-110`, `D-09`).
     * @param {import("knex").Knex.Transaction} trx
     * @param {{
     *   userId: string,
     *   tokenHash: string,
     *   issuedSessionVersion: number,
     *   issuedEmailDigest: string,
     *   expiresAt: Date,
     * }} input
     */
    async insertPasswordResetToken(
      trx,
      { userId, tokenHash, issuedSessionVersion, issuedEmailDigest, expiresAt },
    ) {
      const [inserted] = await trx("account_tokens")
        .insert({
          user_id: userId,
          token_type: PASSWORD_RESET_TOKEN_TYPE,
          token_hash: tokenHash,
          issued_session_version: issuedSessionVersion,
          issued_email_digest: issuedEmailDigest,
          expires_at: expiresAt,
          created_at: trx.raw("clock_timestamp()"),
        })
        .returning("*");
      return inserted;
    },

    /**
     * Non-locking lookup of a `password_reset` proof joined with its owning user and DB `clock_timestamp()`.
     * @param {string} tokenHash
     * @returns {Promise<any>}
     */
    async findPasswordResetTokenWithUser(tokenHash) {
      const row = await db("account_tokens as t")
        .join("users as u", "u.id", "t.user_id")
        .select([
          "t.id",
          "t.user_id",
          "t.token_type",
          "t.issued_session_version",
          "t.issued_email_digest",
          "t.expires_at",
          "t.consumed_at",
          "t.revoked_at",
          db.raw("clock_timestamp() AS db_now"),
          "u.email",
          "u.full_name",
          "u.password_hash",
          "u.role_code",
          "u.email_verified_at",
          "u.session_version",
          "u.is_locked",
        ])
        .where({
          "t.token_hash": tokenHash,
          "t.token_type": PASSWORD_RESET_TOKEN_TYPE,
        })
        .first();
      return row ?? null;
    },

    /**
     * Lock a `password_reset` proof row by primary key inside an active transaction.
     * Always acquire after `findUserByIdForUpdate` to maintain consistent lock order.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} tokenId
     */
    async findPasswordResetTokenByIdForUpdate(trx, tokenId) {
      const row = await trx("account_tokens")
        .select([
          "id",
          "user_id",
          "token_type",
          "issued_session_version",
          "issued_email_digest",
          "expires_at",
          "consumed_at",
          "revoked_at",
        ])
        .where({
          id: tokenId,
          token_type: PASSWORD_RESET_TOKEN_TYPE,
        })
        .forUpdate()
        .first();
      return row ?? null;
    },

    /**
     * Mark a `password_reset` proof consumed atomically with `clock_timestamp()`.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} tokenId
     */
    async markPasswordResetTokenConsumed(trx, tokenId) {
      await trx("account_tokens")
        .where({ id: tokenId })
        .update({
          consumed_at: trx.raw("clock_timestamp()"),
        });
    },

    /**
     * Update bcrypt password hash and increment `session_version` atomically.
     * @param {import("knex").Knex.Transaction} trx
     * @param {{ userId: string, passwordHash: string }} input
     */
    async updatePasswordAndBumpSessionVersion(trx, { userId, passwordHash }) {
      await trx("users")
        .where({ id: userId })
        .update({
          password_hash: passwordHash,
          session_version: trx.raw("session_version + 1"),
          updated_at: trx.raw("clock_timestamp()"),
        });
    },

    /**
     * Revoke every active (unrevoked) refresh token across all families for a user (`SEC-02`, `BR-109`, `BR-110`).
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} userId
     * @param {"password_change" | "account_locked" | "role_or_scope_changed"} reason
     */
    async revokeAllActiveRefreshTokensForUser(trx, userId, reason) {
      await trx("refresh_tokens")
        .where({ user_id: userId })
        .whereNull("revoked_at")
        .update({
          revoked_at: trx.raw("clock_timestamp()"),
          revoked_reason: reason,
        });
    },

    /**
     * Revoke all outstanding `password_reset` proofs and supersede pending reset outbox deliveries for a user.
     * When `includeEmailChangeRequests` is true (committed `CRD-01`/`CRD-03` under `BR-109`/`BR-110`/`BR-111`),
     * also closes and scrubs pending `email_change_requests` rows and supersedes their pending confirmation outbox jobs.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} userId
     * @param {string} [excludeTokenId]
     * @param {{ includeEmailChangeRequests?: boolean }} [options]
     */
    async revokeOutstandingAccountProofs(
      trx,
      userId,
      excludeTokenId,
      { includeEmailChangeRequests = true } = {},
    ) {
      const query = trx("account_tokens")
        .where({
          user_id: userId,
          token_type: PASSWORD_RESET_TOKEN_TYPE,
        })
        .whereNull("consumed_at")
        .whereNull("revoked_at");

      if (excludeTokenId) {
        query.whereNot({ id: excludeTokenId });
      }

      await query.update({
        revoked_at: trx.raw("clock_timestamp()"),
      });

      const eventTypesToSupersede = includeEmailChangeRequests
        ? [
            PASSWORD_RESET_OUTBOX_EVENT_TYPE,
            EMAIL_CHANGE_CONFIRMATION_OUTBOX_EVENT_TYPE,
          ]
        : [PASSWORD_RESET_OUTBOX_EVENT_TYPE];

      if (includeEmailChangeRequests) {
        await trx("email_change_requests")
          .where({ user_id: userId, status: "pending" })
          .update({
            status: "revoked",
            proposed_email: null,
            current_proof_hash: null,
            proposed_proof_hash: null,
            closed_at: trx.raw("clock_timestamp()"),
          });
      }

      const pendingRows = await trx("core_outbox_events")
        .where({
          aggregate_id: userId,
          target_service: "notification",
          status: "pending",
        })
        .whereIn("event_type", eventTypesToSupersede)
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
     * Persist an encrypted transactional outbox event row (`AD-04`).
     * @param {import("knex").Knex.Transaction} trx
     * @param {{
     *   operationId: string,
     *   targetService: "notification" | "payment",
     *   eventType: string,
     *   aggregateId: string,
     *   payload: Record<string, any>,
     *   requestId: string,
     * }} input
     */
    async insertOutboxEvent(
      trx,
      { operationId, targetService, eventType, aggregateId, payload, requestId },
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
     * Find an already-executed operator Admin password reset command by `command_id` (`D-10`).
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} commandId
     */
    async findOperatorResetCommand(trx, commandId) {
      const row = await trx("operator_password_reset_commands")
        .select([
          "command_id",
          "user_id",
          "operator_id",
          "reason",
          "request_id",
          "executed_at",
        ])
        .where({ command_id: commandId })
        .first();
      return row ?? null;
    },

    /**
     * Record an audited operator-initiated Admin password reset command (`D-10`).
     * @param {import("knex").Knex.Transaction} trx
     * @param {{
     *   commandId: string,
     *   userId: string,
     *   operatorId: string,
     *   reason: string,
     *   requestId: string,
     * }} input
     */
    async insertOperatorResetCommand(
      trx,
      { commandId, userId, operatorId, reason, requestId },
    ) {
      const [inserted] = await trx("operator_password_reset_commands")
        .insert({
          command_id: commandId,
          user_id: userId,
          operator_id: operatorId,
          reason,
          request_id: requestId,
          executed_at: trx.raw("clock_timestamp()"),
        })
        .returning("*");
      return inserted;
    },

    /**
     * Purge terminated `password_reset` proofs and `password_reset_rate_events` aged > 24 hours (`D-11`).
     * Never deletes `email_verification` or `operational_invitation` tokens.
     */
    async purgeExpiredResetArtifacts() {
      const deletedResetTokens = await db("account_tokens")
        .where({ token_type: PASSWORD_RESET_TOKEN_TYPE })
        .whereRaw(
          "COALESCE(consumed_at, revoked_at, expires_at) <= clock_timestamp() - interval '24 hours'",
        )
        .del();
      const deletedRateEvents = await db("password_reset_rate_events")
        .whereRaw("created_at <= clock_timestamp() - interval '24 hours'")
        .del();
      return {
        deletedResetTokens: Number(deletedResetTokens ?? 0),
        deletedRateEvents: Number(deletedRateEvents ?? 0),
      };
    },
  };
}
