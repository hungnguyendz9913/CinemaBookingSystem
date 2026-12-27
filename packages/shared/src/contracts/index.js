export const ROLES = Object.freeze({
  CUSTOMER: "customer",
  STAFF: "staff",
  MANAGER: "manager",
  ADMIN: "admin",
});

/** @type {readonly ["customer", "staff", "manager", "admin"]} */
export const ROLE_LIST = Object.freeze([
  ROLES.CUSTOMER,
  ROLES.STAFF,
  ROLES.MANAGER,
  ROLES.ADMIN,
]);

/** @type {readonly ["staff", "manager", "admin"]} */
export const OPERATIONAL_ROLES = Object.freeze([
  ROLES.STAFF,
  ROLES.MANAGER,
  ROLES.ADMIN,
]);

/** @type {readonly ["staff", "manager"]} */
export const CLUSTER_SCOPED_ROLES = Object.freeze([
  ROLES.STAFF,
  ROLES.MANAGER,
]);

const ROLE_SET = new Set(ROLE_LIST);
const CLUSTER_SCOPED_ROLE_SET = new Set(CLUSTER_SCOPED_ROLES);

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidRole(value) {
  return typeof value === "string" && ROLE_SET.has(/** @type {any} */ (value));
}

/**
 * @param {unknown} role
 * @returns {boolean}
 */
export function isClusterScopedRole(role) {
  return (
    typeof role === "string" &&
    CLUSTER_SCOPED_ROLE_SET.has(/** @type {any} */ (role))
  );
}

export const CATALOG_STATUSES = Object.freeze({
  ACTIVE: "active",
  ARCHIVED: "archived",
});

/** @type {readonly ["active", "archived"]} */
export const CATALOG_STATUS_LIST = Object.freeze([
  CATALOG_STATUSES.ACTIVE,
  CATALOG_STATUSES.ARCHIVED,
]);

export const BOOKING_STATUSES = Object.freeze({
  PENDING: "pending",
  CONFIRMED: "confirmed",
  EXPIRED: "expired",
  CANCELLED: "cancelled",
});

/** @type {readonly ["pending", "confirmed", "expired", "cancelled"]} */
export const BOOKING_STATUS_LIST = Object.freeze([
  BOOKING_STATUSES.PENDING,
  BOOKING_STATUSES.CONFIRMED,
  BOOKING_STATUSES.EXPIRED,
  BOOKING_STATUSES.CANCELLED,
]);

export const SHOWTIME_STATUSES = Object.freeze({
  DRAFT: "draft",
  ON_SALE: "on_sale",
  STARTED: "started",
  COMPLETED: "completed",
});

/** @type {readonly ["draft", "on_sale", "started", "completed"]} */
export const SHOWTIME_STATUS_LIST = Object.freeze([
  SHOWTIME_STATUSES.DRAFT,
  SHOWTIME_STATUSES.ON_SALE,
  SHOWTIME_STATUSES.STARTED,
  SHOWTIME_STATUSES.COMPLETED,
]);

export const SHOWTIME_FORMATS = Object.freeze({
  TWO_D: "2d",
  THREE_D: "3d",
  IMAX: "imax",
});

/** @type {readonly ["2d", "3d", "imax"]} */
export const SHOWTIME_FORMAT_LIST = Object.freeze([
  SHOWTIME_FORMATS.TWO_D,
  SHOWTIME_FORMATS.THREE_D,
  SHOWTIME_FORMATS.IMAX,
]);

export const TIME_SLOTS = Object.freeze({
  MORNING: "morning",
  AFTERNOON: "afternoon",
  EVENING: "evening",
  LATE: "late",
});

/** @type {readonly ["morning", "afternoon", "evening", "late"]} */
export const TIME_SLOT_LIST = Object.freeze([
  TIME_SLOTS.MORNING,
  TIME_SLOTS.AFTERNOON,
  TIME_SLOTS.EVENING,
  TIME_SLOTS.LATE,
]);

export const DISCOVERY_SORT_OPTIONS = Object.freeze({
  NEXT_SHOWTIME: "nextShowtime",
  TITLE: "title",
});

/** @type {readonly ["nextShowtime", "title"]} */
export const DISCOVERY_SORT_OPTION_LIST = Object.freeze([
  DISCOVERY_SORT_OPTIONS.NEXT_SHOWTIME,
  DISCOVERY_SORT_OPTIONS.TITLE,
]);

