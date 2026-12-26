import { Writable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  ERROR_CODES,
  NOTIFICATION_TEMPLATE_TYPES,
  ROLES,
} from "@cinema-booking-system/shared/contracts";
import { createLogger } from "../../src/config/logger.js";
import { buildNotificationJobBody } from "../../src/workers/outbox-worker.js";
import {
  canCustomerChangeEmail,
  createAccountService,
  toBookingHistoryItemDto,
  toProfileDto,
} from "../../src/services/account-service.js";

describe("Core account-service unit logic & outbox payload shaping (DEV-03-01, QA-01)", () => {
  it("computes canCustomerChangeEmail true only for verified, unlocked Customer with local password", () => {
    expect(
      canCustomerChangeEmail({
        role_code: ROLES.CUSTOMER,
        is_locked: false,
        email_verified_at: new Date(),
        password_hash: "$2b$10$hash",
      }),
    ).toBe(true);

    // Google-only Customer (no password_hash)
    expect(
      canCustomerChangeEmail({
        role_code: ROLES.CUSTOMER,
        is_locked: false,
        email_verified_at: new Date(),
        password_hash: null,
      }),
    ).toBe(false);

    // Locked or unverified or operational account
    expect(
      canCustomerChangeEmail({
        role_code: ROLES.CUSTOMER,
        is_locked: true,
        email_verified_at: new Date(),
        password_hash: "$2b$10$hash",
      }),
    ).toBe(false);
    expect(
      canCustomerChangeEmail({
        role_code: ROLES.ADMIN,
        is_locked: false,
        email_verified_at: new Date(),
        password_hash: "$2b$10$hash",
      }),
    ).toBe(false);
  });

  it("shapes ACC-01 Profile DTO with live pendingEmailChange and omits sensitive columns", () => {
    const now = new Date("2026-12-20T11:00:00Z");
    const dto = toProfileDto(
      {
        id: "u-1",
        full_name: "An Nguyen",
        email: "an@example.test",
        email_verified_at: new Date("2026-12-01T00:00:00Z"),
        phone: "+84901234567",
        password_hash: "secret-bcrypt-hash",
        role_code: ROLES.CUSTOMER,
        is_locked: false,
        session_version: 2,
      },
      {
        status: "pending",
        issued_session_version: 2,
        expires_at: new Date("2026-12-20T11:30:00Z"),
        current_confirmed_at: new Date("2026-12-20T11:05:00Z"),
        proposed_confirmed_at: null,
        proposed_email: "hidden@example.test",
        current_proof_hash: "hash1",
        proposed_proof_hash: "hash2",
      },
      now,
    );

    expect(dto).toEqual({
      fullName: "An Nguyen",
      email: "an@example.test",
      emailVerified: true,
      phone: "+84901234567",
      canChangeEmail: true,
      pendingEmailChange: {
        status: "pending",
        expiresAt: "2026-12-20T11:30:00.000Z",
        confirmed: { current: true, proposed: false },
      },
      googleAccount: {
        linked: false,
        linkedAt: null,
        canLink: false,
      },
    });
    expect("password_hash" in dto).toBe(false);
    expect("session_version" in dto).toBe(false);
    expect("proposedEmail" in (dto.pendingEmailChange ?? {})).toBe(false);
    expect("providerSubject" in (dto.googleAccount ?? {})).toBe(false);

    const linkedDto = toProfileDto(
      {
        id: "u-1",
        full_name: "An Nguyen",
        email: "an@example.test",
        email_verified_at: new Date("2026-12-01T00:00:00Z"),
        phone: null,
        password_hash: "secret-bcrypt-hash",
        role_code: ROLES.CUSTOMER,
        is_locked: false,
        session_version: 2,
      },
      null,
      now,
      {
        googleIdentity: /** @type {any} */ ({
          created_at: new Date("2026-12-10T09:00:00Z"),
          provider_subject: "sub-must-never-leak",
        }),
        googleOAuthEnabled: true,
      },
    );
    expect(linkedDto.googleAccount).toEqual({
      linked: true,
      linkedAt: "2026-12-10T09:00:00.000Z",
      canLink: false,
    });
    expect("providerSubject" in linkedDto.googleAccount).toBe(false);
    expect("provider_subject" in linkedDto.googleAccount).toBe(false);

    const eligibleUnlinkedDto = toProfileDto(
      {
        id: "u-1",
        full_name: "An Nguyen",
        email: "an@example.test",
        email_verified_at: new Date("2026-12-01T00:00:00Z"),
        phone: null,
        password_hash: "secret-bcrypt-hash",
        role_code: ROLES.CUSTOMER,
        is_locked: false,
        session_version: 2,
      },
      null,
      now,
      { googleIdentity: null, googleOAuthEnabled: true },
    );
    expect(eligibleUnlinkedDto.googleAccount).toEqual({
      linked: false,
      linkedAt: null,
      canLink: true,
    });
  });

  it("suppresses expired or stale-session pendingEmailChange in Profile DTO", () => {
    const baseUser = {
      id: "u-1",
      full_name: "An",
      email: "an@example.test",
      email_verified_at: new Date("2026-12-01T00:00:00Z"),
      phone: null,
      password_hash: "hash",
      role_code: ROLES.CUSTOMER,
      is_locked: false,
      session_version: 3,
    };

    const expiredDto = toProfileDto(
      baseUser,
      {
        status: "pending",
        issued_session_version: 3,
        expires_at: new Date("2026-12-20T10:59:59Z"),
        current_confirmed_at: null,
        proposed_confirmed_at: null,
      },
      new Date("2026-12-20T11:00:00Z"),
    );
    expect(expiredDto.pendingEmailChange).toBeNull();

    const staleVersionDto = toProfileDto(
      baseUser,
      {
        status: "pending",
        issued_session_version: 2,
        expires_at: new Date("2026-12-20T11:30:00Z"),
        current_confirmed_at: null,
        proposed_confirmed_at: null,
      },
      new Date("2026-12-20T11:00:00Z"),
    );
    expect(staleVersionDto.pendingEmailChange).toBeNull();
  });

  it("maps BookingHistoryItem DTO distinguishing unpriced drafts (null) from priced bookings (integer)", () => {
    const priced = toBookingHistoryItemDto(
      {
        id: "00000000-0000-4000-8000-000000000006",
        movie_title: "River",
        cinema_name: "Riverside",
        scheduled_start: new Date("2026-12-20T12:00:00Z"),
        status: "confirmed",
        is_locked: true,
        total_amount_vnd: "90000",
        has_priced_selection: true,
      },
      ["A5", "A6"],
    );
    expect(priced).toEqual({
      id: "00000000-0000-4000-8000-000000000006",
      movieTitle: "River",
      cinemaName: "Riverside",
      scheduledStart: "2026-12-20T12:00:00.000Z",
      seatLabels: ["A5", "A6"],
      totalVnd: 90000,
      status: "confirmed",
    });

    const unpricedDraft = toBookingHistoryItemDto(
      {
        id: "00000000-0000-4000-8000-000000000007",
        movie_title: "River",
        cinema_name: "Riverside",
        scheduled_start: new Date("2026-12-20T12:00:00Z"),
        status: "pending",
        is_locked: false,
        total_amount_vnd: "0",
        has_priced_selection: false,
      },
      ["B1"],
    );
    expect(unpricedDraft.totalVnd).toBeNull();
  });

  it("rejects a profile edit if the session changed while waiting for the user lock", async () => {
    const repository = {
      findUserProfileByIdForUpdate: vi.fn().mockResolvedValue({
        session_version: 2,
        role_code: ROLES.CUSTOMER,
        is_locked: false,
        email_verified_at: new Date(),
      }),
      updateUserProfile: vi
        .fn()
        .mockResolvedValue({ full_name: "Old session" }),
      findOpenEmailChangeByUserId: vi.fn(),
    };
    const service = createAccountService({
      db: /** @type {any} */ ({ transaction: (run) => run({}) }),
      config: /** @type {any} */ ({
        OUTBOX_ENCRYPTION_KEY: "k1:" + "ab".repeat(32),
      }),
      repository: /** @type {any} */ (repository),
    });
    await expect(
      service.updateProfile({
        userId: "owner",
        sessionVersion: 1,
        fullName: "Old session",
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.AUTH_SESSION_REVOKED });
    expect(repository.updateUserProfile).not.toHaveBeenCalled();
  });

  it("rejects Google-only accounts on requestEmailChange with 403 AUTH_FORBIDDEN", async () => {
    const fakeRepo = {
      findUserProfileById: vi.fn().mockResolvedValue({
        id: "u-oauth",
        email: "oauth@example.test",
        full_name: "OAuth User",
        phone: null,
        password_hash: null,
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date(),
        session_version: 1,
        is_locked: false,
      }),
    };
    const service = createAccountService({
      db: /** @type {any} */ ({}),
      config: /** @type {any} */ ({
        APP_ORIGIN: "http://localhost:3000",
        OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
        RATE_LIMIT_EMAIL_COOLDOWN_SECONDS: 60,
        RATE_LIMIT_EMAIL_HOURLY_MAX: 5,
      }),
      repository: /** @type {any} */ (fakeRepo),
    });

    await expect(
      service.requestEmailChange({
        userId: "u-oauth",
        sessionVersion: 1,
        newEmail: "next@example.test",
        currentPassword: "AnyPassword123!",
        requestId: "req-1",
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.AUTH_FORBIDDEN,
    });
  });

  it("rejects wrong currentPassword on requestEmailChange with 422 VALIDATION_ERROR on currentPassword", async () => {
    const fakeRepo = {
      findUserProfileById: vi.fn().mockResolvedValue({
        id: "u-1",
        email: "an@example.test",
        full_name: "An",
        phone: null,
        password_hash: "hashed",
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date(),
        session_version: 1,
        is_locked: false,
      }),
    };
    const service = createAccountService({
      db: /** @type {any} */ ({}),
      config: /** @type {any} */ ({
        APP_ORIGIN: "http://localhost:3000",
        OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
        RATE_LIMIT_EMAIL_COOLDOWN_SECONDS: 60,
        RATE_LIMIT_EMAIL_HOURLY_MAX: 5,
      }),
      repository: /** @type {any} */ (fakeRepo),
      comparePassword: vi.fn().mockResolvedValue(false),
    });

    await expect(
      service.requestEmailChange({
        userId: "u-1",
        sessionVersion: 1,
        newEmail: "new@example.test",
        currentPassword: "WrongPassword!",
        requestId: "req-2",
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
      details: [expect.objectContaining({ field: "currentPassword" })],
    });
  });

  it("rejects same email address on requestEmailChange with 422 VALIDATION_ERROR on newEmail", async () => {
    const fakeRepo = {
      findUserProfileById: vi.fn().mockResolvedValue({
        id: "u-1",
        email: "an@example.test",
        full_name: "An",
        phone: null,
        password_hash: "hashed",
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date(),
        session_version: 1,
        is_locked: false,
      }),
    };
    const service = createAccountService({
      db: /** @type {any} */ ({}),
      config: /** @type {any} */ ({
        APP_ORIGIN: "http://localhost:3000",
        OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
        RATE_LIMIT_EMAIL_COOLDOWN_SECONDS: 60,
        RATE_LIMIT_EMAIL_HOURLY_MAX: 5,
      }),
      repository: /** @type {any} */ (fakeRepo),
      comparePassword: vi.fn().mockResolvedValue(true),
    });

    await expect(
      service.requestEmailChange({
        userId: "u-1",
        sessionVersion: 1,
        newEmail: "an@example.test",
        currentPassword: "DemoPassword123!",
        requestId: "req-3",
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
      details: [expect.objectContaining({ field: "newEmail" })],
    });
  });

  it("builds S2S-06 outbox request bodies accurately for all three notification template types", () => {
    const opId = "00000000-0000-4000-8000-000000000099";
    const userId = "00000000-0000-4000-8000-000000000001";

    expect(
      buildNotificationJobBody(
        {
          operation_id: opId,
          payload: {
            templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
            userId,
            sendBefore: "2026-12-20T11:30:00Z",
          },
        },
        {
          recipientEmail: "new@example.test",
          data: {
            mailbox: "proposed",
            confirmationUrl:
              "http://localhost:3000/account/confirm-email#proof=xyz",
          },
        },
      ),
    ).toEqual({
      deliveryId: opId,
      templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
      recipientEmail: "new@example.test",
      userId,
      sendBefore: "2026-12-20T11:30:00Z",
      data: {
        confirmationUrl:
          "http://localhost:3000/account/confirm-email#proof=xyz",
        mailbox: "proposed",
      },
    });

    expect(
      buildNotificationJobBody(
        {
          operation_id: opId,
          payload: {
            templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
            userId,
            sendBefore: "2026-12-21T11:30:00Z",
          },
        },
        {
          recipientEmail: "old@example.test",
          data: { change: "email_changed", changedAt: "2026-12-20T11:30:00Z" },
        },
      ),
    ).toEqual({
      deliveryId: opId,
      templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
      recipientEmail: "old@example.test",
      userId,
      sendBefore: "2026-12-21T11:30:00Z",
      data: {
        change: "email_changed",
        changedAt: "2026-12-20T11:30:00Z",
      },
    });
  });

  it("redacts account sensitive fields (currentPassword, proof, newEmail, confirmationUrl, phone) in Core logger", () => {
    /** @type {string[]} */
    const chunks = [];
    const destination = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(chunk.toString("utf8"));
        callback();
      },
    });
    const logger = createLogger({ level: "info", destination });
    logger.info({
      currentPassword: "SecretPassword123!",
      proof: "raw-proof-token-xyz",
      newEmail: "next@example.test",
      confirmationUrl: "http://localhost:3000/account/confirm-email#proof=abc",
      phone: "+84901234567",
      nested: {
        currentPassword: "SecretPassword123!",
        proof: "raw-proof-token-xyz",
        newEmail: "next@example.test",
        confirmationUrl:
          "http://localhost:3000/account/confirm-email#proof=abc",
        phone: "+84901234567",
      },
    });
    const serialized = chunks.join("");
    expect(serialized).not.toContain("SecretPassword123!");
    expect(serialized).not.toContain("raw-proof-token-xyz");
    expect(serialized).not.toContain("next@example.test");
    expect(serialized).not.toContain("#proof=abc");
    expect(serialized).not.toContain("+84901234567");
  });
});
