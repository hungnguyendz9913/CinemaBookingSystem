/**
 * Knex repository for `movies` and `movie_genres` (`ADM-13`–`ADM-16`, `PERF-01`).
 * @param {import("knex").Knex} db
 */
export function createMovieRepository(db) {
  /**
   * Batch-load ordered genres for a set of movie IDs in one query (zero N+1 per PERF-01).
   * @param {import("knex").Knex | import("knex").Knex.Transaction} executor
   * @param {string[]} movieIds
   * @returns {Promise<Map<string, Array<{ id: string, name: string }>>>}
   */
  async function loadGenresByMovieIds(executor, movieIds) {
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

  return {
    /**
     * Execute work inside a single Core PostgreSQL transaction.
     * @template T
     * @param {(trx: import("knex").Knex.Transaction) => Promise<T>} fn
     * @returns {Promise<T>}
     */
    withTransaction(fn) {
      return db.transaction(fn);
    },

    /**
     * List movies sorted by `title ASC, id ASC` with optional filters and batched genres.
     * @param {{ page: number, pageSize: number, qPattern?: string, genreId?: string, isActive?: boolean }} params
     */
    async list({ page, pageSize, qPattern, genreId, isActive }) {
      const applyFilters = (qb) => {
        if (qPattern) {
          qb.whereRaw("movies.title ILIKE ? ESCAPE '\\'", [qPattern]);
        }
        if (typeof isActive === "boolean") {
          qb.where("movies.is_active", isActive);
        }
        if (genreId) {
          qb.whereExists(function whereGenreExists() {
            this.select(1)
              .from("movie_genres as mg")
              .whereRaw("mg.movie_id = movies.id")
              .andWhere("mg.genre_id", genreId);
          });
        }
      };

      const [rows, countRow] = await Promise.all([
        db("movies")
          .select(
            "id",
            "title",
            "description",
            "duration_minutes",
            "poster_url",
            "is_active",
          )
          .modify(applyFilters)
          .orderBy([
            { column: "title", order: "asc" },
            { column: "id", order: "asc" },
          ])
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        db("movies")
          .modify(applyFilters)
          .count("* as count")
          .first(),
      ]);

      const genresMap = await loadGenresByMovieIds(
        db,
        rows.map((row) => row.id),
      );
      const items = rows.map((row) => ({
        ...row,
        genres: genresMap.get(row.id) ?? [],
      }));

      return {
        items,
        totalItems: Number(countRow?.count ?? 0),
      };
    },

    /**
     * Find a single movie by ID with its assigned genres.
     * @param {string} movieId
     * @param {import("knex").Knex | import("knex").Knex.Transaction} [trx]
     */
    async findById(movieId, trx = db) {
      const row = await trx("movies")
        .where({ id: movieId })
        .select(
          "id",
          "title",
          "description",
          "duration_minutes",
          "poster_url",
          "is_active",
        )
        .first();
      if (!row) {
        return null;
      }
      const genresMap = await loadGenresByMovieIds(trx, [row.id]);
      return {
        ...row,
        genres: genresMap.get(row.id) ?? [],
      };
    },

    /**
     * Lock a movie row for update inside a transaction (`system-architecture.md §4.3`).
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} movieId
     */
    async lockById(trx, movieId) {
      const row = await trx("movies")
        .where({ id: movieId })
        .forUpdate()
        .select(
          "id",
          "title",
          "description",
          "duration_minutes",
          "poster_url",
          "is_active",
        )
        .first();
      return row ?? null;
    },

    /**
     * Insert a movie row inside a transaction.
     * @param {import("knex").Knex.Transaction} trx
     * @param {{ title: string, description: string, duration_minutes: number, poster_url: string | null }} row
     */
    async insert(trx, row) {
      const [inserted] = await trx("movies")
        .insert(row)
        .returning([
          "id",
          "title",
          "description",
          "duration_minutes",
          "poster_url",
          "is_active",
        ]);
      return inserted;
    },

    /**
     * Update patched movie fields and refresh `updated_at` inside a transaction.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} movieId
     * @param {Record<string, unknown>} patch
     */
    async update(trx, movieId, patch) {
      const [updated] = await trx("movies")
        .where({ id: movieId })
        .update({
          ...patch,
          updated_at: trx.fn.now(),
        })
        .returning([
          "id",
          "title",
          "description",
          "duration_minutes",
          "poster_url",
          "is_active",
        ]);
      return updated ?? null;
    },

    /**
     * Replace all genre associations for a movie atomically inside a transaction.
     * @param {import("knex").Knex.Transaction} trx
     * @param {string} movieId
     * @param {string[]} genreIds
     */
    async replaceGenres(trx, movieId, genreIds) {
      await trx("movie_genres").where({ movie_id: movieId }).del();
      if (genreIds.length > 0) {
        await trx("movie_genres").insert(
          genreIds.map((genreId) => ({
            movie_id: movieId,
            genre_id: genreId,
          })),
        );
      }
    },
  };
}
