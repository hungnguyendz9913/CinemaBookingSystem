import { CATALOG_STATUSES, ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";
import { notFoundError } from "../errors/auth-errors.js";
import {
  calculateBookingPriceQuote,
  computeConflictingTableIds,
  normalizeConcessionRequests,
  resolveTicketPricing,
} from "./pricing-engine.js";

/**
 * Convert a `price_tables` DB row into the canonical internal PriceTableRecord.
 * @param {import("../repositories/price-table-repository.js").PriceTableDbRow} row
 * @returns {import("./pricing-engine.js").PriceTableRecord}
 */
export function mapPriceTableRowToRecord(row) {
  return {
    id: row.id,
    name: row.name,
    criteria: {
      cinemaClusterId: row.cinema_cluster_id ?? null,
      format: row.format ?? null,
      dayType: row.day_type ?? null,
      timeSlot: row.time_slot ?? null,
      validFrom: row.valid_from ?? null,
      validTo: row.valid_to ?? null,
    },
    priority: Number(row.priority),
    regularPriceVnd: Number(row.regular_price_vnd),
    vipPriceVnd: Number(row.vip_price_vnd),
    couplePriceVnd: Number(row.couple_price_vnd),
    active: Boolean(row.is_active),
  };
}

/**
 * Convert a `PriceTableRecord` plus computed conflicts into the allowlisted `PriceTable` DTO (`doc/api-design.md §5.3`).
 * @param {import("./pricing-engine.js").PriceTableRecord} record
 * @param {readonly import("./pricing-engine.js").PriceTableRecord[]} allActiveRecords
 */
function toPriceTableDto(record, allActiveRecords) {
  return {
    id: record.id,
    name: record.name,
    criteria: { ...record.criteria },
    priority: record.priority,
    regularPriceVnd: record.regularPriceVnd,
    vipPriceVnd: record.vipPriceVnd,
    couplePriceVnd: record.couplePriceVnd,
    active: record.active,
    conflictingTableIds: computeConflictingTableIds(record, allActiveRecords),
  };
}

/**
 * Convert a `concession_combos` DB row into the allowlisted `Combo` DTO (`doc/api-design.md §5.3`).
 * @param {import("../repositories/concession-combo-repository.js").ConcessionComboDbRow} row
 */
export function toComboDto(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? null,
    unitPriceVnd: Number(row.unit_price_vnd),
    status: /** @type {"active" | "archived"} */ (
      row.is_active ? CATALOG_STATUSES.ACTIVE : CATALOG_STATUSES.ARCHIVED
    ),
  };
}

/**
 * Application service for Admin Ticket Price Tables (`ADM-17`–`ADM-20`)
 * and reusable booking pricing resolution/quoting (`#41` Checkout integration).
 *
 * @param {{
 *   priceTableRepository: ReturnType<import("../repositories/price-table-repository.js").createPriceTableRepository>,
 *   concessionComboRepository?: ReturnType<import("../repositories/concession-combo-repository.js").createConcessionComboRepository>,
 * }} deps
 */
