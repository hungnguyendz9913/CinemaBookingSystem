import {
  formatCinemaIsoDate,
  isValidCalendarDate,
} from "../formatters/index.js";

const CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const occupancyNumberFormatter = new Intl.NumberFormat("vi-VN", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/**
 * Compute weighted physical-seat occupancy percentage per BR-97.
 * Aggregates booked and sellable physical seat counts before dividing,
 * rounds to at most two decimal places, returns `null` when capacity is zero,
 * and returns `0` when capacity is positive with zero booked seats.
 *
 * @param {number} bookedPhysicalSeats
 * @param {number} sellablePhysicalSeats
 * @returns {number | null}
 */
export function calculateOccupancyPercent(
  bookedPhysicalSeats,
  sellablePhysicalSeats,
) {
  if (
    typeof sellablePhysicalSeats !== "number" ||
    !Number.isSafeInteger(sellablePhysicalSeats) ||
    sellablePhysicalSeats <= 0
  ) {
    return null;
  }
  const safeBooked =
    typeof bookedPhysicalSeats === "number" &&
    Number.isSafeInteger(bookedPhysicalSeats) &&
    bookedPhysicalSeats > 0
      ? bookedPhysicalSeats
      : 0;
  if (safeBooked === 0) {
    return 0;
  }
  return Math.round((safeBooked * 10000) / sellablePhysicalSeats) / 100;
}

/**
 * Coerce a non-negative integer count/VND metric safely.
 * @param {unknown} value
 * @returns {number}
 */
function toSafeNonNegativeInt(value) {
  const num = typeof value === "string" ? Number(value) : value;
  if (typeof num !== "number" || !Number.isSafeInteger(num) || num < 0) {
    return 0;
  }
  return num;
}

/**
 * Build canonical BR-94..BR-97 report metrics from aggregated showtime totals.
 *
 * @param {{
 *   showtimeCount: number | string,
 *   grossRevenueVnd: number | string,
 *   completedRefundsVnd: number | string,
 *   pendingRefundsVnd: number | string,
 *   netTicketsSold: number | string,
 *   bookedPhysicalSeats: number | string,
 *   sellablePhysicalSeats: number | string,
 * }} raw
 */
export function calculateReportMetrics(raw) {
  const showtimeCount = toSafeNonNegativeInt(raw.showtimeCount);
  const grossRevenueVnd = toSafeNonNegativeInt(raw.grossRevenueVnd);
  const completedRefundsVnd = toSafeNonNegativeInt(raw.completedRefundsVnd);
  const pendingRefundsVnd = toSafeNonNegativeInt(raw.pendingRefundsVnd);
  const netRevenueVnd = Math.max(0, grossRevenueVnd - completedRefundsVnd);
  const netTicketsSold = toSafeNonNegativeInt(raw.netTicketsSold);
  const bookedPhysicalSeats = toSafeNonNegativeInt(raw.bookedPhysicalSeats);
  const sellablePhysicalSeats = toSafeNonNegativeInt(raw.sellablePhysicalSeats);
  const occupancyPercent = calculateOccupancyPercent(
    bookedPhysicalSeats,
    sellablePhysicalSeats,
  );

  return {
    showtimeCount,
    grossRevenueVnd,
    completedRefundsVnd,
    pendingRefundsVnd,
    netRevenueVnd,
    netTicketsSold,
    bookedPhysicalSeats,
    sellablePhysicalSeats,
    occupancyPercent,
  };
}

/**
 * Format an occupancy percentage in Vietnamese Intl (`UI-05`, `SCR-OPS-07`).
 * Renders `"—"` when occupancy is unavailable (`null`, zero sellable capacity).
 *
 * @param {number | null | undefined} occupancyPercent
 * @returns {string}
 */
export function formatOccupancyPercent(occupancyPercent) {
  if (typeof occupancyPercent !== "number" || !Number.isFinite(occupancyPercent)) {
    return "—";
  }
  return `${occupancyNumberFormatter.format(occupancyPercent)}%`;
}

/**
 * Shift a strict `YYYY-MM-DD` calendar date by `deltaDays` using UTC calendar math.
 *
 * @param {string} isoDate
 * @param {number} deltaDays
 * @returns {string}
 */
export function addCalendarDays(isoDate, deltaDays) {
  if (!isValidCalendarDate(isoDate) || !Number.isInteger(deltaDays)) {
    throw new RangeError("Invalid calendar date or day offset");
  }
  const match = /** @type {RegExpExecArray} */ (
    CALENDAR_DATE_PATTERN.exec(isoDate)
  );
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = String(shifted.getUTCFullYear()).padStart(4, "0");
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Default inclusive local date window (`Asia/Ho_Chi_Minh`) spanning the trailing 30 calendar days
 * ending today (`today - 29` through `today`) so historical completed/started screenings and
 * same-day activity appear without cluttering reports with unbooked future schedules.
 *
 * @param {Date | string} [referenceInstant]
 * @returns {{ dateFrom: string, dateTo: string }}
 */
export function getDefaultReportDateRange(referenceInstant = new Date()) {
  const todayVn = formatCinemaIsoDate(referenceInstant);
  return {
    dateFrom: addCalendarDays(todayVn, -29),
    dateTo: todayVn,
  };
}
