import {
  normalizeSearchText,
  tokenizeSearchQuery,
} from "@cinema-booking-system/shared/formatters";

/**
 * Highlight Vietnamese characters in `label` matching `query` accent-insensitively.
 * @param {string} label
 * @param {string} query
 */
export function renderHighlightedMatch(label, query) {
  const chars = [...label.normalize("NFC")];
  const folded = chars
    .map((ch) =>
      ch
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .replace(/[đĐ]/g, "d")
        .toLowerCase(),
    )
    .join("");

  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) {
    return label;
  }

  const ranges = [];
  const exactIdx = folded.indexOf(normalizedQuery);
  if (exactIdx !== -1) {
    ranges.push([exactIdx, exactIdx + normalizedQuery.length]);
  } else {
    for (const token of tokenizeSearchQuery(normalizedQuery)) {
      const idx = folded.indexOf(token);
      if (idx !== -1) {
        ranges.push([idx, idx + token.length]);
      }
    }
  }

  if (ranges.length === 0) {
    return label;
  }

  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [start, end] of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && start <= prev[1]) {
      prev[1] = Math.max(prev[1], end);
    } else {
      merged.push([start, end]);
    }
  }

  const parts = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (cursor < start) {
      parts.push(chars.slice(cursor, start).join(""));
    }
    parts.push(
      <mark
        key={`${start}-${end}`}
        className="rounded-xs bg-[var(--error-bg)] px-0.5 font-semibold text-[var(--primary)]"
      >
        {chars.slice(start, end).join("")}
      </mark>,
    );
    cursor = end;
  }
  if (cursor < chars.length) {
    parts.push(chars.slice(cursor).join(""));
  }
  return parts;
}