export const ERROR_CODES = Object.freeze({
  BAD_REQUEST: "BAD_REQUEST",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  AUTH_VERIFICATION_INVALID: "AUTH_VERIFICATION_INVALID",
  AUTH_TOKEN_EXPIRED: "AUTH_TOKEN_EXPIRED",
  AUTH_SESSION_REVOKED: "AUTH_SESSION_REVOKED",
  AUTH_INVALID_CREDENTIALS: "AUTH_INVALID_CREDENTIALS",
  AUTH_UNAUTHORIZED: "AUTH_UNAUTHORIZED",
  AUTH_REFRESH_INVALID: "AUTH_REFRESH_INVALID",
  AUTH_TOKEN_REUSED: "AUTH_TOKEN_REUSED",
  AUTH_ACCOUNT_LOCKED: "AUTH_ACCOUNT_LOCKED",
  AUTH_FORBIDDEN: "AUTH_FORBIDDEN",
  AUTH_ORIGIN_FORBIDDEN: "AUTH_ORIGIN_FORBIDDEN",
  AUTH_OAUTH_INVALID: "AUTH_OAUTH_INVALID",
  AUTH_OAUTH_CANCELLED: "AUTH_OAUTH_CANCELLED",
  AUTH_OAUTH_INELIGIBLE: "AUTH_OAUTH_INELIGIBLE",
  AUTH_OAUTH_LINK_CONFLICT: "AUTH_OAUTH_LINK_CONFLICT",
  AUTH_OAUTH_UNAVAILABLE: "AUTH_OAUTH_UNAVAILABLE",
  RESOURCE_NOT_FOUND: "RESOURCE_NOT_FOUND",
  CONFLICT: "CONFLICT",
  LAYOUT_VERSION_CONFLICT: "LAYOUT_VERSION_CONFLICT",
  IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
  OPERATION_PENDING: "OPERATION_PENDING",
  BOOKING_VERSION_CONFLICT: "BOOKING_VERSION_CONFLICT",
  QUOTE_CHANGED: "QUOTE_CHANGED",
  CHECKOUT_LOCKED: "CHECKOUT_LOCKED",
  HOLD_EXPIRED: "HOLD_EXPIRED",
  INVALID_SEAT_SELECTION: "INVALID_SEAT_SELECTION",
  SEAT_UNAVAILABLE: "SEAT_UNAVAILABLE",
  SHOWTIME_CLOSED: "SHOWTIME_CLOSED",
  CATALOG_IN_USE: "CATALOG_IN_USE",
  PRICE_TABLE_UNAVAILABLE: "PRICE_TABLE_UNAVAILABLE",
  PRICE_TABLE_CONFLICT: "PRICE_TABLE_CONFLICT",
  COMBO_UNAVAILABLE: "COMBO_UNAVAILABLE",
  TICKET_INVALID: "TICKET_INVALID",
  TICKET_WRONG_SHOWTIME: "TICKET_WRONG_SHOWTIME",
  TICKET_ALREADY_CHECKED_IN: "TICKET_ALREADY_CHECKED_IN",
  TICKET_CANCELLED: "TICKET_CANCELLED",
  PAYLOAD_TOO_LARGE: "PAYLOAD_TOO_LARGE",
  RATE_LIMIT_EXCEEDED: "RATE_LIMIT_EXCEEDED",
  INTERNAL_ERROR: "INTERNAL_ERROR",
});

export const ERROR_CODE_LIST = Object.freeze(Object.values(ERROR_CODES));

export const INT32_BOUNDS = Object.freeze({
  MIN: -2147483648,
  MAX: 2147483647,
});

export const SCREENING_FORMATS = Object.freeze({
  TWO_D: "2d",
  THREE_D: "3d",
  IMAX: "imax",
});

/** @type {readonly ["2d", "3d", "imax"]} */
export const SCREENING_FORMAT_LIST = Object.freeze([
  SCREENING_FORMATS.TWO_D,
  SCREENING_FORMATS.THREE_D,
  SCREENING_FORMATS.IMAX,
]);

export const DAY_TYPES = Object.freeze({
  WEEKDAY: "weekday",
  WEEKEND: "weekend",
  HOLIDAY: "holiday",
});

/** @type {readonly ["weekday", "weekend", "holiday"]} */
export const DAY_TYPE_LIST = Object.freeze([
  DAY_TYPES.WEEKDAY,
  DAY_TYPES.WEEKEND,
  DAY_TYPES.HOLIDAY,
]);

export const SEAT_TYPES = Object.freeze({
  REGULAR: "regular",
  VIP: "vip",
  COUPLE: "couple",
});

/** @type {readonly ["regular", "vip", "couple"]} */
export const SEAT_TYPE_LIST = Object.freeze([
  SEAT_TYPES.REGULAR,
  SEAT_TYPES.VIP,
  SEAT_TYPES.COUPLE,
]);

