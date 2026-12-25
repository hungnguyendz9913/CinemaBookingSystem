const USER_AUTH_COLUMNS = [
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
 * Repository for session authentication, single-use refresh token rotation, and family revocation.
 * Strictly uses `users` and `refresh_tokens` from `doc/database-design.md §2.2`.
 * @param {import("knex").Knex} db
 */
export function createSessionRepository(db) {
  return {
    /**
     * Find a user by normalized email for credential verification.
     * @param {string} email
     */
    async findUserByEmail(email) {
      const row = await db("users")
        .select(USER_AUTH_COLUMNS)
        .where({ email })
        .first();
      return row ?? null;
    },

    /**
     * Read live user account state inside a transaction (BR-101).
     * @param {import("knex").Knex | import("knex").Knex.Transaction} conn
     * @param {string} userId
     * @param {boolean} [lock]
     */
    async findUserById(conn, userId, lock = false) {
      const query = conn("users").select(USER_AUTH_COLUMNS).where({ id: userId });
      if (lock) query.forNoKeyUpdate();
      const row = await query.first();
      return row ?? null;
    },

    /**
     * Insert a newly issued or rotated refresh token hash bound to a family_id with 7-day sliding TTL.
     * @param {import("knex").Knex | import("knex").Knex.Transaction} conn
     * @param {{ userId: string, familyId: string, tokenHash: string }} input
     */
    async insertRefreshToken(conn, { userId, familyId, tokenHash }) {
      const [inserted] = await conn("refresh_tokens")
        .insert({
          user_id: userId,
          family_id: familyId,
          token_hash: tokenHash,
          expires_at: conn.raw("clock_timestamp() + interval '7 days'"),
        })
        .returning("*");
      return inserted;
    },

    /**
     * Lookup a refresh token row by its HMAC-SHA256 digest.
     * @param {import("knex").Knex | import("knex").Knex.Transaction} conn
     * @param {string} tokenHash
     */
    async findRefreshTokenByHash(conn, tokenHash) {
      const row = await conn("refresh_tokens")
        .where({ token_hash: tokenHash })
        .first();
      return row ?? null;
    },

    /**
     * Read a refresh token row by id along with authoritative PostgreSQL clock_timestamp().
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} tokenId
     */
    async findRefreshTokenById(trx, tokenId) {
      const result = await trx.raw(
        `
        SELECT *, clock_timestamp() AS db_now
        FROM refresh_tokens
        WHERE id = ?
        LIMIT 1
        `,
        [tokenId],
      );
      return result.rows[0] ?? null;
    },

    /**
     * Acquire a transaction-scoped PostgreSQL advisory lock keyed by refresh token `family_id`
     * so token rotation and family-wide revocation serialize without leaving active tokens in a revoked family.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} familyId
     */
    async lockRefreshFamily(trx, familyId) {
      await trx.raw(
        "SELECT pg_advisory_xact_lock(hashtextextended('refresh_family:' || ?::text, 0))",
        [familyId],
      );
    },

    /**
     * Check whether any refresh token in the family has already been revoked.
     * Call while holding `lockRefreshFamily(trx, familyId)`.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} familyId
     * @returns {Promise<boolean>}
     */
    async hasRevokedTokenInFamily(trx, familyId) {
      const row = await trx("refresh_tokens")
        .select("id")
        .where({ family_id: familyId })
        .whereNotNull("revoked_at")
        .first();
      return Boolean(row);
    },

    /**
     * Atomically mark an active, unused, unrevoked, non-expired refresh token as used (no grace window).
     * Returns the updated row when this caller wins, or `null` when already used, revoked, or expired.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} tokenId
     */
    async consumeRefreshTokenAtomically(trx, tokenId) {
      const result = await trx.raw(
        `
        UPDATE refresh_tokens
        SET used_at = clock_timestamp()
        WHERE id = ?
          AND used_at IS NULL
          AND revoked_at IS NULL
          AND expires_at > clock_timestamp()
        RETURNING *
        `,
        [tokenId],
      );
      return result.rows[0] ?? null;
    },

    /**
     * Revoke every unrevoked token in a refresh token family with a canonical reason.
     * @param {import("knex").Knex | import("knex").Knex.Transaction} conn
     * @param {string} familyId
     * @param {"logout" | "reuse_detected" | "password_change" | "account_locked" | "role_or_scope_changed"} reason
     */
    async revokeRefreshFamily(conn, familyId, reason) {
      await conn("refresh_tokens")
        .where({ family_id: familyId })
        .whereNull("revoked_at")
        .update({
          revoked_at: conn.raw("clock_timestamp()"),
          revoked_reason: reason,
        });
    },
  };
}
