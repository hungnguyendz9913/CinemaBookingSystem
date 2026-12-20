import {
  CATALOG_STATUSES,
  DAY_TYPES,
  ERROR_CODES,
  INT32_BOUNDS,
  PRICE_RESOLUTION_STATUSES,
  SEAT_TYPES,
  TIME_SLOTS,
} from "@cinema-booking-system/shared/contracts";
import { VIETNAM_TIME_ZONE } from "@cinema-booking-system/shared/formatters";
import { comboIdParamSchema } from "@cinema-booking-system/shared/schemas";
import { z } from "zod";
import { AppError } from "../errors/app-error.js";

const vnPartsFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: VIETNAM_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/**
 * @typedef {{
 *   cinemaClusterId: string | null,
 *   format: "2d" | "3d" | "imax" | null,
 *   dayType: "weekday" | "weekend" | "holiday" | null,
 *   timeSlot: "morning" | "afternoon" | "evening" | "late" | null,
 *   validFrom: string | null,
 *   validTo: string | null,
 * }} PriceCriteria
 *
 * @typedef {{
 *   id: string,
 *   name: string,
 *   criteria: PriceCriteria,
 *   priority: number,
 *   regularPriceVnd: number,
 *   vipPriceVnd: number,
 *   couplePriceVnd: number,
 *   active: boolean,
 * }} PriceTableRecord
 *
 * @typedef {{
 *   cinemaClusterId: string,
 *   format: "2d" | "3d" | "imax",
 *   scheduledStart: string | Date,
 * }} ShowtimePricingInput
 *
 * @typedef {{
 *   localDate: string,
 *   dayType: "weekday" | "weekend" | "holiday",
 *   timeSlot: "morning" | "afternoon" | "evening" | "late",
 * }} DerivedShowtimeContext
 */

/**
 * Deterministic comparator matching ADM-17 sort order: priority DESC, name ASC, id ASC.
 * @param {Pick<PriceTableRecord, "priority" | "name" | "id">} a
 * @param {Pick<PriceTableRecord, "priority" | "name" | "id">} b
 * @returns {number}
 */
export function comparePriceTablesForOrder(a, b) {
  if (a.priority !== b.priority) {
    return b.priority - a.priority;
  }
  if (a.name !== b.name) {
    return a.name < b.name ? -1 : 1;
  }
  const left = a.id.toLowerCase();
  const right = b.id.toLowerCase();
  if (left !== right) {
    return left < right ? -1 : 1;
  }
  return 0;
}

/**
 * Extract ISO weekday (1 = Monday .. 7 = Sunday) from a `YYYY-MM-DD` calendar date.
 * @param {string} isoDate
 * @returns {number}
 */
function getIsoDayOfWeek(isoDate) {
  const [year, month, day] = isoDate.split("-").map((v) => Number.parseInt(v, 10));
  const dayIndex = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dayIndex === 0 ? 7 : dayIndex;
}

/**
 * Map a 24-hour local hour (`0..23`) in `Asia/Ho_Chi_Minh` to DB-REV-01 half-open time slots.
 * - morning:   [05:00, 12:00)
 * - afternoon: [12:00, 17:00)
 * - evening:   [17:00, 22:00)
 * - late:      [22:00, 24:00) U [00:00, 05:00)
 * @param {number} localHour
 * @returns {"morning" | "afternoon" | "evening" | "late"}
 */
export function mapLocalHourToTimeSlot(localHour) {
  if (localHour >= 5 && localHour < 12) return TIME_SLOTS.MORNING;
  if (localHour >= 12 && localHour < 17) return TIME_SLOTS.AFTERNOON;
  if (localHour >= 17 && localHour < 22) return TIME_SLOTS.EVENING;
  return TIME_SLOTS.LATE;
}

/**
 * Derive `localDate`, `dayType`, and `timeSlot` in `Asia/Ho_Chi_Minh` per `DB-REV-01` & `doc/api-design.md §5.3`.
 * Holiday dates take precedence over weekend (Sat/Sun) and weekday.
 * Late shows after midnight use the actual post-midnight calendar date.
 *
 * @param {string | Date} scheduledStart
 * @param {Iterable<string>} [holidayDates]
 * @returns {DerivedShowtimeContext}
 */
