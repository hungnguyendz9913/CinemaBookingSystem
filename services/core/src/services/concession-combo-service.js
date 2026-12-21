import { CATALOG_STATUSES } from "@cinema-booking-system/shared/contracts";
import { notFoundError } from "../errors/auth-errors.js";
import { toComboDto } from "./pricing-service.js";

/**
 * Application service for Admin Concession Combos (`ADM-21`–`ADM-24`, `BR-18`, `BR-21`–`24`, `BR-84`, `BR-106`, `BR-108`).
 * @param {{
 *   concessionComboRepository: ReturnType<import("../repositories/concession-combo-repository.js").createConcessionComboRepository>,
 * }} deps
 */
export function createConcessionComboService({ concessionComboRepository }) {
  return {
    /**
     * `ADM-21` — List concession combos with search, status filter, and pagination.
     * @param {{ page: number, pageSize: number, q?: string, status?: "active" | "archived" }} query
     */
    async listCombos(query) {
      const { rows, totalItems } =
        await concessionComboRepository.listCombos(query);
      return {
        items: rows.map(toComboDto),
        page: query.page,
        pageSize: query.pageSize,
        totalItems,
      };
    },

    /**
     * `ADM-22` — Create an active concession combo.
     * @param {{ name: string, description?: string | null, unitPriceVnd: number }} payload
     */
    async createCombo(payload) {
      const created = await concessionComboRepository.createCombo({
        name: payload.name,
        description: payload.description ?? null,
        unitPriceVnd: payload.unitPriceVnd,
      });
      return toComboDto(created);
    },

    /**
     * `ADM-23` — Get a single concession combo by ID.
     * @param {string} comboId
     */
    async getComboById(comboId) {
      const row = await concessionComboRepository.findComboById(comboId);
      if (!row) {
        throw notFoundError("Concession combo not found");
      }
      return toComboDto(row);
    },

    /**
     * `ADM-24` — Update a concession combo (name, description, VND price, or archive/restore status).
     * Never hard-deletes rows or modifies existing locked/confirmed booking snapshots (`BR-24`, `BR-84`, `BR-108`).
     * @param {string} comboId
     * @param {{ name?: string, description?: string | null, unitPriceVnd?: number, status?: "active" | "archived" }} patch
     */
    async updateCombo(comboId, patch) {
      const existing = await concessionComboRepository.findComboById(comboId);
      if (!existing) {
        throw notFoundError("Concession combo not found");
      }

      /** @type {Record<string, unknown>} */
      const patchColumns = {};
      if (patch.name !== undefined) patchColumns.name = patch.name;
      if (patch.description !== undefined) {
        patchColumns.description = patch.description;
      }
      if (patch.unitPriceVnd !== undefined) {
        patchColumns.unit_price_vnd = patch.unitPriceVnd;
      }
      if (patch.status !== undefined) {
        patchColumns.is_active = patch.status === CATALOG_STATUSES.ACTIVE;
      }

      const updated = await concessionComboRepository.updateCombo(
        comboId,
        patchColumns,
      );
      if (!updated) {
        throw notFoundError("Concession combo not found");
      }
      return toComboDto(updated);
    },
  };
}
