const USER_OAUTH_COLUMNS = [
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
 * Repository for Google OAuth identities and single-use PKCE flow persistence (`EXT-04`, `BR-104`).
 * @param {import("knex").Knex} db
 */
export function createGoogleOAuthRepository(db) {
  return {
    /**
     * Fetch PostgreSQL authoritative `clock_timestamp()` inside a transaction.
     * @param {import("knex").Knex.Transaction} trx
     * @returns {Promise<Date>}
     */
    async getDbNow(trx) {
      const result = await trx.raw("SELECT clock_timestamp() AS now");
      return new Date(result.rows[0].now);
    },

    /**
     * Insert a 10-minute single-use `oauth_flows` row (`sign_in` or `link`).
     * @param {import("knex").Knex | import("knex").Knex.Transaction} conn
     * @param {{
     *   id: string,
     *   stateHash: string,
     *   browserBindingHash: string,
     *   nonceHash: string,
     *   pkceVerifierCiphertext: Buffer,
     *   purpose: "sign_in" | "link",
     *   targetUserId?: string | null,
     *   refreshFamilyId?: string | null,
     *   sessionVersion?: number | null,
     * }} flow
     */
    async insertOAuthFlow(conn, flow) {
      const [inserted] = await conn("oauth_flows")
        .insert({
          id: flow.id,
          state_hash: flow.stateHash,
          browser_binding_hash: flow.browserBindingHash,
          nonce_hash: flow.nonceHash,
          pkce_verifier_ciphertext: flow.pkceVerifierCiphertext,
          purpose: flow.purpose,
          target_user_id: flow.targetUserId ?? null,
          refresh_family_id: flow.refreshFamilyId ?? null,
          session_version: flow.sessionVersion ?? null,
          expires_at: conn.raw("clock_timestamp() + interval '10 minutes'"),
        })
        .returning("*");
      return inserted;
    },

    /**
     * Lock an `oauth_flows` row by `state_hash` (`SELECT ... FOR UPDATE`).
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} stateHash
     */
    async findOAuthFlowByStateHashForUpdate(trx, stateHash) {
      const row = await trx("oauth_flows")
        .select("*")
        .where({ state_hash: stateHash })
        .forUpdate()
        .first();
      return row ?? null;
    },

    /**
     * Atomically mark an `oauth_flows` row consumed and scrub its PKCE ciphertext.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} flowId
     */
    async markOAuthFlowConsumedAndScrub(trx, flowId) {
      await trx("oauth_flows")
        .where({ id: flowId })
        .update({
          consumed_at: trx.raw("clock_timestamp()"),
          pkce_verifier_ciphertext: null,
        });
    },

    /**
     * Scrub the PKCE ciphertext of an expired unconsumed flow without marking it consumed.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} flowId
     */
    async scrubOAuthFlowCiphertext(trx, flowId) {
      await trx("oauth_flows")
        .where({ id: flowId })
        .whereNotNull("pkce_verifier_ciphertext")
        .update({ pkce_verifier_ciphertext: null });
    },

    /**
     * Look up an existing OAuth identity by `(provider, provider_subject)`.
     * @param {import("knex").Knex | import("knex").Knex.Transaction} conn
     * @param {"google"} provider
     * @param {string} providerSubject
     */
    async findIdentityByProviderSubject(conn, provider, providerSubject) {
      const row = await conn("oauth_identities")
        .select(["id", "user_id", "provider", "provider_subject", "verified_email", "created_at"])
        .where({ provider, provider_subject: providerSubject })
        .first();
      return row ?? null;
    },

    /**
     * Look up an existing OAuth identity by `(user_id, provider)`.
     * @param {import("knex").Knex | import("knex").Knex.Transaction} conn
     * @param {string} userId
     * @param {"google"} provider
     */
    async findIdentityByUserAndProvider(conn, userId, provider) {
      const row = await conn("oauth_identities")
        .select(["id", "user_id", "provider", "verified_email", "created_at"])
        .where({ user_id: userId, provider })
        .first();
      return row ?? null;
    },

    /**
     * Insert a new `oauth_identities` row under unique constraints `uq_oauth_provider_sub`
     * and `uq_oauth_user_provider`.
     * @param {import("knex").Knex.Transaction} trx
     * @param {{ userId: string, provider: "google", providerSubject: string, verifiedEmail: string }} input
     */
    async insertIdentity(trx, { userId, provider, providerSubject, verifiedEmail }) {
      const [row] = await trx("oauth_identities")
        .insert({
          user_id: userId,
          provider,
          provider_subject: providerSubject,
          verified_email: verifiedEmail,
        })
        .returning(["id", "user_id", "provider", "created_at"]);
      return row;
    },

    /**
     * Non-locking read of a user row by primary key (used before bcrypt check on OAU-02).
     * @param {import("knex").Knex | import("knex").Knex.Transaction} conn
     * @param {string} userId
     */
    async findUserById(conn, userId) {
      const row = await conn("users")
        .select(USER_OAUTH_COLUMNS)
        .where({ id: userId })
        .first();
      return row ?? null;
    },

    /**
     * Lock a user row by primary key inside a transaction.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} userId
     */
    async findUserByIdForUpdate(trx, userId) {
      const row = await trx("users")
        .select(USER_OAUTH_COLUMNS)
        .where({ id: userId })
        .forUpdate()
        .first();
      return row ?? null;
    },

    /**
     * Look up a user by normalized email.
     * @param {import("knex").Knex | import("knex").Knex.Transaction} conn
     * @param {string} normalizedEmail
     */
    async findUserByEmail(conn, normalizedEmail) {
      const row = await conn("users")
        .select(USER_OAUTH_COLUMNS)
        .where({ email: normalizedEmail })
        .first();
      return row ?? null;
    },

    /**
     * Create a verified Google-only Customer account (`password_hash = NULL`).
     * @param {import("knex").Knex.Transaction} trx
     * @param {{ email: string, fullName: string }} input
     */
    async insertGoogleOnlyCustomer(trx, { email, fullName }) {
      const [row] = await trx("users")
        .insert({
          email,
          full_name: fullName,
          password_hash: null,
          role_code: "customer",
          cinema_cluster_id: null,
          email_verified_at: trx.raw("clock_timestamp()"),
        })
        .returning(USER_OAUTH_COLUMNS);
      return row;
    },

    /**
     * Scrub encrypted PKCE verifiers on expired/consumed flows and delete flows aged > 24 hours
     * (`doc/database-design.md §2.2`, `doc/system-architecture.md §5.4`).
     */
    async purgeExpiredOauthFlows() {
      const scrubbedOauthFlows = await db("oauth_flows")
        .whereNotNull("pkce_verifier_ciphertext")
        .whereRaw("(expires_at <= clock_timestamp() OR consumed_at IS NOT NULL)")
        .update({ pkce_verifier_ciphertext: null });

      const deletedOauthFlows = await db("oauth_flows")
        .whereRaw(
          "COALESCE(consumed_at, expires_at) <= clock_timestamp() - interval '24 hours'",
        )
        .del();

      return {
        scrubbedOauthFlows: Number(scrubbedOauthFlows ?? 0),
        deletedOauthFlows: Number(deletedOauthFlows ?? 0),
      };
    },
  };
}
