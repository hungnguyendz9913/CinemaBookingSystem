import { describe, expect, it } from "vitest";
import {
  CATALOG_STATUSES,
  CATALOG_STATUS_LIST,
  CLUSTER_SCOPED_ROLES,
  ERROR_CODES,
  ERROR_CODE_LIST,
  NOTIFICATION_TEMPLATE_TYPES,
  OPERATIONAL_ROLES,
  ROLES,
  ROLE_LIST,
  S2S_CONTRACTS,
  createErrorEnvelope,
  isClusterScopedRole,
  isValidRole,
} from "@cinema-booking-system/shared/contracts";

describe("packages/shared contracts", () => {
  it("exposes the four canonical system roles as frozen constants", () => {
    expect(ROLES).toEqual({
      CUSTOMER: "customer",
      STAFF: "staff",
      MANAGER: "manager",
      ADMIN: "admin",
    });
    expect(ROLE_LIST).toEqual(["customer", "staff", "manager", "admin"]);
    expect(Object.isFrozen(ROLES)).toBe(true);
    expect(Object.isFrozen(ROLE_LIST)).toBe(true);
  });

  it("classifies operational and cluster-scoped roles accurately", () => {
    expect(OPERATIONAL_ROLES).toEqual(["staff", "manager", "admin"]);
    expect(CLUSTER_SCOPED_ROLES).toEqual(["staff", "manager"]);
    expect(isClusterScopedRole("staff")).toBe(true);
    expect(isClusterScopedRole("manager")).toBe(true);
    expect(isClusterScopedRole("admin")).toBe(false);
    expect(isClusterScopedRole("customer")).toBe(false);
  });

  it("validates canonical role strings and rejects guest or unknown roles", () => {
    expect(isValidRole("customer")).toBe(true);
    expect(isValidRole("admin")).toBe(true);
    expect(isValidRole("guest")).toBe(false);
    expect(isValidRole("superadmin")).toBe(false);
    expect(isValidRole("")).toBe(false);
  });

  it("exposes all required UPPER_SNAKE_CASE error codes", () => {
    const required = [
      "BAD_REQUEST",
      "VALIDATION_ERROR",
      "AUTH_VERIFICATION_INVALID",
      "AUTH_TOKEN_EXPIRED",
      "AUTH_SESSION_REVOKED",
      "AUTH_INVALID_CREDENTIALS",
      "AUTH_UNAUTHORIZED",
      "AUTH_REFRESH_INVALID",
      "AUTH_TOKEN_REUSED",
      "AUTH_ACCOUNT_LOCKED",
      "AUTH_FORBIDDEN",
      "AUTH_ORIGIN_FORBIDDEN",
      "RESOURCE_NOT_FOUND",
      "CONFLICT",
      "CATALOG_IN_USE",
      "PAYLOAD_TOO_LARGE",
      "RATE_LIMIT_EXCEEDED",
      "INTERNAL_ERROR",
    ];
    for (const code of required) {
      expect(ERROR_CODES[code]).toBe(code);
      expect(ERROR_CODE_LIST).toContain(code);
    }
  });

  it("exposes frozen canonical catalog status constants", () => {
    expect(CATALOG_STATUSES).toEqual({
      ACTIVE: "active",
      ARCHIVED: "archived",
    });
    expect(CATALOG_STATUS_LIST).toEqual(["active", "archived"]);
    expect(Object.isFrozen(CATALOG_STATUSES)).toBe(true);
    expect(Object.isFrozen(CATALOG_STATUS_LIST)).toBe(true);
  });

  it("createErrorEnvelope builds uniform error payload without details when omitted", () => {
    const envelope = createErrorEnvelope({
      code: ERROR_CODES.AUTH_UNAUTHORIZED,
      message: "Authentication required",
      requestId: "req-123",
    });
    expect(envelope).toEqual({
      code: "AUTH_UNAUTHORIZED",
      message: "Authentication required",
      requestId: "req-123",
    });
    expect("details" in envelope).toBe(false);
  });

  it("createErrorEnvelope includes details when non-empty array is passed", () => {
    const envelope = createErrorEnvelope({
      code: ERROR_CODES.VALIDATION_ERROR,
      message: "Invalid input",
      requestId: "req-456",
      details: [{ field: "email", message: "Invalid email address" }],
    });
    expect(envelope).toEqual({
      code: "VALIDATION_ERROR",
      message: "Invalid input",
      requestId: "req-456",
      details: [{ field: "email", message: "Invalid email address" }],
    });
  });

  it("createErrorEnvelope omits empty details array", () => {
    const envelope = createErrorEnvelope({
      code: ERROR_CODES.BAD_REQUEST,
      message: "Malformed JSON",
      requestId: "req-789",
      details: [],
    });
    expect("details" in envelope).toBe(false);
  });

  it("defines canonical notification template types matching database-design.md §4.2", () => {
    expect(Object.values(NOTIFICATION_TEMPLATE_TYPES)).toEqual([
      "email_verification",
      "operational_invitation",
      "booking_lookup_otp",
      "ticket_e_tickets",
      "password_reset",
      "email_change_confirmation",
      "credential_change_notice",
    ]);
  });

  it("defines frozen S2S contract constants matching SEC-07 and API Design §7.2", () => {
    expect(S2S_CONTRACTS).toEqual({
      CORE_SERVICE_ISSUER: "core-service",
      CORE_SERVICE_AUDIENCE: "core-service",
      NOTIFICATION_SERVICE_AUDIENCE: "notification-service",
      NOTIFICATION_READ_SCOPE: "notification:read",
      NOTIFICATION_WRITE_SCOPE: "notification:write",
      PAYMENT_SERVICE_AUDIENCE: "payment-service",
      PAYMENT_SERVICE_ISSUER: "payment-service",
      PAYMENT_READ_SCOPE: "payment:read",
      PAYMENT_WRITE_SCOPE: "payment:write",
      PAYMENT_EVENTS_WRITE_SCOPE: "payment-events:write",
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
    expect(Object.isFrozen(S2S_CONTRACTS)).toBe(true);
  });
});
