import { Writable } from "node:stream";
import bcrypt from "bcrypt";
import { describe, expect, it, vi } from "vitest";
import {
  ERROR_CODES,
  NOTIFICATION_TEMPLATE_TYPES,
  ROLES,
  S2S_CONTRACTS,
} from "@cinema-booking-system/shared/contracts";
import { createLogger } from "../../src/config/logger.js";
import {
  decryptOutboxSecret,
  parseEncryptionKey,
} from "../../src/services/payload-crypto.js";

const TEST_OUTBOX_KEY = `k1:${"ab".repeat(32)}`;
const TEST_CONFIG = /** @type {any} */ ({
  NODE_ENV: "test",
  APP_ORIGIN: "http://localhost:3000",
  OUTBOX_ENCRYPTION_KEY: TEST_OUTBOX_KEY,
  RATE_LIMIT_HMAC_KEY: "3".repeat(48),
});

async function loadServiceModule() {
  try {
    return await import("../../src/services/password-management-service.js");
  } catch {
    return null;
  }
}

function buildMockDb() {
  const trx = /** @type {any} */ ({});
  return {
    trx,
    db: /** @type {any} */ ({
      async transaction(fn) {
        return fn(trx);
      },
    }),
  };
}

describe("Core password-management unit tests (CRD-01, SEC-09)", () => {
  it("redacts currentPassword, newPassword, token, resetUrl, and email in Core Pino logs (SEC-09)", () => {
    /** @type {string[]} */
    const lines = [];
    const destination = new Writable({
      write(chunk, _enc, cb) {
        lines.push(chunk.toString("utf8"));
        cb();
      },
    });
    const logger = createLogger({ level: "info", destination });
    logger.info(
      {
        currentPassword: "CurrentSecretPassword1!",
        newPassword: "NewSecretPassword2!",
        body: {
          currentPassword: "NestedCurrentPassword1!",
          newPassword: "NestedNewPassword2!",
          token: "raw-reset-token-secret",
          resetUrl: "http://localhost:3000/reset-password#token=secret123",
          email: "holder@cinema.local",
        },
      },
      "password change diagnostic",
    );

    const serialized = lines.join("\n");
    expect(serialized).not.toContain("CurrentSecretPassword1!");
    expect(serialized).not.toContain("NewSecretPassword2!");
    expect(serialized).not.toContain("NestedCurrentPassword1!");
    expect(serialized).not.toContain("NestedNewPassword2!");
    expect(serialized).not.toContain("raw-reset-token-secret");
    expect(serialized).not.toContain("holder@cinema.local");
    expect(serialized).toContain("[Redacted]");
  });

  it("rejects Google-only accounts (password_hash === null) with 403 AUTH_FORBIDDEN", async () => {
    const mod = await loadServiceModule();
    expect(mod?.createPasswordManagementService).toBeTypeOf("function");

    const { db } = buildMockDb();
    const repo = {
      findUserForPasswordChange: vi.fn().mockResolvedValue({
        id: "11111111-1111-4111-8111-111111111111",
        email: "google@cinema.local",
        full_name: "Google Customer",
        password_hash: null,
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date(),
        session_version: 1,
        is_locked: false,
      }),
    };

    const service = mod.createPasswordManagementService({
      db,
      config: TEST_CONFIG,
      repository: /** @type {any} */ (repo),
    });

    await expect(
      service.changePassword({
        userId: "11111111-1111-4111-8111-111111111111",
        expectedSessionVersion: 1,
        currentPassword: "OldPassword1!",
        newPassword: "NewPassword2!",
        requestId: "req-google-403",
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.AUTH_FORBIDDEN,
    });
  });

  it("rejects incorrect currentPassword with 401 AUTH_INVALID_CREDENTIALS without starting a write transaction", async () => {
    const mod = await loadServiceModule();
    expect(mod?.createPasswordManagementService).toBeTypeOf("function");

    const passwordHash = await bcrypt.hash("CorrectOldPassword1!", 10);
    const db = /** @type {any} */ ({
      transaction: vi.fn(),
    });
    const repo = {
      findUserForPasswordChange: vi.fn().mockResolvedValue({
        id: "11111111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        full_name: "Nguyễn Văn An",
        password_hash: passwordHash,
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date(),
        session_version: 2,
        is_locked: false,
      }),
    };

    const service = mod.createPasswordManagementService({
      db,
      config: TEST_CONFIG,
      repository: /** @type {any} */ (repo),
    });

    await expect(
      service.changePassword({
        userId: "11111111-1111-4111-8111-111111111111",
        expectedSessionVersion: 2,
        currentPassword: "WrongPassword99!",
        newPassword: "NewStrongPassword2!",
        requestId: "req-wrong-current",
      }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_INVALID_CREDENTIALS,
    });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("rejects newPassword matching email or full_name with 422 VALIDATION_ERROR", async () => {
    const mod = await loadServiceModule();
    expect(mod?.createPasswordManagementService).toBeTypeOf("function");

    const passwordHash = await bcrypt.hash("CorrectOldPassword1!", 10);
    const { db } = buildMockDb();
    const repo = {
      findUserForPasswordChange: vi.fn().mockResolvedValue({
        id: "11111111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        full_name: "Nguyễn Văn An",
        password_hash: passwordHash,
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date(),
        session_version: 1,
        is_locked: false,
      }),
    };

    const service = mod.createPasswordManagementService({
      db,
      config: TEST_CONFIG,
      repository: /** @type {any} */ (repo),
    });

    for (const badNewPassword of ["CUSTOMER@cinema.local", "Nguyễn Văn An"]) {
      await expect(
        service.changePassword({
          userId: "11111111-1111-4111-8111-111111111111",
          expectedSessionVersion: 1,
          currentPassword: "CorrectOldPassword1!",
          newPassword: badNewPassword,
          requestId: "req-identity-422",
        }),
      ).rejects.toMatchObject({
        statusCode: 422,
        code: ERROR_CODES.VALIDATION_ERROR,
      });
    }
  });

  it("rejects newPassword identical to currentPassword with 422 VALIDATION_ERROR (D-05)", async () => {
    const mod = await loadServiceModule();
    expect(mod?.createPasswordManagementService).toBeTypeOf("function");

    const passwordHash = await bcrypt.hash("SamePassword123!", 10);
    const { db } = buildMockDb();
    const repo = {
      findUserForPasswordChange: vi.fn().mockResolvedValue({
        id: "11111111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        full_name: "Nguyễn Văn An",
        password_hash: passwordHash,
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date(),
        session_version: 1,
        is_locked: false,
      }),
    };

    const service = mod.createPasswordManagementService({
      db,
      config: TEST_CONFIG,
      repository: /** @type {any} */ (repo),
    });

    await expect(
      service.changePassword({
        userId: "11111111-1111-4111-8111-111111111111",
        expectedSessionVersion: 1,
        currentPassword: "SamePassword123!",
        newPassword: "SamePassword123!",
        requestId: "req-same-422",
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
    });
  });

  it("rejects concurrent session_version mismatch under FOR UPDATE lock with 401 AUTH_SESSION_REVOKED", async () => {
    const mod = await loadServiceModule();
    expect(mod?.createPasswordManagementService).toBeTypeOf("function");

    const passwordHash = await bcrypt.hash("CorrectOldPassword1!", 10);
    const { db } = buildMockDb();
    const repo = {
      findUserForPasswordChange: vi.fn().mockResolvedValue({
        id: "11111111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        full_name: "Nguyễn Văn An",
        password_hash: passwordHash,
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date(),
        session_version: 3,
        is_locked: false,
      }),
      findUserByIdForUpdate: vi.fn().mockResolvedValue({
        id: "11111111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        full_name: "Nguyễn Văn An",
        password_hash: passwordHash,
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date(),
        session_version: 4, // bumped concurrently by another session/reset
        is_locked: false,
      }),
      updatePasswordAndBumpSessionVersion: vi.fn(),
    };

    const service = mod.createPasswordManagementService({
      db,
      config: TEST_CONFIG,
      repository: /** @type {any} */ (repo),
    });

    await expect(
      service.changePassword({
        userId: "11111111-1111-4111-8111-111111111111",
        expectedSessionVersion: 3,
        currentPassword: "CorrectOldPassword1!",
        newPassword: "NewStrongPassword2!",
        requestId: "req-race-version",
      }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_SESSION_REVOKED,
    });
    expect(repo.updatePasswordAndBumpSessionVersion).not.toHaveBeenCalled();
  });

  it("rejects account locked concurrently under FOR UPDATE lock with 401 AUTH_SESSION_REVOKED", async () => {
    const mod = await loadServiceModule();
    expect(mod?.createPasswordManagementService).toBeTypeOf("function");

    const passwordHash = await bcrypt.hash("CorrectOldPassword1!", 10);
    const { db } = buildMockDb();
    const repo = {
      findUserForPasswordChange: vi.fn().mockResolvedValue({
        id: "11111111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        full_name: "Nguyễn Văn An",
        password_hash: passwordHash,
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date(),
        session_version: 1,
        is_locked: false,
      }),
      findUserByIdForUpdate: vi.fn().mockResolvedValue({
        id: "11111111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        full_name: "Nguyễn Văn An",
        password_hash: passwordHash,
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date(),
        session_version: 1,
        is_locked: true,
      }),
      updatePasswordAndBumpSessionVersion: vi.fn(),
    };

    const service = mod.createPasswordManagementService({
      db,
      config: TEST_CONFIG,
      repository: /** @type {any} */ (repo),
    });

    await expect(
      service.changePassword({
        userId: "11111111-1111-4111-8111-111111111111",
        expectedSessionVersion: 1,
        currentPassword: "CorrectOldPassword1!",
        newPassword: "NewStrongPassword2!",
        requestId: "req-race-locked",
      }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_SESSION_REVOKED,
    });
    expect(repo.updatePasswordAndBumpSessionVersion).not.toHaveBeenCalled();
  });

  it("atomically updates password, bumps session_version, revokes sessions & open proofs, and enqueues encrypted credential_change_notice", async () => {
    const mod = await loadServiceModule();
    expect(mod?.createPasswordManagementService).toBeTypeOf("function");

    const oldHash = await bcrypt.hash("CorrectOldPassword1!", 10);
    const fixedNow = new Date("2026-12-25T10:00:00.000Z");
    const { db } = buildMockDb();
    const userRow = {
      id: "11111111-1111-4111-8111-111111111111",
      email: "customer@cinema.local",
      full_name: "Nguyễn Văn An",
      password_hash: oldHash,
      role_code: ROLES.CUSTOMER,
      email_verified_at: new Date("2026-12-20T00:00:00.000Z"),
      session_version: 2,
      is_locked: false,
    };
    const repo = {
      findUserForPasswordChange: vi.fn().mockResolvedValue(userRow),
      findUserByIdForUpdate: vi.fn().mockResolvedValue(userRow),
      getDbNow: vi.fn().mockResolvedValue(fixedNow),
      updatePasswordAndBumpSessionVersion: vi.fn().mockResolvedValue(undefined),
      revokeAllActiveRefreshTokensForUser: vi.fn().mockResolvedValue(undefined),
      revokeOutstandingAccountProofs: vi.fn().mockResolvedValue(undefined),
      insertOutboxEvent: vi.fn().mockResolvedValue({ id: "outbox-1" }),
    };

    const service = mod.createPasswordManagementService({
      db,
      config: TEST_CONFIG,
      repository: /** @type {any} */ (repo),
    });

    const result = await service.changePassword({
      userId: userRow.id,
      expectedSessionVersion: 2,
      currentPassword: "CorrectOldPassword1!",
      newPassword: "BrandNewPassword9!",
      requestId: "req-change-ok",
    });

    expect(result.message).toBeTruthy();
    expect(repo.updatePasswordAndBumpSessionVersion).toHaveBeenCalledTimes(1);
    const [, updateInput] =
      repo.updatePasswordAndBumpSessionVersion.mock.calls[0];
    expect(updateInput.userId).toBe(userRow.id);
    expect(
      await bcrypt.compare("BrandNewPassword9!", updateInput.passwordHash),
    ).toBe(true);

    expect(repo.revokeAllActiveRefreshTokensForUser).toHaveBeenCalledWith(
      expect.anything(),
      userRow.id,
      "password_change",
    );
    expect(repo.revokeOutstandingAccountProofs).toHaveBeenCalledWith(
      expect.anything(),
      userRow.id,
    );
    expect(repo.insertOutboxEvent).toHaveBeenCalledTimes(1);
    const [, outboxInput] = repo.insertOutboxEvent.mock.calls[0];
    expect(outboxInput.targetService).toBe("notification");
    expect(outboxInput.eventType).toBe(
      S2S_CONTRACTS.CREDENTIAL_CHANGE_NOTICE_EVENT_TYPE,
    );
    expect(outboxInput.aggregateId).toBe(userRow.id);
    expect(outboxInput.requestId).toBe("req-change-ok");
    expect(outboxInput.payload.templateType).toBe(
      NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
    );
    expect(outboxInput.payload.sendBefore).toBe("2026-12-26T10:00:00.000Z");

    // Zero plaintext email/password in persisted JSONB payload
    const serialized = JSON.stringify(outboxInput.payload);
    expect(serialized).not.toContain("customer@cinema.local");
    expect(serialized).not.toContain("BrandNewPassword9!");

    // Decrypting with matching AAD yields exact notification envelope secret
    const decrypted = decryptOutboxSecret(
      outboxInput.payload.encrypted,
      parseEncryptionKey(TEST_OUTBOX_KEY),
      `${outboxInput.eventType}:${outboxInput.operationId}`,
    );
    expect(decrypted).toEqual({
      recipientEmail: "customer@cinema.local",
      data: {
        change: "password_changed",
        changedAt: "2026-12-25T10:00:00.000Z",
      },
    });
  });

  it("requestPasswordReset issues 30m bound proof and encrypted password_reset outbox for eligible non-Admin local account", async () => {
    const mod = await loadServiceModule();
    expect(mod?.createPasswordManagementService).toBeTypeOf("function");

    const fixedNow = new Date("2026-12-25T12:00:00.000Z");
    const { db } = buildMockDb();
    const userRow = {
      id: "11111111-1111-4111-8111-111111111111",
      email: "customer@cinema.local",
      full_name: "Nguyễn Văn An",
      password_hash: "$2b$10$existinghashvalue0000000000000000000000000000000000000",
      role_code: ROLES.CUSTOMER,
      email_verified_at: new Date("2026-12-20T00:00:00.000Z"),
      session_version: 4,
      is_locked: false,
    };
    const repo = {
      acquireResetRateLocks: vi.fn().mockResolvedValue(undefined),
      getRollingResetRateStats: vi.fn().mockResolvedValue({
        dbNow: fixedNow,
        latestEmailEventAt: null,
        emailHourlyCount: 0,
        oldestEmailInHour: null,
        ipHourlyCount: 0,
        oldestIpInHour: null,
      }),
      recordResetRateEvent: vi.fn().mockResolvedValue(undefined),
      findUserByEmailForUpdate: vi.fn().mockResolvedValue(userRow),
      revokeOutstandingAccountProofs: vi.fn().mockResolvedValue(undefined),
      insertPasswordResetToken: vi.fn().mockResolvedValue({ id: "tok-1" }),
      insertOutboxEvent: vi.fn().mockResolvedValue({ id: "outbox-reset-1" }),
    };

    const service = mod.createPasswordManagementService({
      db,
      config: {
        ...TEST_CONFIG,
        RATE_LIMIT_EMAIL_COOLDOWN_SECONDS: 60,
        RATE_LIMIT_EMAIL_HOURLY_MAX: 5,
        RATE_LIMIT_RESEND_IP_MAX: 20,
      },
      repository: /** @type {any} */ (repo),
    });

    expect(service.requestPasswordReset).toBeTypeOf("function");
    const res = await service.requestPasswordReset({
      email: "  Customer@Cinema.Local ",
      clientIp: "203.0.113.10",
      requestId: "req-forgot-1",
    });

    expect(res).toEqual({ message: expect.any(String) });
    expect(JSON.stringify(res)).not.toContain("#token=");
    expect(repo.acquireResetRateLocks).toHaveBeenCalledTimes(1);
    expect(repo.recordResetRateEvent).toHaveBeenCalledTimes(2);
    expect(repo.revokeOutstandingAccountProofs).toHaveBeenCalledWith(
      expect.anything(),
      userRow.id,
      undefined,
      { includeEmailChangeRequests: false },
    );
    expect(repo.insertPasswordResetToken).toHaveBeenCalledTimes(1);
    const [, tokenInput] = repo.insertPasswordResetToken.mock.calls[0];
    expect(tokenInput.userId).toBe(userRow.id);
    expect(tokenInput.issuedSessionVersion).toBe(4);
    expect(tokenInput.issuedEmailDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenInput.expiresAt.getTime() - fixedNow.getTime()).toBe(
      30 * 60 * 1000,
    );

    const [, outboxInput] = repo.insertOutboxEvent.mock.calls[0];
    expect(outboxInput.eventType).toBe(S2S_CONTRACTS.PASSWORD_RESET_EVENT_TYPE);
    expect(outboxInput.payload.templateType).toBe(
      NOTIFICATION_TEMPLATE_TYPES.PASSWORD_RESET,
    );
    expect(outboxInput.payload.sendBefore).toBe("2026-12-25T12:30:00.000Z");
    const decrypted = decryptOutboxSecret(
      outboxInput.payload.encrypted,
      parseEncryptionKey(TEST_OUTBOX_KEY),
      `${outboxInput.eventType}:${outboxInput.operationId}`,
    );
    expect(decrypted.recipientEmail).toBe("customer@cinema.local");
    expect(decrypted.data.fullName).toBe("Nguyễn Văn An");
    expect(decrypted.data.expiresInMinutes).toBe(30);
    expect(decrypted.data.resetUrl).toMatch(
      /^http:\/\/localhost:3000\/reset-password#token=[A-Za-z0-9_-]+$/,
    );
  });

  it("requestPasswordReset returns identical generic message with zero proofs and zero bcrypt for ineligible accounts (unknown, unverified, locked, Google-only, Admin)", async () => {
    const mod = await loadServiceModule();
    expect(mod?.createPasswordManagementService).toBeTypeOf("function");

    const bcryptCompareSpy = vi.spyOn(bcrypt, "compare");
    const bcryptHashSpy = vi.spyOn(bcrypt, "hash");

    const cases = [
      null,
      {
        id: "22222222-2222-4222-8222-222222222222",
        email: "unverified@cinema.local",
        full_name: "Unverified",
        password_hash: null,
        role_code: ROLES.CUSTOMER,
        email_verified_at: null,
        session_version: 1,
        is_locked: false,
      },
      {
        id: "33333333-3333-4333-8333-333333333333",
        email: "locked@cinema.local",
        full_name: "Locked",
        password_hash: "hash",
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date(),
        session_version: 1,
        is_locked: true,
      },
      {
        id: "44444444-4444-4444-8444-444444444444",
        email: "google@cinema.local",
        full_name: "Google",
        password_hash: null,
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date(),
        session_version: 1,
        is_locked: false,
      },
      {
        id: "55555555-5555-4555-8555-555555555555",
        email: "admin@cinema.local",
        full_name: "Admin",
        password_hash: "hash",
        role_code: ROLES.ADMIN,
        email_verified_at: new Date(),
        session_version: 1,
        is_locked: false,
      },
    ];

    try {
      const messages = new Set();
      for (const userRow of cases) {
        const { db } = buildMockDb();
        const repo = {
          acquireResetRateLocks: vi.fn().mockResolvedValue(undefined),
          getRollingResetRateStats: vi.fn().mockResolvedValue({
            dbNow: new Date("2026-12-25T12:00:00.000Z"),
            latestEmailEventAt: null,
            emailHourlyCount: 0,
            oldestEmailInHour: null,
            ipHourlyCount: 0,
            oldestIpInHour: null,
          }),
          recordResetRateEvent: vi.fn().mockResolvedValue(undefined),
          findUserByEmailForUpdate: vi.fn().mockResolvedValue(userRow),
          insertPasswordResetToken: vi.fn(),
          insertOutboxEvent: vi.fn(),
        };
        const service = mod.createPasswordManagementService({
          db,
          config: {
            ...TEST_CONFIG,
            RATE_LIMIT_EMAIL_COOLDOWN_SECONDS: 60,
            RATE_LIMIT_EMAIL_HOURLY_MAX: 5,
            RATE_LIMIT_RESEND_IP_MAX: 20,
          },
          repository: /** @type {any} */ (repo),
        });

        expect(service.requestPasswordReset).toBeTypeOf("function");
        const res = await service.requestPasswordReset({
          email: userRow?.email ?? "unknown@cinema.local",
          clientIp: "203.0.113.11",
          requestId: "req-ineligible",
        });
        messages.add(res.message);
        expect(repo.recordResetRateEvent).toHaveBeenCalledTimes(2);
        expect(repo.insertPasswordResetToken).not.toHaveBeenCalled();
        expect(repo.insertOutboxEvent).not.toHaveBeenCalled();
      }
      expect(messages.size).toBe(1);
      expect(bcryptCompareSpy).not.toHaveBeenCalled();
      expect(bcryptHashSpy).not.toHaveBeenCalled();
    } finally {
      bcryptCompareSpy.mockRestore();
      bcryptHashSpy.mockRestore();
    }
  });

  it("requestPasswordReset enforces 60s email cooldown, 5/h email cap, and 20/h IP cap via clock_timestamp()", async () => {
    const mod = await loadServiceModule();
    expect(mod?.createPasswordManagementService).toBeTypeOf("function");

    const now = new Date("2026-12-25T12:00:00.000Z");
    const rateCases = [
      {
        name: "60s cooldown",
        stats: {
          dbNow: now,
          latestEmailEventAt: new Date(now.getTime() - 25_000),
          emailHourlyCount: 1,
          oldestEmailInHour: new Date(now.getTime() - 25_000),
          ipHourlyCount: 1,
          oldestIpInHour: new Date(now.getTime() - 25_000),
        },
        expectedRetryAtLeast: 35,
      },
      {
        name: "5/hour email cap",
        stats: {
          dbNow: now,
          latestEmailEventAt: new Date(now.getTime() - 120_000),
          emailHourlyCount: 5,
          oldestEmailInHour: new Date(now.getTime() - 1800_000),
          ipHourlyCount: 5,
          oldestIpInHour: new Date(now.getTime() - 1800_000),
        },
        expectedRetryAtLeast: 1700,
      },
      {
        name: "20/hour IP cap",
        stats: {
          dbNow: now,
          latestEmailEventAt: null,
          emailHourlyCount: 0,
          oldestEmailInHour: null,
          ipHourlyCount: 20,
          oldestIpInHour: new Date(now.getTime() - 600_000),
        },
        expectedRetryAtLeast: 2900,
      },
    ];

    for (const tc of rateCases) {
      const { db } = buildMockDb();
      const repo = {
        acquireResetRateLocks: vi.fn().mockResolvedValue(undefined),
        getRollingResetRateStats: vi.fn().mockResolvedValue(tc.stats),
        recordResetRateEvent: vi.fn(),
        findUserByEmailForUpdate: vi.fn(),
      };
      const service = mod.createPasswordManagementService({
        db,
        config: {
          ...TEST_CONFIG,
          RATE_LIMIT_EMAIL_COOLDOWN_SECONDS: 60,
          RATE_LIMIT_EMAIL_HOURLY_MAX: 5,
          RATE_LIMIT_RESEND_IP_MAX: 20,
        },
        repository: /** @type {any} */ (repo),
      });

      expect(service.requestPasswordReset).toBeTypeOf("function");
      await expect(
        service.requestPasswordReset({
          email: "someone@cinema.local",
          clientIp: "203.0.113.12",
          requestId: `req-${tc.name}`,
        }),
      ).rejects.toMatchObject({
        statusCode: 429,
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
      });
      expect(repo.recordResetRateEvent).not.toHaveBeenCalled();
      expect(repo.findUserByEmailForUpdate).not.toHaveBeenCalled();
    }
  });

  it("resetPassword rejects invalid/expired/used/revoked/stale-version/stale-email/locked/null-password proofs with 400 AUTH_VERIFICATION_INVALID before identity check", async () => {
    const mod = await loadServiceModule();
    expect(mod?.createPasswordManagementService).toBeTypeOf("function");

    const now = new Date("2026-12-25T12:00:00.000Z");
    const validEmailDigest = mod.computeResetEmailBindingDigest(
      "customer@cinema.local",
    );
    const validProof = {
      id: "tok-1",
      user_id: "11111111-1111-4111-8111-111111111111",
      token_type: "password_reset",
      issued_session_version: 2,
      issued_email_digest: validEmailDigest,
      expires_at: new Date(now.getTime() + 10 * 60_000),
      consumed_at: null,
      revoked_at: null,
      db_now: now,
      email: "customer@cinema.local",
      full_name: "Nguyễn Văn An",
      password_hash:
        "$2b$10$existinghashvalue0000000000000000000000000000000000000",
      role_code: ROLES.CUSTOMER,
      email_verified_at: new Date("2026-12-20T00:00:00.000Z"),
      session_version: 2,
      is_locked: false,
    };

    const invalidProofs = [
      null,
      { ...validProof, expires_at: now }, // clock_timestamp() >= expires_at
      { ...validProof, consumed_at: new Date(now.getTime() - 1000) },
      { ...validProof, revoked_at: new Date(now.getTime() - 1000) },
      { ...validProof, session_version: 3 }, // stale session_version
      { ...validProof, email: "changed@cinema.local" }, // stale email digest
      { ...validProof, is_locked: true }, // locked user
      { ...validProof, password_hash: null }, // Google-only / no local password
    ];

    for (const proof of invalidProofs) {
      const db = /** @type {any} */ ({ transaction: vi.fn() });
      const repo = {
        findPasswordResetTokenWithUser: vi.fn().mockResolvedValue(proof),
      };
      const service = mod.createPasswordManagementService({
        db,
        config: TEST_CONFIG,
        repository: /** @type {any} */ (repo),
      });

      expect(service.resetPassword).toBeTypeOf("function");
      await expect(
        service.resetPassword({
          token: "some-opaque-token",
          // Even when password matches email, invalid proof MUST return 400 (not 422)!
          newPassword: "customer@cinema.local",
          requestId: "req-invalid-proof",
        }),
      ).rejects.toMatchObject({
        statusCode: 400,
        code: ERROR_CODES.AUTH_VERIFICATION_INVALID,
      });
      expect(db.transaction).not.toHaveBeenCalled();
    }
  });

  it("resetPassword rejects identity-matching password with 422 while leaving valid proof unconsumed (D-06)", async () => {
    const mod = await loadServiceModule();
    expect(mod?.createPasswordManagementService).toBeTypeOf("function");

    const now = new Date("2026-12-25T12:00:00.000Z");
    const db = /** @type {any} */ ({ transaction: vi.fn() });
    const repo = {
      findPasswordResetTokenWithUser: vi.fn().mockResolvedValue({
        id: "tok-2",
        user_id: "11111111-1111-4111-8111-111111111111",
        token_type: "password_reset",
        issued_session_version: 1,
        issued_email_digest: mod.computeResetEmailBindingDigest(
          "customer@cinema.local",
        ),
        expires_at: new Date(now.getTime() + 15 * 60_000),
        consumed_at: null,
        revoked_at: null,
        db_now: now,
        email: "customer@cinema.local",
        full_name: "Nguyễn Văn An",
        password_hash:
          "$2b$10$existinghashvalue0000000000000000000000000000000000000",
        role_code: ROLES.CUSTOMER,
        email_verified_at: new Date("2026-12-20T00:00:00.000Z"),
        session_version: 1,
        is_locked: false,
      }),
    };
    const service = mod.createPasswordManagementService({
      db,
      config: TEST_CONFIG,
      repository: /** @type {any} */ (repo),
    });

    expect(service.resetPassword).toBeTypeOf("function");
    await expect(
      service.resetPassword({
        token: "valid-token",
        newPassword: "Nguyễn Văn An",
        requestId: "req-identity-reset",
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
    });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("resetPassword atomically consumes proof, updates password, revokes sessions/proofs, enqueues password_reset notice, and handles post-lock race", async () => {
    const mod = await loadServiceModule();
    expect(mod?.createPasswordManagementService).toBeTypeOf("function");

    const now = new Date("2026-12-25T12:00:00.000Z");
    const adminId = "aaaa4444-4444-4444-8444-444444444444";
    const proof = {
      id: "tok-admin",
      user_id: adminId,
      token_type: "password_reset",
      issued_session_version: 5,
      issued_email_digest: mod.computeResetEmailBindingDigest(
        "admin@cinema.local",
      ),
      expires_at: new Date(now.getTime() + 15 * 60_000),
      consumed_at: null,
      revoked_at: null,
      db_now: now,
      email: "admin@cinema.local",
      full_name: "Phạm Quản Trị",
      password_hash:
        "$2b$10$existinghashvalue0000000000000000000000000000000000000",
      role_code: ROLES.ADMIN,
      email_verified_at: new Date("2026-12-20T00:00:00.000Z"),
      session_version: 5,
      is_locked: false,
    };

    const { db } = buildMockDb();
    const repo = {
      findPasswordResetTokenWithUser: vi.fn().mockResolvedValue(proof),
      findUserByIdForUpdate: vi.fn().mockResolvedValue({
        id: adminId,
        email: "admin@cinema.local",
        full_name: "Phạm Quản Trị",
        password_hash:
          "$2b$10$existinghashvalue0000000000000000000000000000000000000",
        role_code: ROLES.ADMIN,
        email_verified_at: new Date("2026-12-20T00:00:00.000Z"),
        session_version: 5,
        is_locked: false,
      }),
      findPasswordResetTokenByIdForUpdate: vi.fn().mockResolvedValue(proof),
      getDbNow: vi.fn().mockResolvedValue(now),
      markPasswordResetTokenConsumed: vi.fn().mockResolvedValue(undefined),
      updatePasswordAndBumpSessionVersion: vi.fn().mockResolvedValue(undefined),
      revokeAllActiveRefreshTokensForUser: vi.fn().mockResolvedValue(undefined),
      revokeOutstandingAccountProofs: vi.fn().mockResolvedValue(undefined),
      insertOutboxEvent: vi.fn().mockResolvedValue({ id: "outbox-notice-1" }),
    };

    const service = mod.createPasswordManagementService({
      db,
      config: TEST_CONFIG,
      repository: /** @type {any} */ (repo),
    });

    expect(service.resetPassword).toBeTypeOf("function");
    const result = await service.resetPassword({
      token: "admin-operator-token",
      newPassword: "AdminRecoveredPass!9",
      requestId: "req-reset-ok",
    });

    expect(result).toEqual({ message: expect.any(String) });
    expect("accessToken" in result).toBe(false);
    expect(repo.markPasswordResetTokenConsumed).toHaveBeenCalledWith(
      expect.anything(),
      "tok-admin",
    );
    expect(repo.revokeAllActiveRefreshTokensForUser).toHaveBeenCalledWith(
      expect.anything(),
      adminId,
      "password_change",
    );
    expect(repo.revokeOutstandingAccountProofs).toHaveBeenCalledWith(
      expect.anything(),
      adminId,
      "tok-admin",
    );
    const [, outboxInput] = repo.insertOutboxEvent.mock.calls[0];
    const decrypted = decryptOutboxSecret(
      outboxInput.payload.encrypted,
      parseEncryptionKey(TEST_OUTBOX_KEY),
      `${outboxInput.eventType}:${outboxInput.operationId}`,
    );
    expect(decrypted).toEqual({
      recipientEmail: "admin@cinema.local",
      data: {
        change: "password_reset",
        changedAt: "2026-12-25T12:00:00.000Z",
      },
    });

    // Post-lock race: token consumed concurrently under lock -> 400 AUTH_VERIFICATION_INVALID
    repo.findPasswordResetTokenByIdForUpdate.mockResolvedValueOnce({
      ...proof,
      consumed_at: new Date(now.getTime() - 10),
    });
    repo.updatePasswordAndBumpSessionVersion.mockClear();
    await expect(
      service.resetPassword({
        token: "admin-operator-token",
        newPassword: "AdminRecoveredPass!9",
        requestId: "req-reset-race",
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: ERROR_CODES.AUTH_VERIFICATION_INVALID,
    });
    expect(repo.updatePasswordAndBumpSessionVersion).not.toHaveBeenCalled();

    // Post-lock race: user loses local password under FOR UPDATE -> 400 AUTH_VERIFICATION_INVALID
    repo.findUserByIdForUpdate.mockResolvedValueOnce({
      id: adminId,
      email: "admin@cinema.local",
      full_name: "Phạm Quản Trị",
      password_hash: null,
      role_code: ROLES.ADMIN,
      email_verified_at: new Date("2026-12-20T00:00:00.000Z"),
      session_version: 5,
      is_locked: false,
    });
    repo.markPasswordResetTokenConsumed.mockClear();
    repo.updatePasswordAndBumpSessionVersion.mockClear();
    await expect(
      service.resetPassword({
        token: "admin-operator-token",
        newPassword: "AdminRecoveredPass!9",
        requestId: "req-reset-race-null-password",
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: ERROR_CODES.AUTH_VERIFICATION_INVALID,
    });
    expect(repo.markPasswordResetTokenConsumed).not.toHaveBeenCalled();
    expect(repo.updatePasswordAndBumpSessionVersion).not.toHaveBeenCalled();
  });

  it("issueAdminPasswordResetByOperator enforces operator audit, command_id idempotency, Admin-only eligibility, shared per-address limits, and zero token leak (D-10)", async () => {
    const mod = await loadServiceModule();
    expect(mod?.createPasswordManagementService).toBeTypeOf("function");

    const fixedNow = new Date("2026-12-25T15:00:00.000Z");
    const commandId = "550e8400-e29b-41d4-a716-446655440099";
    const adminRow = {
      id: "aaaa4444-4444-4444-8444-444444444444",
      email: "admin@cinema.local",
      full_name: "Phạm Quản Trị",
      password_hash: "$2b$10$existinghashvalue0000000000000000000000000000000000000",
      role_code: ROLES.ADMIN,
      email_verified_at: new Date("2026-12-20T00:00:00.000Z"),
      session_version: 2,
      is_locked: false,
    };

    /** @type {string[]} */
    const logLines = [];
    const logger = createLogger({
      level: "info",
      destination: new Writable({
        write(chunk, _enc, cb) {
          logLines.push(chunk.toString("utf8"));
          cb();
        },
      }),
    });

    const { db } = buildMockDb();
    const repo = {
      acquireResetRateLocks: vi.fn().mockResolvedValue(undefined),
      findOperatorResetCommand: vi.fn().mockResolvedValue(null),
      getRollingResetRateStats: vi.fn().mockResolvedValue({
        dbNow: fixedNow,
        latestEmailEventAt: null,
        emailHourlyCount: 0,
        oldestEmailInHour: null,
        ipHourlyCount: 0,
        oldestIpInHour: null,
      }),
      findUserByEmailForUpdate: vi.fn().mockResolvedValue(adminRow),
      insertOperatorResetCommand: vi.fn().mockResolvedValue({
        command_id: commandId,
        user_id: adminRow.id,
        executed_at: fixedNow,
      }),
      recordResetRateEvent: vi.fn().mockResolvedValue(undefined),
      revokeOutstandingAccountProofs: vi.fn().mockResolvedValue(undefined),
      insertPasswordResetToken: vi.fn().mockResolvedValue({ id: "tok-op-1" }),
      insertOutboxEvent: vi.fn().mockResolvedValue({ id: "outbox-op-1" }),
    };

    const service = mod.createPasswordManagementService({
      db,
      config: {
        ...TEST_CONFIG,
        RATE_LIMIT_EMAIL_COOLDOWN_SECONDS: 60,
        RATE_LIMIT_EMAIL_HOURLY_MAX: 5,
      },
      repository: /** @type {any} */ (repo),
    });

    expect(service.issueAdminPasswordResetByOperator).toBeTypeOf("function");

    const issued = await service.issueAdminPasswordResetByOperator({
      commandId,
      email: "admin@cinema.local",
      operatorId: "sre-operator-01",
      reason: "Admin lost hardware password vault (Ticket INC-402)",
      requestId: "req-op-1",
      logger,
    });

    expect(issued.status).toBe("issued");
    expect(issued.commandId).toBe(commandId);
    expect(issued.userId).toBe(adminRow.id);
    expect(JSON.stringify(issued)).not.toContain("#token=");
    expect(repo.insertOperatorResetCommand).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        commandId,
        userId: adminRow.id,
        operatorId: "sre-operator-01",
        reason: "Admin lost hardware password vault (Ticket INC-402)",
      }),
    );

    const [, outboxInput] = repo.insertOutboxEvent.mock.calls[0];
    const decrypted = decryptOutboxSecret(
      outboxInput.payload.encrypted,
      parseEncryptionKey(TEST_OUTBOX_KEY),
      `${outboxInput.eventType}:${outboxInput.operationId}`,
    );
    const rawToken = decrypted.data.resetUrl.split("#token=")[1];
    expect(logLines.join("\n")).not.toContain(rawToken);
    expect(logLines.join("\n")).not.toContain("reset-password#token=");
    expect(logLines.join("\n")).not.toContain("admin@cinema.local");

    // Exact replay with same commandId, email, operatorId, and reason returns already_executed without issuing a second proof
    const storedCommand = {
      command_id: commandId,
      user_id: adminRow.id,
      operator_id: "sre-operator-01",
      reason: "Admin lost hardware password vault (Ticket INC-402)",
      executed_at: fixedNow,
    };
    repo.findOperatorResetCommand.mockResolvedValueOnce(storedCommand);
    repo.insertPasswordResetToken.mockClear();
    const replayed = await service.issueAdminPasswordResetByOperator({
      commandId,
      email: "  ADMIN@cinema.local ",
      operatorId: "sre-operator-01",
      reason: "Admin lost hardware password vault (Ticket INC-402)",
      requestId: "req-op-2",
      logger,
    });
    expect(replayed.status).toBe("already_executed");
    expect(repo.insertPasswordResetToken).not.toHaveBeenCalled();

    // Reusing commandId with a different target Admin email -> 409 IDEMPOTENCY_CONFLICT
    repo.findOperatorResetCommand.mockResolvedValueOnce(storedCommand);
    repo.findUserByEmailForUpdate.mockResolvedValueOnce({
      ...adminRow,
      id: "bbbb5555-5555-4555-8555-555555555555",
      email: "admin2@cinema.local",
    });
    await expect(
      service.issueAdminPasswordResetByOperator({
        commandId,
        email: "admin2@cinema.local",
        operatorId: "sre-operator-01",
        reason: "Admin lost hardware password vault (Ticket INC-402)",
        requestId: "req-op-conflict-email",
        logger,
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.IDEMPOTENCY_CONFLICT,
    });

    // Reusing commandId with an unknown email -> 409 IDEMPOTENCY_CONFLICT
    repo.findOperatorResetCommand.mockResolvedValueOnce(storedCommand);
    repo.findUserByEmailForUpdate.mockResolvedValueOnce(null);
    await expect(
      service.issueAdminPasswordResetByOperator({
        commandId,
        email: "unknown.admin@cinema.local",
        operatorId: "sre-operator-01",
        reason: "Admin lost hardware password vault (Ticket INC-402)",
        requestId: "req-op-conflict-unknown",
        logger,
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.IDEMPOTENCY_CONFLICT,
    });

    // Reusing commandId with a different operatorId -> 409 IDEMPOTENCY_CONFLICT
    repo.findOperatorResetCommand.mockResolvedValueOnce(storedCommand);
    await expect(
      service.issueAdminPasswordResetByOperator({
        commandId,
        email: "admin@cinema.local",
        operatorId: "other-operator-02",
        reason: "Admin lost hardware password vault (Ticket INC-402)",
        requestId: "req-op-conflict-operator",
        logger,
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.IDEMPOTENCY_CONFLICT,
    });

    // Reusing commandId with a different reason -> 409 IDEMPOTENCY_CONFLICT
    repo.findOperatorResetCommand.mockResolvedValueOnce(storedCommand);
    await expect(
      service.issueAdminPasswordResetByOperator({
        commandId,
        email: "admin@cinema.local",
        operatorId: "sre-operator-01",
        reason: "Different incident ticket INC-999",
        requestId: "req-op-conflict-reason",
        logger,
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.IDEMPOTENCY_CONFLICT,
    });
    expect(repo.insertPasswordResetToken).not.toHaveBeenCalled();

    // Non-Admin target rejected with 403 AUTH_FORBIDDEN
    repo.findUserByEmailForUpdate.mockResolvedValueOnce({
      ...adminRow,
      role_code: ROLES.CUSTOMER,
    });
    await expect(
      service.issueAdminPasswordResetByOperator({
        commandId: "550e8400-e29b-41d4-a716-446655440100",
        email: "customer@cinema.local",
        operatorId: "sre-operator-01",
        reason: "Wrong role test",
        requestId: "req-op-3",
        logger,
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.AUTH_FORBIDDEN,
    });
  });

  it("proofCleanupWorker runs bounded 24h password_reset & rate-event purge and stops gracefully (D-11)", async () => {
    let workerMod = null;
    try {
      workerMod = await import("../../src/workers/proof-cleanup-worker.js");
    } catch {
      workerMod = null;
    }
    expect(workerMod?.createProofCleanupWorker).toBeTypeOf("function");

    const purgeExpiredResetArtifacts = vi.fn().mockResolvedValue({
      deletedResetTokens: 3,
      deletedRateEvents: 12,
    });
    const worker = workerMod.createProofCleanupWorker({
      db: /** @type {any} */ ({}),
      logger: createLogger({ level: "silent" }),
      repository: /** @type {any} */ ({ purgeExpiredResetArtifacts }),
      intervalMs: 60_000,
    });

    const summary = await worker.runOnce();
    expect(summary).toEqual({
      deletedResetTokens: 3,
      deletedRateEvents: 12,
      scrubbedOauthFlows: 0,
      deletedOauthFlows: 0,
    });
    worker.start();
    await worker.stop();
  });
});
