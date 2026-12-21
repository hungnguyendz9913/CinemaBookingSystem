/**
 * Escape SQL ILIKE special characters so user search strings cannot alter wildcard semantics (SEC-04).
 * @param {string} value
 * @returns {string}
 */
export function escapeLikePattern(value) {
  return value.replace(/[\\%_]/g, "\\$&");
}

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   cinema_cluster_id: string | null,
 *   format: "2d" | "3d" | "imax" | null,
 *   day_type: "weekday" | "weekend" | "holiday" | null,
 *   time_slot: "morning" | "afternoon" | "evening" | "late" | null,
 *   regular_price_vnd: number,
 *   vip_price_vnd: number,
 *   couple_price_vnd: number,
 *   priority: number,
 *   valid_from: string | null,
 *   valid_to: string | null,
 *   is_active: boolean,
 * }} PriceTableDbRow
 *
 * @typedef {{
 *   id: string,
 *   cinema_cluster_id: string,
 *   format: "2d" | "3d" | "imax",
 *   scheduled_start: Date | string,
 * }} ShowtimePricingDbRow
 */

/**
 * Knex repository for `price_tables`, `holiday_dates`, `cinema_clusters` lookup, and showtime pricing context.
 * Serializes DATE columns via `to_char(..., 'YYYY-MM-DD')` to prevent driver timezone drift.
 *
 * @param {import("knex").Knex} db
 * @param {{
 *   findShowtimeForPricing?: (showtimeId: string) => Promise<ShowtimePricingDbRow | null>,
 * }} [overrides]
 */
export function createPriceTableRepository(db, overrides = {}) {
  return {
    ...pricingQueries(db, overrides),
    /**
     * @template T
     * @param {(queries: ReturnType<typeof pricingQueries>) => Promise<T>} work
     */
    transaction(work, { snapshot = false } = {}) {
      return db.transaction(
        async (trx) => {
          if (!snapshot) {
            // Serialize Admin writers before any read. Plain SELECTs (including checkout) remain concurrent.
            await trx.raw(
              "LOCK TABLE price_tables IN SHARE ROW EXCLUSIVE MODE",
            );
          }
          return work(pricingQueries(trx, overrides));
        },
        snapshot
          ? { isolationLevel: "repeatable read", readOnly: true }
          : { isolationLevel: "read committed" },
      );
    },
  };
}

/**
 * @param {import("knex").Knex} db
 * @param {{findShowtimeForPricing?: (showtimeId: string) => Promise<ShowtimePricingDbRow | null>}} overrides
 */
