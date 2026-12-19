/**
 * Repository port for checking live showtime references against a movie (`BR-106`, `M-01`).
 * `showtimes` migration is owned by Venue/Showtime issues (`DB-REV-02`); until that migration
 * merges, Core checks `to_regclass('showtimes')` safely inside the transaction and returns `0`
 * when `showtimes` does not yet exist, while live DB `409 CATALOG_IN_USE` integration tests
 * remain blocked under `M-01`.
 *
 * @param {import("knex").Knex} db
 */
export function createShowtimeReferenceRepository(db) {
  return {
    /**
     * Count `on_sale` or `started` showtimes referencing `movieId` within the caller's transaction.
     * @param {import("knex").Knex.Transaction | import("knex").Knex} trx
     * @param {string} movieId
     * @returns {Promise<number>}
     */
    async countLiveForMovie(trx = db, movieId) {
      const regResult = await trx.raw("SELECT to_regclass('showtimes') AS rel");
      if (!regResult?.rows?.[0]?.rel) {
        return 0;
      }

      const row = await trx("showtimes")
        .where({ movie_id: movieId })
        .whereIn("status", ["on_sale", "started"])
        .count("* as count")
        .first();
      return Number(row?.count ?? 0);
    },
  };
}
