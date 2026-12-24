import {
  normalizeSearchText,
  tokenizeSearchQuery,
} from "@cinema-booking-system/shared/formatters";

/**
 * Escape `%`, `_`, and `\` wildcards for parameterized PostgreSQL `ILIKE ... ESCAPE '\\'` queries.
 * @param {string} value
 * @returns {string}
 */
export function escapeLikePattern(value) {
  return value.replace(/[\\%_]/g, "\\$&");
}

/**
 * Build normalized accent-insensitive FTS & substring search parameters from a raw query string.
 * @param {unknown} q
 */
export function buildCatalogSearchParams(q) {
  const rawTrimmed = typeof q === "string" ? q.trim() : "";
  if (rawTrimmed.length === 0) {
    return undefined;
  }

  const normalizedQuery = normalizeSearchText(rawTrimmed);
  const hasWildcardChars = /[%_\\]/.test(rawTrimmed);
  const tokens = tokenizeSearchQuery(normalizedQuery);
  const tsQueryText =
    !hasWildcardChars && tokens.length > 0
      ? tokens.map((token) => `${token}:*`).join(" & ")
      : undefined;

  return {
    rawTrimmed,
    rawPattern: `%${escapeLikePattern(rawTrimmed)}%`,
    rawPrefixPattern: `${escapeLikePattern(rawTrimmed)}%`,
    normalizedQuery,
    normalizedPattern: normalizedQuery
      ? `%${escapeLikePattern(normalizedQuery)}%`
      : `%${escapeLikePattern(rawTrimmed)}%`,
    normalizedPrefixPattern: normalizedQuery
      ? `${escapeLikePattern(normalizedQuery)}%`
      : `${escapeLikePattern(rawTrimmed)}%`,
    tsQueryText,
    hasWildcardChars,
  };
}
