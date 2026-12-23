import { z } from "zod";

const INT_STRING_PATTERN = /^-?\d+$/;

/**
 * Strictly parse integer query params from strings or numbers without accepting booleans/floats.
 * @param {number} defaultValue
 * @param {number} [maxValue]
 */
export function createIntQuerySchema(defaultValue, maxValue) {
  let intSchema = z.number().int().min(1);
  if (typeof maxValue === "number") {
    intSchema = intSchema.max(maxValue);
  }

  return z.preprocess((raw) => {
    if (raw === undefined) {
      return defaultValue;
    }
    if (typeof raw === "number") {
      return raw;
    }
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (!INT_STRING_PATTERN.test(trimmed)) {
        return Number.NaN;
      }
      return Number(trimmed);
    }
    return raw;
  }, intSchema);
}

export const searchQuerySchema = z.string().trim().min(1).max(100);

/**
 * Create a strict paginated query schema sharing `page` and `pageSize` rules.
 * @param {Record<string, import("zod").ZodTypeAny>} [extraShape]
 */
export function createPageQuerySchema(extraShape = {}) {
  return z.strictObject({
    page: createIntQuerySchema(1),
    pageSize: createIntQuerySchema(20, 100),
    ...extraShape,
  });
}

/**
 * Create a strict paginated list query schema sharing `page`, `pageSize`, and `q` rules.
 * @param {Record<string, import("zod").ZodTypeAny>} [extraShape]
 */
export function createListQuerySchema(extraShape = {}) {
  return createPageQuerySchema({
    q: searchQuerySchema.optional(),
    ...extraShape,
  });
}
