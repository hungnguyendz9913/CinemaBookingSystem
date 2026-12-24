/**
 * Batch-load ordered genres for a list of movie IDs in one query (zero N+1 per PERF-01).
 * @param {import("knex").Knex | import("knex").Knex.Transaction} executor
 * @param {string[]} movieIds
 * @returns {Promise<Map<string, Array<{ id: string, name: string }>>>}
 */
export async function loadGenresByMovieIds(executor, movieIds) {
  const map = new Map();
  for (const id of movieIds) {
    map.set(id, []);
  }
  if (movieIds.length === 0) {
    return map;
  }

  const rows = await executor("movie_genres as mg")
    .join("genres as g", "g.id", "mg.genre_id")
    .whereIn("mg.movie_id", movieIds)
    .select("mg.movie_id as movieId", "g.id as id", "g.name as name")
    .orderBy([
      { column: "g.name", order: "asc" },
      { column: "g.id", order: "asc" },
    ]);

  for (const row of rows) {
    const list = map.get(row.movieId);
    if (list) {
      list.push({ id: row.id, name: row.name });
    }
  }
  return map;
}
