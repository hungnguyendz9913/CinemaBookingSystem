import {
  applyCatalogSearchFilter,
  applyCatalogSearchOrdering,
} from "./catalog-search-sql.js";
import { loadGenresByMovieIds } from "./movie-genres-loader.js";

/**
 * Knex repository for `movies` and `movie_genres` (`ADM-13`–`ADM-16`, `PERF-01`).
 * @param {import("knex").Knex} db
 */
export function createMovieRepository(db) {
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
     * List movies with accent-insensitive FTS & relevance ranking when `search` is given,
     * falling back to `title ASC, id ASC` otherwise, plus optional filters and batched genres.
     * @param {{
     *   page: number,
     *   pageSize: number,
     *   search?: import("./catalog-search-sql.js").CatalogSearchParams,
     *   genreId?: string,
     *   isActive?: boolean,
     * }} params
     */
    async list({ page, pageSize, search, genreId, isActive }) {
      const applyFilters = (qb) => {
        applyCatalogSearchFilter(qb, {
          column: "movies.title",
          searchTextColumn: "movies.search_text",
          search,
        });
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

      const listQuery = db("movies")
        .select(
          "id",
          "title",
          "description",
          "duration_minutes",
          "poster_url",
          "is_active",
        )
        .modify(applyFilters);
      applyCatalogSearchOrdering(listQuery, {
        column: "movies.title",
        searchTextColumn: "movies.search_text",
        tieBreakers: [
          { column: "movies.title", order: "asc" },
          { column: "movies.id", order: "asc" },
        ],
        search,
      });

      const [rows, countRow] = await Promise.all([
        listQuery.limit(pageSize).offset((page - 1) * pageSize),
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