export function deriveShowtimePricingContext(scheduledStart, holidayDates = []) {
  const date =
    scheduledStart instanceof Date ? scheduledStart : new Date(scheduledStart);
  if (Number.isNaN(date.getTime())) {
    throw new AppError({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
      message: "Invalid showtime scheduledStart timestamp",
    });
  }

  const parts = vnPartsFormatter.formatToParts(date);
  /** @type {Record<string, string>} */
  const map = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = part.value;
    }
  }

  const localDate = `${map.year}-${map.month}-${map.day}`;
  const rawHour = Number.parseInt(map.hour, 10);
  const localHour = rawHour === 24 ? 0 : rawHour;

  const holidaySet =
    holidayDates instanceof Set ? holidayDates : new Set(holidayDates);

  let dayType;
  if (holidaySet.has(localDate)) {
    dayType = DAY_TYPES.HOLIDAY;
  } else {
    const isoDow = getIsoDayOfWeek(localDate);
    dayType = isoDow === 6 || isoDow === 7 ? DAY_TYPES.WEEKEND : DAY_TYPES.WEEKDAY;
  }

  return {
    localDate,
    dayType: /** @type {"weekday" | "weekend" | "holiday"} */ (dayType),
    timeSlot: mapLocalHourToTimeSlot(localHour),
  };
}

/**
 * Determine whether a single price table matches a resolved showtime context.
 * Null criteria fields match any value; validity bounds are inclusive.
 *
 * @param {PriceTableRecord} table
 * @param {{
 *   cinemaClusterId: string,
 *   format: "2d" | "3d" | "imax",
 *   dayType: "weekday" | "weekend" | "holiday",
 *   timeSlot: "morning" | "afternoon" | "evening" | "late",
 *   localDate: string,
 * }} context
 * @returns {boolean}
 */
export function doesPriceTableMatchContext(table, context) {
  if (!table.active) {
    return false;
  }
  const { criteria } = table;
  if (
    criteria.cinemaClusterId !== null &&
    criteria.cinemaClusterId.toLowerCase() !== context.cinemaClusterId.toLowerCase()
  ) {
    return false;
  }
  if (criteria.format !== null && criteria.format !== context.format) {
    return false;
  }
  if (criteria.dayType !== null && criteria.dayType !== context.dayType) {
    return false;
  }
  if (criteria.timeSlot !== null && criteria.timeSlot !== context.timeSlot) {
    return false;
  }
  if (criteria.validFrom !== null && context.localDate < criteria.validFrom) {
    return false;
  }
  if (criteria.validTo !== null && context.localDate > criteria.validTo) {
    return false;
  }
  return true;
}

/**
 * Check whether two nullable equality criteria intersect (null acts as wildcard).
 * @param {string | null} a
 * @param {string | null} b
 * @returns {boolean}
 */
function nullableDimensionIntersects(a, b) {
  return a === null || b === null || a === b;
}

/**
 * Check whether two inclusive date intervals `[fromA, toA]` and `[fromB, toB]` overlap.
 * Null bounds are treated as unbounded (-infinity / +infinity).
 * @param {string | null} fromA
 * @param {string | null} toA
 * @param {string | null} fromB
 * @param {string | null} toB
 * @returns {boolean}
 */
function inclusiveDateRangesOverlap(fromA, toA, fromB, toB) {
  const effectiveStart =
    fromA === null ? fromB : fromB === null ? fromA : fromA > fromB ? fromA : fromB;
  const effectiveEnd =
    toA === null ? toB : toB === null ? toA : toA < toB ? toA : toB;
  if (effectiveStart === null || effectiveEnd === null) {
    return true;
  }
  return effectiveStart <= effectiveEnd;
}

/**
 * Determine whether two distinct active price tables have an equal-priority overlapping criteria conflict.
 * Warnings describe potential overlaps only (`doc/api-design.md §5.3`, `BR-83`).
 *
 * @param {PriceTableRecord} tableA
 * @param {PriceTableRecord} tableB
 * @returns {boolean}
 */
export function doPriceTablesConflict(tableA, tableB) {
  if (tableA.id.toLowerCase() === tableB.id.toLowerCase()) return false;
  if (!tableA.active || !tableB.active) return false;
  if (tableA.priority !== tableB.priority) return false;

  const a = tableA.criteria;
  const b = tableB.criteria;

  return (
    nullableDimensionIntersects(
      a.cinemaClusterId?.toLowerCase() ?? null,
      b.cinemaClusterId?.toLowerCase() ?? null,
    ) &&
    nullableDimensionIntersects(a.format, b.format) &&
    nullableDimensionIntersects(a.dayType, b.dayType) &&
    nullableDimensionIntersects(a.timeSlot, b.timeSlot) &&
    inclusiveDateRangesOverlap(a.validFrom, a.validTo, b.validFrom, b.validTo)
  );
}

/**
 * Compute deterministic `conflictingTableIds` for `targetTable` against all persisted active tables.
 * @param {PriceTableRecord} targetTable
 * @param {readonly PriceTableRecord[]} allActiveTables
 * @returns {string[]}
 */
