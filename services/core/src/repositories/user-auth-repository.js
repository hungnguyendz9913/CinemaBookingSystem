/**
 * Minimal PK user auth state repository for live session validation per BR-101.
 * @param {import("knex").Knex} db
 */
export function createUserAuthRepository(db) {
  return {
    /**
     * Fetch live session/lock/role/cluster state by primary key (< 1 ms PK index lookup).
     * @param {string} userId
     */
    async findAuthStateById(userId) {
      return db("users")
        .select(
          "id",
          "email",
          "full_name",
          "role_code",
          "cinema_cluster_id",
          "email_verified_at",
          "session_version",
          "is_locked",
        )
        .where({ id: userId })
        .first();
    },
  };
}
