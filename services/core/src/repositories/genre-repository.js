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
     *   search?: {
     *     rawTrimmed: string,
     *     rawPattern: string,
     *     rawPrefixPattern: string,
     *     normalizedQuery: string,
     *     normalizedPattern: string,
     *     normalizedPrefixPattern: string,
     *     tsQueryText?: string,
     *     hasWildcardChars: boolean,
     *   },
     * }} params
     */
    async list({ page, pageSize, search }) {
      const applyFilters = (qb) => {
        if (!search) {
          return;
        }
        if (search.hasWildcardChars || !search.tsQueryText) {
          qb.whereRaw(
            "(name ILIKE ? ESCAPE '\\' OR search_text LIKE ? ESCAPE '\\')",
            [search.rawPattern, search.normalizedPattern],
          );
          return;
        }
        qb.whereRaw(
          "(search_text LIKE ? ESCAPE '\\' OR name ILIKE ? ESCAPE '\\' OR to_tsvector('simple', search_text) @@ to_tsquery('simple', ?))",
          [search.normalizedPattern, search.rawPattern, search.tsQueryText],
        );
      };

      const listQuery = db("genres").select("id", "name").modify(applyFilters);

      if (search) {
        const tsExpr = search.tsQueryText
          ? "COALESCE(ts_rank_cd(to_tsvector('simple', search_text), to_tsquery('simple', ?)), 0) * 40"
          : "0";
        const rankBindings = [
          search.rawTrimmed,
          search.normalizedQuery,
          search.rawPrefixPattern,
          search.normalizedPrefixPattern,
          ...(search.tsQueryText ? [search.tsQueryText] : []),
          search.normalizedPattern,
        ];
        listQuery.orderByRaw(
          `(
            CASE WHEN LOWER(name) = LOWER(?) THEN 120 ELSE 0 END +
            CASE WHEN search_text = ? THEN 100 ELSE 0 END +
            CASE WHEN name ILIKE ? ESCAPE '\\' THEN 80 ELSE 0 END +
            CASE WHEN search_text LIKE ? ESCAPE '\\' THEN 60 ELSE 0 END +
            ${tsExpr} +
            CASE WHEN search_text LIKE ? ESCAPE '\\' THEN 20 ELSE 0 END
          ) DESC, name ASC, id ASC`,
          rankBindings,
        );
      } else {
        listQuery.orderBy([
          { column: "name", order: "asc" },
          { column: "id", order: "asc" },
        ]);
      }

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
