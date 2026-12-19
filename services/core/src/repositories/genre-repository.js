/**
 * Knex repository for `genres` (`ADM-11`, `ADM-12`, `BR-105`, `M-03`).
 * @param {import("knex").Knex} db
 */
export function createGenreRepository(db) {
  return {
    /**
     * List genres sorted by `name ASC, id ASC` with optional escaped `ILIKE` pattern.
     * @param {{ page: number, pageSize: number, qPattern?: string }} params
     */
    async list({ page, pageSize, qPattern }) {
      const applyFilters = (qb) => {
        if (qPattern) {
          qb.whereRaw("name ILIKE ? ESCAPE '\\'", [qPattern]);
        }
      };

      const [items, countRow] = await Promise.all([
        db("genres")
          .select("id", "name")
          .modify(applyFilters)
          .orderBy([
            { column: "name", order: "asc" },
            { column: "id", order: "asc" },
          ])
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        db("genres")
          .modify(applyFilters)
          .count("* as count")
          .first(),
      ]);

      return {
        items,
        totalItems: Number(countRow?.count ?? 0),
      };
    },

    /**
     * Insert a new genre row preserving display casing; PostgreSQL `uq_genres_lower_name` enforces uniqueness.
     * @param {string} name
     */
    async create(name) {
      const [row] = await db("genres")
        .insert({ name })
        .returning(["id", "name"]);
      return row;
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
