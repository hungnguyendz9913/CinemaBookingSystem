import { INT32_BOUNDS } from "./contracts/index.js";

/** Optional client preview. Core resolves the actual catalog and quote. */
export function previewConcessions(options, counts) {
  let total = 0;
  const seen = new Map();
  for (const { id, unitPriceVnd } of options) {
    if (seen.has(id)) {
      if (seen.get(id) !== unitPriceVnd) return null;
      continue;
    }
    seen.set(id, unitPriceVnd);
    const quantity = Object.hasOwn(counts, id) ? counts[id] : 0;
    if (
      ![quantity, unitPriceVnd].every(
        (n) => Number.isInteger(n) && n >= 0 && n <= INT32_BOUNDS.MAX,
      )
    )
      return null;
    const line = quantity * unitPriceVnd;
    if (line > INT32_BOUNDS.MAX || !Number.isSafeInteger(total + line))
      return null;
    total += line;
  }
  return total;
}
