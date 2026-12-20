import {
  SHOWTIME_STATUSES,
  TIME_SLOTS,
} from "../contracts/index.js";

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const ICT_OFFSET_HOURS = 7;

/** @type {Readonly<Record<string, ReadonlyArray<{ startHour: number, endHour: number, startTime: string, endTime: string }>>>} */
const TIME_SLOT_LOCAL_RANGES = Object.freeze({
  [TIME_SLOTS.MORNING]: Object.freeze([
    Object.freeze({ startHour: 5, endHour: 12, startTime: "05:00:00", endTime: "12:00:00" }),
  ]),
  [TIME_SLOTS.AFTERNOON]: Object.freeze([
    Object.freeze({ startHour: 12, endHour: 17, startTime: "12:00:00", endTime: "17:00:00" }),
  ]),
  [TIME_SLOTS.EVENING]: Object.freeze([
    Object.freeze({ startHour: 17, endHour: 22, startTime: "17:00:00", endTime: "22:00:00" }),
  ]),
  [TIME_SLOTS.LATE]: Object.freeze([
    Object.freeze({ startHour: 0, endHour: 5, startTime: "00:00:00", endTime: "05:00:00" }),
    Object.freeze({ startHour: 22, endHour: 24, startTime: "22:00:00", endTime: "24:00:00" }),
  ]),
});

/**
 * Parse a strict `YYYY-MM-DD` string into calendar parts if valid, or `null`.
 * @param {unknown} value
 * @returns {{ year: number, month: number, day: number } | null}
 */
export function parseCalendarDateParts(value) {
  if (typeof value !== "string") {
    return null;
  }
  const match = DATE_PATTERN.exec(value.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/**
 * Check whether a string represents a valid `YYYY-MM-DD` calendar date.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidCalendarDate(value) {
  return parseCalendarDateParts(value) !== null;
}

/**
 * Determine whether a showtime is eligible for booking (`BR-56`):
 * `status === "on_sale"` and strictly `now < scheduledStart`.
 * @param {{ status?: string | null, scheduledStart?: Date | string | null } | null | undefined} showtime
 * @param {Date | string} [now]
 * @returns {boolean}
 */
export function isShowtimeBookable(showtime, now = new Date()) {
  if (!showtime || showtime.status !== SHOWTIME_STATUSES.ON_SALE) {
    return false;
  }
  if (!showtime.scheduledStart) {
    return false;
  }
  const startDate =
    showtime.scheduledStart instanceof Date
      ? showtime.scheduledStart
      : new Date(showtime.scheduledStart);
  const nowDate = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(nowDate.getTime())) {
    return false;
  }
  return nowDate.getTime() < startDate.getTime();
}

/**
 * Resolve UTC timestamp intervals and `Asia/Ho_Chi_Minh` local time ranges for a `DB-REV-01` time slot (`M-02`).
 * When `timeSlot === "late"` and `date` is provided, returns `[00:00, 05:00)` and `[22:00, 24:00)` on that date.
 * @param {string} timeSlot
 * @param {string} [date]
 * @returns {{
 *   timeSlot: string,
 *   date: string | undefined,
 *   intervals: Array<{ start: Date, end: Date }>,
 *   localRanges: Array<{ startTime: string, endTime: string }>,
 * }}
 */
export function resolveTimeSlotWindow(timeSlot, date) {
  const ranges = TIME_SLOT_LOCAL_RANGES[timeSlot];
  if (!ranges) {
    throw new RangeError(`Unsupported timeSlot: ${String(timeSlot)}`);
  }

  const localRanges = ranges.map(({ startTime, endTime }) => ({
    startTime,
    endTime,
  }));

  if (date === undefined) {
    return {
      timeSlot,
      date: undefined,
      intervals: [],
      localRanges,
    };
  }

  const parts = parseCalendarDateParts(date);
  if (!parts) {
    throw new RangeError(`Invalid calendar date: ${String(date)}`);
  }

  const intervals = ranges.map(({ startHour, endHour }) => ({
    start: new Date(
      Date.UTC(parts.year, parts.month - 1, parts.day, startHour - ICT_OFFSET_HOURS, 0, 0, 0),
    ),
    end: new Date(
      Date.UTC(parts.year, parts.month - 1, parts.day, endHour - ICT_OFFSET_HOURS, 0, 0, 0),
    ),
  }));

  return {
    timeSlot,
    date,
    intervals,
    localRanges,
  };
}
