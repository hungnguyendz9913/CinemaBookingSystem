const utf8Encoder = new TextEncoder();

export const VIETNAM_TIME_ZONE = "Asia/Ho_Chi_Minh";

const vndFormatter = new Intl.NumberFormat("vi-VN", {
  style: "currency",
  currency: "VND",
  maximumFractionDigits: 0,
});

const vnDateFormatter = new Intl.DateTimeFormat("vi-VN", {
  timeZone: VIETNAM_TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

const vnTimeFormatter = new Intl.DateTimeFormat("vi-VN", {
  timeZone: VIETNAM_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export const PASSWORD_POLICY = Object.freeze({
  MIN_BYTES: 8,
  MAX_BYTES: 72,
  LOGIN_MIN_BYTES: 1,
  LOGIN_MAX_BYTES: 72,
});

/**
 * Compute exact UTF-8 byte length (works identically in browser and Node ESM).
 * @param {string} value
 * @returns {number}
 */
export function utf8ByteLength(value) {
  return utf8Encoder.encode(value).byteLength;
}

/**
 * Normalize an email address by trimming surrounding whitespace and lowercasing.
 * @param {string} email
 * @returns {string}
 */
export function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

/**
 * Normalize a user's full name by trimming leading and trailing whitespace.
 * @param {string} fullName
 * @returns {string}
 */
export function normalizeFullName(fullName) {
  return fullName.trim();
}

/**
 * Check whether a string contains ASCII C0 (0x00–0x1F), DEL (0x7F), or C1 (0x80–0x9F) control characters.
 * @param {string} value
 * @param {{ allowMultiline?: boolean }} [options]
 * @returns {boolean}
 */
export function hasControlCharacters(value, { allowMultiline = false } = {}) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (allowMultiline && (code === 0x09 || code === 0x0a || code === 0x0d)) {
      continue;
    }
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

/**
 * Validate a strict `YYYY-MM-DD` real calendar date (rejecting e.g. 2026-02-30).
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidCalendarDate(value) {
  if (typeof value !== "string") return false;
  const match = CALENDAR_DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/**
 * Format an integer VND amount using shared Intl `vi-VN` currency formatting (UI-05, design-system.md §10).
 * @param {number} amountVnd
 * @returns {string}
 */
export function formatVnd(amountVnd) {
  if (typeof amountVnd !== "number" || !Number.isFinite(amountVnd)) {
    return "0 ₫";
  }
  return vndFormatter.format(amountVnd);
}

/**
 * Format a `YYYY-MM-DD` calendar date or ISO timestamp as `DD/MM/YYYY` in `Asia/Ho_Chi_Minh`.
 * @param {string | Date} value
 * @returns {string}
 */
export function formatDateVn(value) {
  if (typeof value === "string" && isValidCalendarDate(value)) {
    const [, year, month, day] =
      /** @type {RegExpExecArray} */ (CALENDAR_DATE_PATTERN.exec(value));
    return `${day}/${month}/${year}`;
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return vnDateFormatter.format(date);
}

/**
 * Format an ISO timestamp or Date as 24-hour `HH:mm` in `Asia/Ho_Chi_Minh`.
 * @param {string | Date} value
 * @returns {string}
 */
export function formatTimeVn(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return vnTimeFormatter.format(date);
}

/**
 * Format an ISO timestamp or Date as `DD/MM/YYYY HH:mm` in `Asia/Ho_Chi_Minh`.
 * @param {string | Date} value
 * @returns {string}
 */
export function formatDateTimeVn(value) {
  const datePart = formatDateVn(value);
  const timePart = formatTimeVn(value);
  if (!datePart || !timePart) return "";
  return `${datePart} ${timePart}`;
}

/**
 * Validate password byte length against a [minBytes, maxBytes] range without trimming.
 * @param {unknown} password
 * @param {number} minBytes
 * @param {number} maxBytes
 * @param {"too_short" | "empty"} shortReason
 */
function validatePasswordByteRange(password, minBytes, maxBytes, shortReason) {
  if (typeof password !== "string") {
    return { valid: false, byteLength: 0, reason: "invalid_type" };
  }
  const byteLength = utf8ByteLength(password);
  if (byteLength < minBytes) {
    return { valid: false, byteLength, reason: shortReason };
  }
  if (byteLength > maxBytes) {
    return { valid: false, byteLength, reason: "too_long" };
  }
  return { valid: true, byteLength };
}

/**
 * Validate a newly set password (8–72 UTF-8 bytes, untrimmed).
 * @param {unknown} password
 */
export function validateSetupPasswordBytes(password) {
  return validatePasswordByteRange(
    password,
    PASSWORD_POLICY.MIN_BYTES,
    PASSWORD_POLICY.MAX_BYTES,
    "too_short",
  );
}

/**
 * Validate a login password input (1–72 UTF-8 bytes, untrimmed).
 * @param {unknown} password
 */
export function validateLoginPasswordBytes(password) {
  return validatePasswordByteRange(
    password,
    PASSWORD_POLICY.LOGIN_MIN_BYTES,
    PASSWORD_POLICY.LOGIN_MAX_BYTES,
    "empty",
  );
}

const SHORT_ACRONYM_PATTERN = /^(?:[A-Z0-9]{2,4}|IMAX)$/;
const HYPHENATED_PROPER_PATTERN = /^[A-Z][a-z]+(?:-[A-Z][a-z]+)+$/;

/**
 * Normalize a movie genre name for consistent display output:
 * NFC Unicode, strip zero-width/control chars, collapse inner spaces,
 * trim stray edge punctuation, and apply Vietnamese Sentence case while
 * preserving short ASCII acronyms (e.g. 3D, IMAX) and hyphenated English terms (e.g. Sci-Fi).
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeGenreName(value) {
  if (typeof value !== "string") {
    return "";
  }
  const withoutControlChars = [...value.normalize("NFC")]
    .map((ch) => {
      const code = ch.charCodeAt(0);
      return code <= 0x1f || (code >= 0x7f && code <= 0x9f) ? " " : ch;
    })
    .join("");

  let cleaned = withoutControlChars
    .replace(/[\u200B-\u200D\uFEFF]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,.;:\-_]+|[\s,.;:\-_]+$/g, "");

  if (!cleaned) {
    return "";
  }

  const lettersOnly = cleaned.replace(/[^\p{L}]/gu, "");
  const hasNonAscii = [...cleaned].some((ch) => ch.charCodeAt(0) > 0x7f);
  const isAllUpperInput =
    lettersOnly.length > 0 &&
    cleaned === cleaned.toLocaleUpperCase("vi-VN") &&
    (lettersOnly.length > 4 || /\s/.test(cleaned) || hasNonAscii);

  if (isAllUpperInput) {
    cleaned = cleaned.toLocaleLowerCase("vi-VN");
  }

  return cleaned
    .split(" ")
    .map((word, index) => {
      if (index === 0) {
        if (
          HYPHENATED_PROPER_PATTERN.test(word) ||
          (!isAllUpperInput && SHORT_ACRONYM_PATTERN.test(word))
        ) {
          return word;
        }
        const chars = [...word];
        if (chars.length === 0) return "";
        const first = chars[0];
        const rest = chars.slice(1).join("");
        if (/^\p{L}$/u.test(first)) {
          return (
            first.toLocaleUpperCase("vi-VN") +
            rest.toLocaleLowerCase("vi-VN")
          );
        }
        return word;
      }

      if (
        !isAllUpperInput &&
        (SHORT_ACRONYM_PATTERN.test(word) ||
          HYPHENATED_PROPER_PATTERN.test(word))
      ) {
        return word;
      }
      return word.toLocaleLowerCase("vi-VN");
    })
    .join(" ");
}

/**
 * Fold Vietnamese diacritics (including đ/Đ), lowercase, and collapse inner whitespace
 * for accent-insensitive full-text search matching.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeSearchText(value) {
  if (typeof value !== "string") {
    return "";
  }
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extract normalized alphanumeric search tokens for PostgreSQL prefix `tsquery` (`token:*`).
 * @param {unknown} value
 * @returns {string[]}
 */
export function tokenizeSearchQuery(value) {
  const normalized = normalizeSearchText(value);
  if (!normalized) {
    return [];
  }
  return normalized.split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * Check whether a password matches the user's normalized email or full name (case-insensitive).
 * @param {string} password
 * @param {{ email?: string | null, fullName?: string | null }} identity
 * @returns {boolean}
 */
export function isPasswordEqualToIdentity(password, { email, fullName } = {}) {
  const lowered = password.toLowerCase();
  if (typeof email === "string" && email.trim().length > 0) {
    if (lowered === normalizeEmail(email)) {
      return true;
    }
  }
  if (typeof fullName === "string" && fullName.trim().length > 0) {
    if (lowered === normalizeFullName(fullName).toLowerCase()) {
      return true;
    }
  }
  return false;
}

export const CINEMA_TIME_ZONE = "Asia/Ho_Chi_Minh";

const cinemaDateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: CINEMA_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const cinemaTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: CINEMA_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * Parse a Date or timestamp string into a valid Date instance.
 * @param {Date | string} instant
 * @returns {Date}
 */
function parseCinemaInstant(instant) {
  const date = instant instanceof Date ? new Date(instant.getTime()) : new Date(instant);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError("Invalid cinema instant");
  }
  return date;
}

/**
 * Extract zero-padded `day`, `month`, and `year` parts in `Asia/Ho_Chi_Minh`.
 * @param {Date | string} instant
 * @returns {{ day: string, month: string, year: string }}
 */
function getCinemaDateParts(instant) {
  const parts = cinemaDateFormatter.formatToParts(parseCinemaInstant(instant));
  const day = parts.find((part) => part.type === "day")?.value ?? "";
  const month = parts.find((part) => part.type === "month")?.value ?? "";
  const year = parts.find((part) => part.type === "year")?.value ?? "";
  return { day, month, year };
}

/**
 * Format an instant as `DD/MM/YYYY` in `Asia/Ho_Chi_Minh` (`ARC-07`).
 * @param {Date | string} instant
 * @returns {string}
 */
export function formatCinemaDate(instant) {
  const { day, month, year } = getCinemaDateParts(instant);
  return `${day}/${month}/${year}`;
}

/**
 * Format an instant (defaulting to current time) as `YYYY-MM-DD` in `Asia/Ho_Chi_Minh` (`ARC-07`).
 * @param {Date | string} [instant]
 * @returns {string}
 */
export function formatCinemaIsoDate(instant = new Date()) {
  const { day, month, year } = getCinemaDateParts(instant);
  return `${year}-${month}-${day}`;
}

/**
 * Format an instant as `HH:mm` (24-hour) in `Asia/Ho_Chi_Minh` (`ARC-07`).
 * @param {Date | string} instant
 * @returns {string}
 */
export function formatCinemaTime(instant) {
  const parts = cinemaTimeFormatter.formatToParts(parseCinemaInstant(instant));
  const hour = parts.find((part) => part.type === "hour")?.value;
  const minute = parts.find((part) => part.type === "minute")?.value;
  return `${hour}:${minute}`;
}
