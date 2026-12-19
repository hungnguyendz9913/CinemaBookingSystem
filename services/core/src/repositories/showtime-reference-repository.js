/**
 * Repository port for checking live showtime references against a movie (`BR-106`, `M-01`).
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
      const row = await trx("showtimes")
        .where({ movie_id: movieId })
        .whereIn("status", ["on_sale", "started"])
        .count("* as count")
        .first();
      return Number(row?.count ?? 0);
    },
  };
}
