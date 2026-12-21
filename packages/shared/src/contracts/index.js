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
  RESOURCE_NOT_FOUND: "RESOURCE_NOT_FOUND",
  CONFLICT: "CONFLICT",
  LAYOUT_VERSION_CONFLICT: "LAYOUT_VERSION_CONFLICT",
  IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
  OPERATION_PENDING: "OPERATION_PENDING",
  BOOKING_VERSION_CONFLICT: "BOOKING_VERSION_CONFLICT",
  CHECKOUT_LOCKED: "CHECKOUT_LOCKED",
  HOLD_EXPIRED: "HOLD_EXPIRED",
  INVALID_SEAT_SELECTION: "INVALID_SEAT_SELECTION",
  SEAT_UNAVAILABLE: "SEAT_UNAVAILABLE",
  SHOWTIME_CLOSED: "SHOWTIME_CLOSED",
  CATALOG_IN_USE: "CATALOG_IN_USE",
  PAYLOAD_TOO_LARGE: "PAYLOAD_TOO_LARGE",
  RATE_LIMIT_EXCEEDED: "RATE_LIMIT_EXCEEDED",
  INTERNAL_ERROR: "INTERNAL_ERROR",
});

export const ERROR_CODE_LIST = Object.freeze(Object.values(ERROR_CODES));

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
  NOTIFICATION_SERVICE_AUDIENCE: "notification-service",
  NOTIFICATION_WRITE_SCOPE: "notification:write",
  MAX_JWT_TTL_SECONDS: 60,
  EMAIL_VERIFICATION_EVENT_TYPE: "email_verification.requested",
});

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