function pricingQueries(db, overrides) {
  /**
   * Build fresh select/returning columns lazily per query so `db.raw()` is never
   * invoked eagerly at repository construction time and Raw builders are never reused.
   */
  function selectPriceTableColumns() {
    return [
      "id",
      "name",
      "cinema_cluster_id",
      "format",
      "day_type",
      "time_slot",
      "regular_price_vnd",
      "vip_price_vnd",
      "couple_price_vnd",
      "priority",
      db.raw("to_char(valid_from, 'YYYY-MM-DD') AS valid_from"),
      db.raw("to_char(valid_to, 'YYYY-MM-DD') AS valid_to"),
      "is_active",
    ];
  }

  /**
   * Apply ADM-17 allowlisted filters to a Knex query builder.
   * @param {import("knex").Knex.QueryBuilder} qb
   * @param {{
   *   q?: string,
   *   active?: boolean,
   *   cinemaClusterId?: string,
   *   format?: string,
   *   dayType?: string,
   *   timeSlot?: string,
   * }} filters
   */
  function applyFilters(qb, filters) {
    if (typeof filters.q === "string" && filters.q.length > 0) {
      qb.whereRaw("name ILIKE ? ESCAPE '\\'", [
        `%${escapeLikePattern(filters.q)}%`,
      ]);
    }
    if (typeof filters.active === "boolean") {
      qb.where("is_active", filters.active);
    }
    if (filters.cinemaClusterId) {
      qb.where("cinema_cluster_id", filters.cinemaClusterId);
    }
    if (filters.format) {
      qb.where("format", filters.format);
    }
    if (filters.dayType) {
      qb.where("day_type", filters.dayType);
    }
    if (filters.timeSlot) {
      qb.where("time_slot", filters.timeSlot);
    }
  }

  return {
    /**
     * Paginated list of price tables sorted by `priority DESC, name ASC, id ASC` (ADM-17).
     * @param {{
     *   page: number,
     *   pageSize: number,
     *   q?: string,
     *   active?: boolean,
     *   cinemaClusterId?: string,
     *   format?: string,
     *   dayType?: string,
     *   timeSlot?: string,
     * }} params
     * @returns {Promise<{ rows: PriceTableDbRow[], totalItems: number }>}
     */
    async listPriceTables(params) {
      const countQuery = db("price_tables").count("* as total");
      applyFilters(countQuery, params);

      const rowsQuery = db("price_tables")
        .select(selectPriceTableColumns())
        .orderBy([
          { column: "priority", order: "desc" },
          { column: "name", order: "asc" },
          { column: "id", order: "asc" },
        ])
        .limit(params.pageSize)
        .offset((params.page - 1) * params.pageSize);
      applyFilters(rowsQuery, params);

      const countResult = await countQuery.first();
      const rows = await rowsQuery;

      return {
        rows: /** @type {PriceTableDbRow[]} */ (/** @type {unknown} */ (rows)),
        totalItems: Number(countResult?.total ?? 0),
      };
    },

    /**
     * Load all persisted active price tables for conflict detection and preview/checkout resolution.
     * @returns {Promise<PriceTableDbRow[]>}
     */
    async listAllActivePriceTables() {
      const rows = await db("price_tables")
        .select(selectPriceTableColumns())
        .where({ is_active: true })
        .orderBy([
          { column: "priority", order: "desc" },
          { column: "name", order: "asc" },
          { column: "id", order: "asc" },
        ]);
      return /** @type {PriceTableDbRow[]} */ (/** @type {unknown} */ (rows));
    },

    /**
     * Load all active holiday calendar dates (`YYYY-MM-DD`).
     * @returns {Promise<string[]>}
     */
    async listActiveHolidayDates() {
      const rows = /** @type {Array<{ holiday_date: string }>} */ (
        /** @type {unknown} */ (
          await db("holiday_dates")
            .select(db.raw("to_char(holiday_date, 'YYYY-MM-DD') AS holiday_date"))
            .where({ is_active: true })
        )
      );
      return rows.map((row) => String(row.holiday_date));
    },

    /**
     * Check whether a referenced cinema cluster exists in `cinema_clusters`.
     * @param {string} clusterId
     * @returns {Promise<boolean>}
     */
    async cinemaClusterExists(clusterId) {
      const row = await db("cinema_clusters")
        .where({ id: clusterId })
        .first("id");
      return Boolean(row);
    },

    /**
     * Look up showtime pricing inputs from `showtimes JOIN screening_rooms` (`#32`/`#36` tables).
     * Gracefully returns `null` if upstream dependency tables are not yet migrated (`42P01`).
     * @param {string} showtimeId
     * @returns {Promise<ShowtimePricingDbRow | null>}
     */
    async findShowtimeForPricing(showtimeId) {
      if (typeof overrides.findShowtimeForPricing === "function") {
        return overrides.findShowtimeForPricing(showtimeId);
      }
      try {
        const row = await db("showtimes as s")
          .innerJoin("screening_rooms as sr", "sr.id", "s.screening_room_id")
          .select(
            "s.id",
            "sr.cinema_cluster_id",
            "s.format",
            "s.scheduled_start",
          )
          .where("s.id", showtimeId)
          .first();
        return /** @type {ShowtimePricingDbRow | null} */ (row ?? null);
      } catch (err) {
        if (/** @type {any} */ (err)?.code === "42P01") {
          return null;
        }
        throw err;
      }
    },

    /**
     * Find a single price table by ID.
     * @param {string} priceTableId
     * @returns {Promise<PriceTableDbRow | null>}
     */
    async findPriceTableById(priceTableId) {
      const row = await db("price_tables")
        .select(selectPriceTableColumns())
        .where({ id: priceTableId })
        .first();
      return /** @type {PriceTableDbRow | null} */ (
        /** @type {unknown} */ (row ?? null)
      );
    },

    /**
     * Insert a new price table row and return its persisted representation.
     * @param {{
     *   name: string,
     *   cinemaClusterId: string | null,
     *   format: string | null,
     *   dayType: string | null,
     *   timeSlot: string | null,
     *   validFrom: string | null,
     *   validTo: string | null,
     *   priority: number,
     *   regularPriceVnd: number,
     *   vipPriceVnd: number,
     *   couplePriceVnd: number,
     *   active: boolean,
     * }} input
     * @returns {Promise<PriceTableDbRow>}
     */
    async createPriceTable(input) {
      const [inserted] = await db("price_tables")
        .insert({
          name: input.name,
          cinema_cluster_id: input.cinemaClusterId,
          format: input.format,
          day_type: input.dayType,
          time_slot: input.timeSlot,
          valid_from: input.validFrom,
          valid_to: input.validTo,
          priority: input.priority,
          regular_price_vnd: input.regularPriceVnd,
          vip_price_vnd: input.vipPriceVnd,
          couple_price_vnd: input.couplePriceVnd,
          is_active: input.active,
        })
        .returning(selectPriceTableColumns());
      return /** @type {PriceTableDbRow} */ (inserted);
    },

    /**
     * Update an existing price table row by ID and return its updated representation or `null`.
     * @param {string} priceTableId
     * @param {Record<string, unknown>} patchColumns
     * @returns {Promise<PriceTableDbRow | null>}
     */
    async updatePriceTable(priceTableId, patchColumns) {
      const [updated] = await db("price_tables")
        .where({ id: priceTableId })
        .update({
          ...patchColumns,
          updated_at: db.fn.now(),
        })
        .returning(selectPriceTableColumns());
      return /** @type {PriceTableDbRow | null} */ (updated ?? null);
    },
  };
}
