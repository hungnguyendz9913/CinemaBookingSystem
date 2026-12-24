import {
  ROLES,
  S2S_CONTRACTS,
} from "@cinema-booking-system/shared/contracts";
import { scrubOutboxPayload } from "../services/payload-crypto.js";

const EMAIL_VERIFICATION_TOKEN_TYPE = "email_verification";

/**
 * Repository for registration, verification proofs, and transactional outbox operations.
 * Uses only existing tables/columns from doc/database-design.md §§2.2, 2.5.
 * @param {import("knex").Knex} db
 */
export function createRegistrationRepository(db) {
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
     * Lock an existing user by normalized email for update.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} email
     */
    async findUserByEmailForUpdate(trx, email) {
      const row = await trx("users").where({ email }).forUpdate().first();
      return row ?? null;
    },

    /**
     * Lock an existing user by id for update.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} userId
     */
    async findUserByIdForUpdate(trx, userId) {
      const row = await trx("users").where({ id: userId }).forUpdate().first();
      return row ?? null;
    },

    /**
     * Atomically lock an existing user or create a new unverified Customer safely under concurrency.
     * @param {import("knex").Knex.Transaction} trx
     * @param {{ email: string, fullName: string }} input
     * @returns {Promise<{ user: any, created: boolean }>}
     */
    async findOrCreateUnverifiedCustomerForUpdate(trx, { email, fullName }) {
      const existing = await this.findUserByEmailForUpdate(trx, email);
      if (existing) {
        return { user: existing, created: false };
      }

      const inserted = await trx("users")
        .insert({
          email,
          full_name: fullName,
          role_code: ROLES.CUSTOMER,
          cinema_cluster_id: null,
          password_hash: null,
          email_verified_at: null,
        })
        .onConflict("email")
        .ignore()
        .returning("*");

      if (inserted.length > 0) {
        // Lock the newly inserted row within this transaction for uniform serialization
        const lockedNew = await this.findUserByIdForUpdate(trx, inserted[0].id);
        return { user: lockedNew ?? inserted[0], created: true };
      }

      const raced = await this.findUserByEmailForUpdate(trx, email);
      return { user: raced, created: false };
    },

    /**
     * Read rolling 1-hour verification issuance stats using (user_id, token_type, created_at) index.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} userId
     */
    async getRecentVerificationStats(trx, userId, tokenType = EMAIL_VERIFICATION_TOKEN_TYPE) {
      const result = await trx.raw(
        `
        SELECT
          COUNT(*)::int AS hourly_count,
          MAX(created_at) AS latest_created_at,
          MIN(created_at) AS oldest_in_hour,
          clock_timestamp() AS db_now
        FROM account_tokens
        WHERE user_id = ?
          AND token_type = ?
          AND created_at > clock_timestamp() - interval '1 hour'
        `,
        [userId, tokenType],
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
     * Revoke all active unused email_verification tokens for a user.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} userId
     * @param {string} [excludeTokenId]
     */
    async revokeUnusedVerificationTokens(trx, userId, excludeTokenId, tokenType = EMAIL_VERIFICATION_TOKEN_TYPE) {
      const query = trx("account_tokens")
        .where({
          user_id: userId,
          token_type: tokenType,
        })
        .whereNull("consumed_at")
        .whereNull("revoked_at");

      if (excludeTokenId) {
        query.whereNot({ id: excludeTokenId });
      }

      await query.update({
        revoked_at: trx.raw("clock_timestamp()"),
      });
    },

    /**
     * Atomically cancel and scrub prior pending email verification outbox jobs for a user.
     * Uses existing enum status='failed_terminal' + last_error='superseded' per design.md §5.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} userId
     * @param {string} [eventType]
     */
    async supersedePendingVerificationOutbox(trx, userId, eventType = S2S_CONTRACTS.EMAIL_VERIFICATION_EVENT_TYPE) {
      const pendingRows = await trx("core_outbox_events")
        .where({
          aggregate_id: userId,
          target_service: "notification",
          event_type: eventType,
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
     * Insert a new email verification proof digest row.
     * @param {import("knex").Knex.Transaction} trx
     * @param {{ userId: string, tokenHash: string, expiresAt: Date, tokenType?: string }} input
     */
    async insertVerificationToken(trx, { userId, tokenHash, expiresAt, tokenType = EMAIL_VERIFICATION_TOKEN_TYPE }) {
      const [inserted] = await trx("account_tokens")
        .insert({
          user_id: userId,
          token_type: tokenType,
          token_hash: tokenHash,
          expires_at: expiresAt,
          created_at: trx.raw("clock_timestamp()"),
        })
        .returning("*");
      return inserted;
    },

    /**
     * Insert an encrypted transactional outbox event row.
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
     * Non-locking lookup of a verification token and its owning user (with DB clock_timestamp).
     * @param {string} tokenHash
     */
    async findVerificationTokenWithUser(tokenHash) {
      const result = await db.raw(
        `
        SELECT
          t.id AS token_id,
          t.user_id,
          t.token_type,
          t.expires_at,
          t.consumed_at,
          t.revoked_at,
          u.email,
          u.full_name,
          u.role_code,
          u.email_verified_at,
          u.is_locked,
          clock_timestamp() AS db_now
        FROM account_tokens t
        INNER JOIN users u ON u.id = t.user_id
        WHERE t.token_hash = ?
          AND t.token_type IN ('email_verification', 'operational_invitation')
        LIMIT 1
        `,
        [tokenHash],
      );
      return result.rows[0] ?? null;
    },

    /**
     * Lock a specific account_tokens row for update inside a user-locked transaction.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} tokenId
     */
    async findTokenByIdForUpdate(trx, tokenId) {
      const row = await trx("account_tokens")
        .where({ id: tokenId }).whereIn("token_type", [EMAIL_VERIFICATION_TOKEN_TYPE, "operational_invitation"])
        .forUpdate()
        .first();
      return row ?? null;
    },

    /**
     * Atomically consume the verification proof, store bcrypt password hash, and mark email verified.
     * @param {import("knex").Knex.Transaction} trx
     * @param {{ tokenId: string, userId: string, passwordHash: string, tokenType?: string }} input
     */
    async consumeTokenAndActivateUser(trx, { tokenId, userId, passwordHash, tokenType = EMAIL_VERIFICATION_TOKEN_TYPE }) {
      await trx("account_tokens")
        .where({ id: tokenId })
        .update({
          consumed_at: trx.raw("clock_timestamp()"),
        });

      await this.revokeUnusedVerificationTokens(trx, userId, tokenId, tokenType);

      await trx("users")
        .where({ id: userId })
        .update({
          password_hash: passwordHash,
          email_verified_at: trx.raw("clock_timestamp()"),
          updated_at: trx.raw("clock_timestamp()"),
        });

      await this.supersedePendingVerificationOutbox(trx, userId, tokenType === "operational_invitation"
        ? S2S_CONTRACTS.OPERATIONAL_INVITATION_EVENT_TYPE : S2S_CONTRACTS.EMAIL_VERIFICATION_EVENT_TYPE);
    },
  };
}
