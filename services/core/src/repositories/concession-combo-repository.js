import { CATALOG_STATUSES } from "@cinema-booking-system/shared/contracts";
import { escapeLikePattern } from "./price-table-repository.js";

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   description: string | null,
 *   unit_price_vnd: number,
 *   is_active: boolean,
 * }} ConcessionComboDbRow
 */

const SELECT_COMBO_COLUMNS = [
  "id",
  "name",
  "description",
  "unit_price_vnd",
  "is_active",
];

/**
 * Knex repository for `concession_combos` (`ADM-21`–`ADM-24` & reusable booking lookups).
 * Never exposes hard delete (`BR-106`, `BR-108`).
 * @param {import("knex").Knex} db
 */
export function createConcessionComboRepository(db) {
  /**
   * Apply allowlisted list filters (`q`, `status`).
   * @param {import("knex").Knex.QueryBuilder} qb
   * @param {{ q?: string, status?: "active" | "archived" }} filters
   */
  function applyFilters(qb, filters) {
    if (typeof filters.q === "string" && filters.q.length > 0) {
      qb.whereRaw("name ILIKE ? ESCAPE '\\'", [
        `%${escapeLikePattern(filters.q)}%`,
      ]);
    }
    if (filters.status === CATALOG_STATUSES.ACTIVE) {
      qb.where("is_active", true);
    } else if (filters.status === CATALOG_STATUSES.ARCHIVED) {
      qb.where("is_active", false);
    }
  }

  return {
    /**
     * Paginated list of combos sorted by `name ASC, id ASC` (`ADM-21`).
     * @param {{ page: number, pageSize: number, q?: string, status?: "active" | "archived" }} params
     * @returns {Promise<{ rows: ConcessionComboDbRow[], totalItems: number }>}
     */
    async listCombos(params) {
      const countQuery = db("concession_combos").count("* as total");
      applyFilters(countQuery, params);

      const rowsQuery = db("concession_combos")
        .select(SELECT_COMBO_COLUMNS)
        .orderBy([
          { column: "name", order: "asc" },
          { column: "id", order: "asc" },
        ])
        .limit(params.pageSize)
        .offset((params.page - 1) * params.pageSize);
      applyFilters(rowsQuery, params);

      const [countResult, rows] = await Promise.all([
        countQuery.first(),
        rowsQuery,
      ]);

      return {
        rows: /** @type {ConcessionComboDbRow[]} */ (rows),
        totalItems: Number(countResult?.total ?? 0),
      };
    },

    /**
     * Batch-fetch combos by IDs for booking quote verification (`PERF-01`, no N+1).
     * @param {readonly string[]} ids
     * @returns {Promise<ConcessionComboDbRow[]>}
     */
    async findCombosByIds(ids) {
      if (ids.length === 0) return [];
      const rows = await db("concession_combos")
        .select(SELECT_COMBO_COLUMNS)
        .whereIn("id", [...ids]);
      return /** @type {ConcessionComboDbRow[]} */ (rows);
    },

    /**
     * Find a single combo by ID.
     * @param {string} comboId
     * @returns {Promise<ConcessionComboDbRow | null>}
     */
    async findComboById(comboId) {
      const row = await db("concession_combos")
        .select(SELECT_COMBO_COLUMNS)
        .where({ id: comboId })
        .first();
      return /** @type {ConcessionComboDbRow | null} */ (row ?? null);
    },

    /**
     * Insert a new active concession combo.
     * @param {{ name: string, description: string | null, unitPriceVnd: number }} input
     * @returns {Promise<ConcessionComboDbRow>}
     */
    async createCombo(input) {
      const [inserted] = await db("concession_combos")
        .insert({
          name: input.name,
          description: input.description,
          unit_price_vnd: input.unitPriceVnd,
          is_active: true,
        })
        .returning(SELECT_COMBO_COLUMNS);
      return /** @type {ConcessionComboDbRow} */ (inserted);
    },

    /**
     * Update a concession combo by ID (including archive/restore via `is_active`).
     * @param {string} comboId
     * @param {Record<string, unknown>} patchColumns
     * @returns {Promise<ConcessionComboDbRow | null>}
     */
    async updateCombo(comboId, patchColumns) {
      const [updated] = await db("concession_combos")
        .where({ id: comboId })
        .update({
          ...patchColumns,
          updated_at: db.fn.now(),
        })
        .returning(SELECT_COMBO_COLUMNS);
      return /** @type {ConcessionComboDbRow | null} */ (updated ?? null);
    },
  };
}
