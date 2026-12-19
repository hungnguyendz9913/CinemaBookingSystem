/**
 * @typedef {{
 *   rawTrimmed: string,
 *   rawPattern: string,
 *   rawPrefixPattern: string,
 *   normalizedQuery: string,
 *   normalizedPattern: string,
 *   normalizedPrefixPattern: string,
 *   tsQueryText?: string,
 *   hasWildcardChars: boolean,
 * }} CatalogSearchParams
 */

/**
 * Apply accent-insensitive Full-Text Search & substring filtering to a Knex query builder.
 * @param {import("knex").Knex.QueryBuilder} qb
 * @param {{
 *   column: string,
 *   searchTextColumn?: string,
 *   search?: CatalogSearchParams,
 * }} options
 */
export function applyCatalogSearchFilter(
  qb,
  { column, searchTextColumn = "search_text", search },
) {
  if (!search) {
    return;
  }
  if (search.hasWildcardChars || !search.tsQueryText) {
    qb.whereRaw(
      `(${column} ILIKE ? ESCAPE '\\' OR ${searchTextColumn} LIKE ? ESCAPE '\\')`,
      [search.rawPattern, search.normalizedPattern],
    );
    return;
  }
  qb.whereRaw(
    `(${searchTextColumn} LIKE ? ESCAPE '\\' OR ${column} ILIKE ? ESCAPE '\\' OR to_tsvector('simple', ${searchTextColumn}) @@ to_tsquery('simple', ?))`,
    [search.normalizedPattern, search.rawPattern, search.tsQueryText],
  );
}

/**
 * Order catalog results by relevance score when `search` is present,
 * falling back to deterministic tie-breakers otherwise.
 * @param {import("knex").Knex.QueryBuilder} qb
 * @param {{
 *   column: string,
 *   searchTextColumn?: string,
 *   tieBreakers: Array<{ column: string, order: "asc" | "desc" }>,
 *   search?: CatalogSearchParams,
 * }} options
 */
export function applyCatalogSearchOrdering(
  qb,
  { column, searchTextColumn = "search_text", tieBreakers, search },
) {
  if (!search) {
    qb.orderBy(tieBreakers);
    return;
  }

  const tsExpr = search.tsQueryText
    ? `COALESCE(ts_rank_cd(to_tsvector('simple', ${searchTextColumn}), to_tsquery('simple', ?)), 0) * 40`
    : "0";
  const rankBindings = [
    search.rawTrimmed,
    search.normalizedQuery,
    search.rawPrefixPattern,
    search.normalizedPrefixPattern,
    ...(search.tsQueryText ? [search.tsQueryText] : []),
    search.normalizedPattern,
  ];
  const tieBreakerSql = tieBreakers
    .map((item) => `${item.column} ${item.order.toUpperCase()}`)
    .join(", ");

  qb.orderByRaw(
    `(
      CASE WHEN LOWER(${column}) = LOWER(?) THEN 120 ELSE 0 END +
      CASE WHEN ${searchTextColumn} = ? THEN 100 ELSE 0 END +
      CASE WHEN ${column} ILIKE ? ESCAPE '\\' THEN 80 ELSE 0 END +
      CASE WHEN ${searchTextColumn} LIKE ? ESCAPE '\\' THEN 60 ELSE 0 END +
      ${tsExpr} +
      CASE WHEN ${searchTextColumn} LIKE ? ESCAPE '\\' THEN 20 ELSE 0 END
    ) DESC, ${tieBreakerSql}`,
    rankBindings,
  );
}
