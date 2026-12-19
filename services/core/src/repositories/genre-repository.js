import {
  applyCatalogSearchFilter,
  applyCatalogSearchOrdering,
} from "./catalog-search-sql.js";

/**
 * Knex repository for `genres` (`ADM-11`, `ADM-12`, `BR-105`, `M-03`).
 * @param {import("knex").Knex} db
 */
export function createGenreRepository(db) {
  return {
    /**
     * List genres with accent-insensitive Full-Text Search & relevance ranking when `search` is given,
     * falling back to `name ASC, id ASC` otherwise.
     * @param {{
     *   page: number,
     *   pageSize: number,
     *   search?: import("./catalog-search-sql.js").CatalogSearchParams,
     * }} params
     */
    async list({ page, pageSize, search }) {
      const applyFilters = (qb) => {
        applyCatalogSearchFilter(qb, { column: "name", search });
      };

      const listQuery = db("genres").select("id", "name").modify(applyFilters);
      applyCatalogSearchOrdering(listQuery, {
        column: "name",
        tieBreakers: [
          { column: "name", order: "asc" },
          { column: "id", order: "asc" },
        ],
        search,
      });

      const [items, countRow] = await Promise.all([
        listQuery.limit(pageSize).offset((page - 1) * pageSize),
        db("genres").modify(applyFilters).count("* as count").first(),
      ]);

      return {
        items,
        totalItems: Number(countRow?.count ?? 0),
      };
    },

    /**
     * Insert a new genre row preserving normalized name; PostgreSQL `uq_genres_lower_name` enforces uniqueness.
     * @param {string} name
     */
    async create(name) {
      const [row] = await db("genres")
        .insert({ name })
        .returning(["id", "name"]);
      return row;
    },

    /**
     * Rename an existing genre row; returns `null` when `id` does not exist.
     * @param {string} id
     * @param {string} name
     */
    async updateName(id, name) {
      const [row] = await db("genres")
        .where({ id })
        .update({ name })
        .returning(["id", "name"]);
      return row ?? null;
    },

    /**
     * Return existing genre UUIDs from the given list.
     * @param {string[]} ids
     * @param {import("knex").Knex | import("knex").Knex.Transaction} [trx]
     * @returns {Promise<string[]>}
     */
    async findExistingIds(ids, trx = db) {
      if (ids.length === 0) return [];
      const rows = await trx("genres").whereIn("id", ids).select("id");
      return rows.map((row) => row.id);
    },
  };
}