export function createPricingService({
  priceTableRepository,
  concessionComboRepository,
}) {
  /**
   * Ensure a non-null `criteria.cinemaClusterId` points to an existing cluster (`422 VALIDATION_ERROR`).
   * @param {Pick<typeof priceTableRepository, "cinemaClusterExists">} repo
   * @param {string | null} cinemaClusterId
   */
  async function assertClusterReferenceExists(repo, cinemaClusterId) {
    if (cinemaClusterId === null) return;
    const exists = await repo.cinemaClusterExists(cinemaClusterId);
    if (!exists) {
      throw new AppError({
        statusCode: 422,
        code: ERROR_CODES.VALIDATION_ERROR,
        message: "Referenced cinema cluster does not exist",
        details: [
          {
            field: "criteria.cinemaClusterId",
            message: "Cinema cluster does not exist",
          },
        ],
      });
    }
  }

  /**
   * Resolve pricing for a persisted showtime ID against all active price tables & holiday dates.
   * Reusable by `ADM-17`, `BKG-01`, and checkout locking (`#41`).
   * @param {string} showtimeId
   */
  async function resolvePricingForShowtime(showtimeId) {
    const showtime = await priceTableRepository.findShowtimeForPricing(showtimeId);
    if (!showtime) {
      throw notFoundError("Showtime not found");
    }
    const [activeRows, holidayDates] = await Promise.all([
      priceTableRepository.listAllActivePriceTables(),
      priceTableRepository.listActiveHolidayDates(),
    ]);
    const activePriceTables = activeRows.map(mapPriceTableRowToRecord);
    return resolveTicketPricing({
      showtime: {
        cinemaClusterId: showtime.cinema_cluster_id,
        format: showtime.format,
        scheduledStart: showtime.scheduled_start,
      },
      activePriceTables,
      holidayDates,
    });
  }

  return {
    /**
     * `ADM-17` — List price tables with filters, pagination, global conflict warnings, and optional preview resolution.
     * @param {{
     *   page: number,
     *   pageSize: number,
     *   q?: string,
     *   active?: boolean,
     *   cinemaClusterId?: string,
     *   format?: string,
     *   dayType?: string,
     *   timeSlot?: string,
     *   previewShowtimeId?: string,
     * }} query
     */
    async listPriceTables(query) {
      return priceTableRepository.transaction(
        async (repo) => {
          let showtime = null;
          if (query.previewShowtimeId) {
            showtime = await repo.findShowtimeForPricing(
              query.previewShowtimeId,
            );
            if (!showtime) {
              throw notFoundError("Preview showtime not found");
            }
          }

          const { rows, totalItems } = await repo.listPriceTables(query);
          const activeRows = await repo.listAllActivePriceTables();
          const holidayDates = showtime
            ? await repo.listActiveHolidayDates()
            : /** @type {string[]} */ ([]);

          const allActiveRecords = activeRows.map(mapPriceTableRowToRecord);
          const items = rows
            .map(mapPriceTableRowToRecord)
            .map((record) => toPriceTableDto(record, allActiveRecords));

          let resolution = null;
          if (showtime) {
            const resolved = resolveTicketPricing({
              showtime: {
                cinemaClusterId: showtime.cinema_cluster_id,
                format: showtime.format,
                scheduledStart: showtime.scheduled_start,
              },
              activePriceTables: allActiveRecords,
              holidayDates,
            });
            resolution = {
              status: resolved.status,
              tableIds: resolved.tableIds,
            };
          }

          return {
            items,
            page: query.page,
            pageSize: query.pageSize,
            totalItems,
            resolution,
          };
        },
        { snapshot: true },
      );
    },

    /**
     * `ADM-18` — Create a new ticket price table and return equal-priority overlap warnings.
     * @param {{
     *   name: string,
     *   criteria: import("./pricing-engine.js").PriceCriteria,
     *   priority: number,
     *   regularPriceVnd: number,
     *   vipPriceVnd: number,
     *   couplePriceVnd: number,
     *   active: boolean,
     * }} payload
     */
    async createPriceTable(payload) {
      return priceTableRepository.transaction(async (repo) => {
        await assertClusterReferenceExists(
          repo,
          payload.criteria.cinemaClusterId,
        );

        const inserted = await repo.createPriceTable({
          name: payload.name,
          cinemaClusterId: payload.criteria.cinemaClusterId,
          format: payload.criteria.format,
          dayType: payload.criteria.dayType,
          timeSlot: payload.criteria.timeSlot,
          validFrom: payload.criteria.validFrom,
          validTo: payload.criteria.validTo,
          priority: payload.priority,
          regularPriceVnd: payload.regularPriceVnd,
          vipPriceVnd: payload.vipPriceVnd,
          couplePriceVnd: payload.couplePriceVnd,
          active: payload.active,
        });

        const activeRows = await repo.listAllActivePriceTables();
        return toPriceTableDto(
          mapPriceTableRowToRecord(inserted),
          activeRows.map(mapPriceTableRowToRecord),
        );
      });
    },

    /**
     * `ADM-19` — Get a single price table with current equal-priority overlap warnings.
     * @param {string} priceTableId
     */
    async getPriceTableById(priceTableId) {
      const row = await priceTableRepository.findPriceTableById(priceTableId);
      if (!row) {
        throw notFoundError("Price table not found");
      }
      const activeRows = await priceTableRepository.listAllActivePriceTables();
      return toPriceTableDto(
        mapPriceTableRowToRecord(row),
        activeRows.map(mapPriceTableRowToRecord),
      );
    },

    /**
     * `ADM-20` — Update a price table (replacing `criteria` as a whole if provided) and recompute conflicts.
     * @param {string} priceTableId
     * @param {{
     *   name?: string,
     *   criteria?: import("./pricing-engine.js").PriceCriteria,
     *   priority?: number,
     *   regularPriceVnd?: number,
     *   vipPriceVnd?: number,
     *   couplePriceVnd?: number,
     *   active?: boolean,
     * }} patch
     */
    async updatePriceTable(priceTableId, patch) {
      return priceTableRepository.transaction(async (repo) => {
        const existing = await repo.findPriceTableById(priceTableId);
        if (!existing) {
          throw notFoundError("Price table not found");
        }

        if (patch.criteria) {
          await assertClusterReferenceExists(
            repo,
            patch.criteria.cinemaClusterId,
          );
        }

        /** @type {Record<string, unknown>} */
        const patchColumns = {};
        if (patch.name !== undefined) patchColumns.name = patch.name;
        if (patch.priority !== undefined)
          patchColumns.priority = patch.priority;
        if (patch.regularPriceVnd !== undefined) {
          patchColumns.regular_price_vnd = patch.regularPriceVnd;
        }
        if (patch.vipPriceVnd !== undefined) {
          patchColumns.vip_price_vnd = patch.vipPriceVnd;
        }
        if (patch.couplePriceVnd !== undefined) {
          patchColumns.couple_price_vnd = patch.couplePriceVnd;
        }
        if (patch.active !== undefined) patchColumns.is_active = patch.active;
        if (patch.criteria !== undefined) {
          patchColumns.cinema_cluster_id = patch.criteria.cinemaClusterId;
          patchColumns.format = patch.criteria.format;
          patchColumns.day_type = patch.criteria.dayType;
          patchColumns.time_slot = patch.criteria.timeSlot;
          patchColumns.valid_from = patch.criteria.validFrom;
          patchColumns.valid_to = patch.criteria.validTo;
        }

        const updated = await repo.updatePriceTable(priceTableId, patchColumns);
        if (!updated) {
          throw notFoundError("Price table not found");
        }

        const activeRows = await repo.listAllActivePriceTables();
        return toPriceTableDto(
          mapPriceTableRowToRecord(updated),
          activeRows.map(mapPriceTableRowToRecord),
        );
      });
    },

    resolvePricingForShowtime,

    /**
     * Reusable server-side booking pricing calculation for `#41` Checkout & Review.
     * @param {{
     *   showtimeId: string,
     *   seats: ReadonlyArray<{ unitId: string, seatLabels: readonly string[], seatType: "regular" | "vip" | "couple" }>,
     *   concessionRequests?: ReadonlyArray<{ comboId: string, quantity: number }>,
     * }} params
     */
    async quoteBookingPricing({ showtimeId, seats, concessionRequests = [] }) {
      const showtime =
        await priceTableRepository.findShowtimeForPricing(showtimeId);
      if (!showtime) {
        throw notFoundError("Showtime not found");
      }

      const selections = normalizeConcessionRequests(concessionRequests);
      const uniqueComboIds = selections.map((item) => item.comboId);

      // Execute reads sequentially so a shared Knex transaction client never overlaps pg.Client queries (pg@9.0).
      const activeRows = await priceTableRepository.listAllActivePriceTables();
      const holidayDates = await priceTableRepository.listActiveHolidayDates();
      const comboRows =
        concessionComboRepository && uniqueComboIds.length > 0
          ? await concessionComboRepository.findCombosByIds(uniqueComboIds)
          : /** @type {any[]} */ ([]);

      return calculateBookingPriceQuote({
        showtime: {
          cinemaClusterId: showtime.cinema_cluster_id,
          format: showtime.format,
          scheduledStart: showtime.scheduled_start,
        },
        seats,
        concessionRequests: selections,
        activePriceTables: activeRows.map(mapPriceTableRowToRecord),
        holidayDates,
        concessionCombos: comboRows.map(toComboDto),
      });
    },
  };
}