export const TICKET_STATUSES = Object.freeze({
  VALID: "valid",
  CHECKED_IN: "checked_in",
  CANCELLED: "cancelled",
});

/** @type {readonly ["valid", "checked_in", "cancelled"]} */
export const TICKET_STATUS_LIST = Object.freeze([
  TICKET_STATUSES.VALID,
  TICKET_STATUSES.CHECKED_IN,
  TICKET_STATUSES.CANCELLED,
]);

export const PRICE_RESOLUTION_STATUSES = Object.freeze({
  RESOLVED: "resolved",
  NO_MATCH: "no_match",
  AMBIGUOUS: "ambiguous",
});

/** @type {readonly ["resolved", "no_match", "ambiguous"]} */
export const PRICE_RESOLUTION_STATUS_LIST = Object.freeze([
  PRICE_RESOLUTION_STATUSES.RESOLVED,
  PRICE_RESOLUTION_STATUSES.NO_MATCH,
  PRICE_RESOLUTION_STATUSES.AMBIGUOUS,
]);

export const NOTIFICATION_TEMPLATE_TYPES = Object.freeze({
  EMAIL_VERIFICATION: "email_verification",
  OPERATIONAL_INVITATION: "operational_invitation",
  BOOKING_LOOKUP_OTP: "booking_lookup_otp",
  TICKET_E_TICKETS: "ticket_e_tickets",
  PASSWORD_RESET: "password_reset",
  EMAIL_CHANGE_CONFIRMATION: "email_change_confirmation",
  CREDENTIAL_CHANGE_NOTICE: "credential_change_notice",
});

export const NOTIFICATION_TEMPLATE_TYPE_LIST = Object.freeze(
  Object.values(NOTIFICATION_TEMPLATE_TYPES),
);

export const S2S_CONTRACTS = Object.freeze({
  CORE_SERVICE_ISSUER: "core-service",
  CORE_SERVICE_AUDIENCE: "core-service",
  PAYMENT_SERVICE_ISSUER: "payment-service",
  PAYMENT_EVENTS_WRITE_SCOPE: "payment-events:write",
  NOTIFICATION_SERVICE_AUDIENCE: "notification-service",
  NOTIFICATION_READ_SCOPE: "notification:read",
  NOTIFICATION_WRITE_SCOPE: "notification:write",
  PAYMENT_SERVICE_AUDIENCE: "payment-service",
  PAYMENT_READ_SCOPE: "payment:read",
  PAYMENT_WRITE_SCOPE: "payment:write",
  MAX_JWT_TTL_SECONDS: 60,
  EMAIL_VERIFICATION_EVENT_TYPE: "email_verification.requested",
  OPERATIONAL_INVITATION_EVENT_TYPE: "operational_invitation.requested",
  TICKET_E_TICKETS_EVENT_TYPE: "ticket_e_tickets.requested",
  PASSWORD_RESET_EVENT_TYPE: "password_reset.requested",
  EMAIL_CHANGE_CONFIRMATION_EVENT_TYPE:
    "email_change_confirmation.requested",
  CREDENTIAL_CHANGE_NOTICE_EVENT_TYPE:
    "credential_change_notice.requested",
});

export const REPORT_TIME_ZONE = "Asia/Ho_Chi_Minh";

export const REPORT_GROUP_BY = Object.freeze({
  MOVIE: "movie",
  CINEMA: "cinema",
  DATE: "date",
  CINEMA_MOVIE: "cinema_movie",
});

/** @type {readonly ["movie", "cinema", "date", "cinema_movie"]} */
export const REPORT_GROUP_BY_LIST = Object.freeze([
  REPORT_GROUP_BY.MOVIE,
  REPORT_GROUP_BY.CINEMA,
  REPORT_GROUP_BY.DATE,
  REPORT_GROUP_BY.CINEMA_MOVIE,
]);

/** @type {readonly ["on_sale", "started", "completed"]} */
export const REPORT_INCLUDED_SHOWTIME_STATUSES = Object.freeze([
  "on_sale",
  "started",
  "completed",
]);

/**
 * Build a uniform REST error envelope per system-architecture.md §5.2 & OPS-02.
 * @param {{ code: string, message: string, requestId: string, details?: Array<{ field: string, message: string }> }} params
 */
export function createErrorEnvelope({ code, message, requestId, details }) {
  /** @type {{ code: string, message: string, requestId: string, details?: Array<{ field: string, message: string }> }} */
  const envelope = { code, message, requestId };
  if (Array.isArray(details) && details.length > 0) {
    envelope.details = details;
  }
  return envelope;
}