export function computeConflictingTableIds(targetTable, allActiveTables) {
  if (!targetTable.active) {
    return [];
  }
  return allActiveTables
    .filter((candidate) => doPriceTablesConflict(targetTable, candidate))
    .sort(comparePriceTablesForOrder)
    .map((candidate) => candidate.id);
}

/**
 * Resolve showtime ticket pricing against all persisted active tables per `BR-81`–`BR-83` and `doc/api-design.md §5.3`.
 * Never silently selects the lowest or first table on highest-priority ties.
 *
 * @param {{
 *   showtime: ShowtimePricingInput,
 *   activePriceTables: readonly PriceTableRecord[],
 *   holidayDates?: Iterable<string>,
 * }} params
 */
export function resolveTicketPricing({
  showtime,
  activePriceTables,
  holidayDates = [],
}) {
  const derived = deriveShowtimePricingContext(
    showtime.scheduledStart,
    holidayDates,
  );
  const fullContext = {
    cinemaClusterId: showtime.cinemaClusterId,
    format: showtime.format,
    ...derived,
  };

  const matched = activePriceTables.filter((table) =>
    doesPriceTableMatchContext(table, fullContext),
  );

  if (matched.length === 0) {
    return {
      status: PRICE_RESOLUTION_STATUSES.NO_MATCH,
      tableIds: /** @type {string[]} */ ([]),
      priceTable: /** @type {PriceTableRecord | null} */ (null),
      prices: /** @type {{ regularPriceVnd: number, vipPriceVnd: number, couplePriceVnd: number } | null} */ (
        null
      ),
      context: fullContext,
    };
  }

  let maxPriority = matched[0].priority;
  for (let i = 1; i < matched.length; i += 1) {
    if (matched[i].priority > maxPriority) {
      maxPriority = matched[i].priority;
    }
  }

  const highestMatches = matched
    .filter((table) => table.priority === maxPriority)
    .sort(comparePriceTablesForOrder);

  if (highestMatches.length === 1) {
    const winner = highestMatches[0];
    return {
      status: PRICE_RESOLUTION_STATUSES.RESOLVED,
      tableIds: [winner.id],
      priceTable: winner,
      prices: Object.freeze({
        regularPriceVnd: winner.regularPriceVnd,
        vipPriceVnd: winner.vipPriceVnd,
        couplePriceVnd: winner.couplePriceVnd,
      }),
      context: fullContext,
    };
  }

  return {
    status: PRICE_RESOLUTION_STATUSES.AMBIGUOUS,
    tableIds: highestMatches.map((table) => table.id),
    priceTable: null,
    prices: null,
    context: fullContext,
  };
}

/**
 * Look up integer VND unit price for a selectable seat unit (`couple` is priced per pair of 2 physical seats).
 * @param {{ regularPriceVnd: number, vipPriceVnd: number, couplePriceVnd: number }} prices
 * @param {string} seatType
 * @returns {number}
 */
export function getUnitPriceForSeatType(prices, seatType) {
  if (seatType === SEAT_TYPES.REGULAR) return prices.regularPriceVnd;
  if (seatType === SEAT_TYPES.VIP) return prices.vipPriceVnd;
  if (seatType === SEAT_TYPES.COUPLE) return prices.couplePriceVnd;
  throw new AppError({
    statusCode: 422,
    code: ERROR_CODES.VALIDATION_ERROR,
    message: `Unsupported seat type: ${String(seatType)}`,
  });
}

const selectionsSchema = comboIdParamSchema
  .extend({ quantity: z.int().min(0).max(INT32_BOUNDS.MAX) })
  .array();

/**
 * Validate BKG-05 before lookup or pricing, including IDs marked for removal.
 * @param {ReadonlyArray<{ comboId: string, quantity: number }>} requests
 */
export function normalizeConcessionRequests(requests) {
  const result = selectionsSchema.safeParse(requests);
  if (!result.success) {
    throw new AppError({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
      message: "Invalid concession selection.",
      details: [
        {
          field: "concessions",
          message:
            "Expected combo UUIDs and nonnegative 32-bit integer quantities",
        },
      ],
    });
  }
  const seen = new Set();
  const selections = [];
  for (const entry of result.data) {
    const comboId = entry.comboId.toLowerCase();
    if (seen.has(comboId)) {
      throw new AppError({
        statusCode: 422,
        code: ERROR_CODES.VALIDATION_ERROR,
        message: "Each combo may appear only once.",
        details: [{ field: "concessions", message: "Duplicate combo ID" }],
      });
    }
    seen.add(comboId);
    if (entry.quantity > 0)
      selections.push({ comboId, quantity: entry.quantity });
  }
  return selections;
}

/**
 * Reusable server-side booking quote calculation (`BR-20`, `BR-22`–`BR-24`, `BR-81`–`BR-84`, `BR-108`).
 * Returns deeply frozen integer VND snapshot line items so subsequent admin configuration changes
 * cannot mutate already-quoted or locked bookings.
 *
 * @param {{
 *   showtime: ShowtimePricingInput,
 *   seats: ReadonlyArray<{ unitId: string, seatLabels: readonly string[], seatType: "regular" | "vip" | "couple" }>,
 *   concessionRequests?: ReadonlyArray<{ comboId: string, quantity: number }>,
 *   activePriceTables: readonly PriceTableRecord[],
 *   holidayDates?: Iterable<string>,
 *   concessionCombos?: ReadonlyArray<{ id: string, name: string, description: string | null, unitPriceVnd: number, status: "active" | "archived" }>,
 * }} params
 */
export function calculateBookingPriceQuote({
  showtime,
  seats,
  concessionRequests = [],
  activePriceTables,
  holidayDates = [],
  concessionCombos = [],
}) {
  const selections = normalizeConcessionRequests(concessionRequests);
  const resolution = resolveTicketPricing({
    showtime,
    activePriceTables,
    holidayDates,
  });

  if (resolution.status === PRICE_RESOLUTION_STATUSES.NO_MATCH) {
    throw new AppError({
      statusCode: 409,
      code: ERROR_CODES.PRICE_TABLE_UNAVAILABLE,
      message: "No active price table matches this showtime.",
    });
  }

  if (
    resolution.status === PRICE_RESOLUTION_STATUSES.AMBIGUOUS ||
    !resolution.priceTable ||
    !resolution.prices
  ) {
    throw new AppError({
      statusCode: 409,
      code: ERROR_CODES.PRICE_TABLE_CONFLICT,
      message:
        "Multiple active price tables share the highest priority for this showtime.",
    });
  }

  const winningTable = resolution.priceTable;
  const winningPrices = resolution.prices;

  let seatSubtotalVnd = 0;
  const seatLines = seats.map((seat) => {
    const unitPriceVnd = getUnitPriceForSeatType(winningPrices, seat.seatType);
    seatSubtotalVnd += unitPriceVnd;
    if (!Number.isSafeInteger(seatSubtotalVnd)) {
      throw new AppError({
        statusCode: 422,
        code: ERROR_CODES.VALIDATION_ERROR,
        message: "Ticket subtotal exceeds safe integer bounds.",
      });
    }
    return Object.freeze({
      unitId: seat.unitId,
      seatType: seat.seatType,
      seatLabels: Object.freeze([...seat.seatLabels]),
      unitPriceVnd,
    });
  });

  const comboById = new Map(
    concessionCombos.map((combo) => [combo.id.toLowerCase(), combo]),
  );
  let concessionSubtotalVnd = 0;
  const concessionLines = [];

  for (const request of selections) {
    const combo = comboById.get(request.comboId);
    if (!combo || combo.status !== CATALOG_STATUSES.ACTIVE) {
      throw new AppError({
        statusCode: 409,
        code: ERROR_CODES.COMBO_UNAVAILABLE,
        message: "Selected concession combo is archived or unavailable.",
        details: [{ field: "concessions", message: request.comboId }],
      });
    }

    const lineSubtotalVnd = combo.unitPriceVnd * request.quantity;
    if (
      !Number.isSafeInteger(lineSubtotalVnd) ||
      lineSubtotalVnd > INT32_BOUNDS.MAX
    ) {
      throw new AppError({
        statusCode: 422,
        code: ERROR_CODES.VALIDATION_ERROR,
        message: "Concession line subtotal exceeds 32-bit integer limit.",
        details: [{ field: "concessions", message: "Subtotal overflow" }],
      });
    }

    concessionSubtotalVnd += lineSubtotalVnd;
    if (!Number.isSafeInteger(concessionSubtotalVnd)) {
      throw new AppError({
        statusCode: 422,
        code: ERROR_CODES.VALIDATION_ERROR,
        message: "Concession subtotal exceeds safe integer bounds.",
      });
    }

    concessionLines.push(
      Object.freeze({
        comboId: request.comboId,
        name: combo.name,
        quantity: request.quantity,
        unitPriceVnd: combo.unitPriceVnd,
        subtotalVnd: lineSubtotalVnd,
      }),
    );
  }

  const totalVnd = seatSubtotalVnd + concessionSubtotalVnd;
  if (!Number.isSafeInteger(totalVnd)) {
    throw new AppError({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
      message: "Booking total exceeds safe integer bounds.",
    });
  }

  return Object.freeze({
    priceTableId: winningTable.id,
    seats: Object.freeze(seatLines),
    concessions: Object.freeze(concessionLines),
    seatSubtotalVnd,
    concessionSubtotalVnd,
    totalVnd,
  });
}
