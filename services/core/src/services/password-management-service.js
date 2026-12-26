import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { z } from "zod";
import {
  ERROR_CODES,
  NOTIFICATION_TEMPLATE_TYPES,
  ROLES,
  S2S_CONTRACTS,
} from "@cinema-booking-system/shared/contracts";
import { isPasswordEqualToIdentity } from "@cinema-booking-system/shared/formatters";
import { emailSchema } from "@cinema-booking-system/shared/schemas";
import { AppError } from "../errors/app-error.js";
import { createPasswordManagementRepository } from "../repositories/password-management-repository.js";
import {
  encryptOutboxSecret,
  generateVerificationToken,
  hmacSha256Hex,
  parseEncryptionKey,
  sha256Hex,
} from "./payload-crypto.js";

const NOTICE_SEND_BEFORE_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MINUTES = 30;
const PASSWORD_RESET_TTL_MS = PASSWORD_RESET_TTL_MINUTES * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

const PUBLIC_RESET_ELIGIBLE_ROLES = new Set([
  ROLES.CUSTOMER,
  ROLES.STAFF,
  ROLES.MANAGER,
]);

const operatorAdminResetInputSchema = z.strictObject({
  commandId: z.uuid(),
  email: emailSchema,
  operatorId: z.string().trim().min(1).max(120),
  reason: z.string().trim().min(1).max(500),
  requestId: z.string().trim().min(1).max(100),
});

export const PASSWORD_CHANGE_SUCCESS_MESSAGE =
  "Đổi mật khẩu thành công. Vui lòng đăng nhập lại.";

export const PASSWORD_RESET_SUCCESS_MESSAGE =
  "Đặt lại mật khẩu thành công. Vui lòng đăng nhập lại bằng mật khẩu mới.";

export const GENERIC_PASSWORD_RESET_GUIDANCE =
  "Nếu địa chỉ email hợp lệ và đủ điều kiện, chúng tôi đã gửi hướng dẫn đặt lại mật khẩu. Vui lòng kiểm tra hộp thư của bạn.";

/**
 * Normalize an email address for lookup and keyed digest binding.
 * @param {string} email
 * @returns {string}
 */
function normalizeEmail(email) {
  return String(email).trim().toLowerCase();
}

/**
 * Compute domain-separated SHA-256 digest binding a reset proof to the user's verified email (`D-09`).
 * @param {string} email
 * @returns {string}
 */
export function computeResetEmailBindingDigest(email) {
  return sha256Hex(`pwreset-email:${normalizeEmail(email)}`);
}

function durableRateLimitError(retryAfterSeconds) {
  return new AppError({
    statusCode: 429,
    code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
    message: "Too many requests. Please try again later.",
    headers: {
      "Retry-After": String(Math.max(1, Math.ceil(retryAfterSeconds))),
    },
  });
}

/**
 * Evaluate durable PostgreSQL rolling cooldown & hourly budgets (`D-07`).
 * @param {{
 *   dbNow: Date,
 *   latestEmailEventAt: Date | null,
 *   emailHourlyCount: number,
 *   oldestEmailInHour: Date | null,
 *   ipHourlyCount: number,
 *   oldestIpInHour: Date | null,
 * }} stats
 * @param {{
 *   cooldownSeconds: number,
 *   emailHourlyMax: number,
 *   ipHourlyMax: number | null,
 * }} limits
 */
function assertRollingResetRateBudget(
  stats,
  { cooldownSeconds, emailHourlyMax, ipHourlyMax },
) {
  const nowMs = stats.dbNow.getTime();
  const cooldownMs = cooldownSeconds * 1000;

  if (stats.latestEmailEventAt) {
    const elapsedMs = nowMs - stats.latestEmailEventAt.getTime();
    if (elapsedMs < cooldownMs) {
      throw durableRateLimitError((cooldownMs - elapsedMs) / 1000);
    }
  }

  if (stats.emailHourlyCount >= emailHourlyMax && stats.oldestEmailInHour) {
    const remainingMs =
      stats.oldestEmailInHour.getTime() + ONE_HOUR_MS - nowMs;
    throw durableRateLimitError(Math.max(1, remainingMs / 1000));
  }

  if (
    ipHourlyMax !== null &&
    stats.ipHourlyCount >= ipHourlyMax &&
    stats.oldestIpInHour
  ) {
    const remainingMs = stats.oldestIpInHour.getTime() + ONE_HOUR_MS - nowMs;
    throw durableRateLimitError(Math.max(1, remainingMs / 1000));
  }
}

function sessionRevokedError() {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.AUTH_SESSION_REVOKED,
    message: "Session has been revoked. Please sign in again.",
    headers: { "WWW-Authenticate": "Bearer" },
  });
}

function invalidCurrentPasswordError() {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.AUTH_INVALID_CREDENTIALS,
    message: "Current password is incorrect.",
  });
}

function googleOnlyPasswordForbiddenError() {
  return new AppError({
    statusCode: 403,
    code: ERROR_CODES.AUTH_FORBIDDEN,
    message: "Local password change is unavailable for this account.",
  });
}

function passwordPolicyValidationError(message) {
  return new AppError({
    statusCode: 422,
    code: ERROR_CODES.VALIDATION_ERROR,
    message: "Request validation failed",
    details: [{ field: "newPassword", message }],
  });
}

function invalidPasswordResetProofError() {
  return new AppError({
    statusCode: 400,
    code: ERROR_CODES.AUTH_VERIFICATION_INVALID,
    message: "Password reset link is invalid or has expired.",
  });
}

/**
 * Evaluate all `BR-110` / `D-06` validity bindings for a `password_reset` proof.
 * @param {{
 *   tokenRow: any,
 *   userRow: any,
 *   nowMs: number,
 * }} params
 * @returns {boolean}
 */
function isPasswordResetProofValid({ tokenRow, userRow, nowMs }) {
  if (!tokenRow || !userRow) return false;
  if (tokenRow.token_type !== "password_reset") return false;
  if (tokenRow.consumed_at !== null || tokenRow.revoked_at !== null) {
    return false;
  }
  if (new Date(tokenRow.expires_at).getTime() <= nowMs) {
    return false;
  }
  if (userRow.is_locked || !userRow.email_verified_at) {
    return false;
  }
  if (!userRow.password_hash) {
    return false;
  }
  if (tokenRow.issued_session_version !== userRow.session_version) {
    return false;
  }
  if (
    tokenRow.issued_email_digest !==
    computeResetEmailBindingDigest(userRow.email)
  ) {
    return false;
  }
  return true;
}

/**
 * Core domain service for authenticated password changes (`BR-109`, `CRD-01`).
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 *   repository?: ReturnType<typeof createPasswordManagementRepository>,
 * }} deps
 */
export function createPasswordManagementService({ db, config, repository }) {
  const repo = repository ?? createPasswordManagementRepository(db);
  const outboxKeySpec = parseEncryptionKey(config.OUTBOX_ENCRYPTION_KEY);
  const bcryptRounds = config.NODE_ENV === "test" ? 10 : 12;

  /**
   * Build and persist an encrypted `credential_change_notice` outbox event inside the active transaction.
   * @param {import("knex").Knex.Transaction} trx
   * @param {{
   *   user: { id: string, email: string },
   *   change: "password_changed" | "password_reset",
   *   changedAt: Date,
   *   requestId: string,
   * }} params
   */
  async function enqueueCredentialChangeNotice(
    trx,
    { user, change, changedAt, requestId },
  ) {
    const operationId = randomUUID();
    const changedAtIso = changedAt.toISOString();
    const sendBefore = new Date(
      changedAt.getTime() + NOTICE_SEND_BEFORE_MS,
    ).toISOString();
    const eventType = S2S_CONTRACTS.CREDENTIAL_CHANGE_NOTICE_EVENT_TYPE;
    const aad = `${eventType}:${operationId}`;
    const encrypted = encryptOutboxSecret(
      {
        recipientEmail: user.email,
        data: {
          change,
          changedAt: changedAtIso,
        },
      },
      outboxKeySpec,
      aad,
    );

    await repo.insertOutboxEvent(trx, {
      operationId,
      targetService: "notification",
      eventType,
      aggregateId: user.id,
      requestId,
      payload: {
        templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
        userId: user.id,
        sendBefore,
        encrypted,
      },
    });
  }

  /**
   * Atomically revoke prior open reset proofs, issue a new 30-minute proof bound to live
   * `session_version` & verified email digest, and enqueue an encrypted `password_reset.requested` outbox job.
   * Never returns the raw token or reset URL.
   * @param {import("knex").Knex.Transaction} trx
   * @param {{
   *   user: { id: string, email: string, full_name: string, session_version: number },
   *   dbNow: Date,
   *   requestId: string,
   * }} params
   */
  async function issuePasswordResetProofInTrx(trx, { user, dbNow, requestId }) {
    await repo.revokeOutstandingAccountProofs(trx, user.id, undefined, {
      includeEmailChangeRequests: false,
    });

    const rawToken = generateVerificationToken();
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(dbNow.getTime() + PASSWORD_RESET_TTL_MS);
    const issuedEmailDigest = computeResetEmailBindingDigest(user.email);

    await repo.insertPasswordResetToken(trx, {
      userId: user.id,
      tokenHash,
      issuedSessionVersion: user.session_version,
      issuedEmailDigest,
      expiresAt,
    });

    const operationId = randomUUID();
    const eventType = S2S_CONTRACTS.PASSWORD_RESET_EVENT_TYPE;
    const sendBefore = expiresAt.toISOString();
    const resetUrl = `${config.APP_ORIGIN}/reset-password#token=${rawToken}`;
    const aad = `${eventType}:${operationId}`;
    const encrypted = encryptOutboxSecret(
      {
        recipientEmail: user.email,
        data: {
          fullName: user.full_name,
          resetUrl,
          expiresInMinutes: PASSWORD_RESET_TTL_MINUTES,
        },
      },
      outboxKeySpec,
      aad,
    );

    await repo.insertOutboxEvent(trx, {
      operationId,
      targetService: "notification",
      eventType,
      aggregateId: user.id,
      requestId,
      payload: {
        templateType: NOTIFICATION_TEMPLATE_TYPES.PASSWORD_RESET,
        userId: user.id,
        sendBefore,
        encrypted,
      },
    });

    return { operationId, expiresAt };
  }

  /**
   * Shared post-lock commit helper for `changePassword` and `resetPassword`:
   * updates password hash + bumps `session_version`, revokes all refresh families (`password_change`),
   * revokes outstanding `password_reset` proofs & outbox rows, and enqueues encrypted `credential_change_notice`.
   * @param {import("knex").Knex.Transaction} trx
   * @param {{
   *   user: { id: string, email: string },
   *   newPasswordHash: string,
   *   dbNow: Date,
   *   change: "password_changed" | "password_reset",
   *   requestId: string,
   *   excludeTokenId?: string,
   * }} params
   */
  async function commitPasswordUpdateInTrx(
    trx,
    { user, newPasswordHash, dbNow, change, requestId, excludeTokenId },
  ) {
    await repo.updatePasswordAndBumpSessionVersion(trx, {
      userId: user.id,
      passwordHash: newPasswordHash,
    });
    await repo.revokeAllActiveRefreshTokensForUser(
      trx,
      user.id,
      "password_change",
    );
    if (excludeTokenId !== undefined) {
      await repo.revokeOutstandingAccountProofs(trx, user.id, excludeTokenId);
    } else {
      await repo.revokeOutstandingAccountProofs(trx, user.id);
    }
    await enqueueCredentialChangeNotice(trx, {
      user,
      change,
      changedAt: dbNow,
      requestId,
    });
  }

  return {
    /**
     * Authenticated local password change (`CRD-01`, `BR-109`, `D-02`, `D-05`).
     * Verifies current password and policy outside the DB lock, then atomically rechecks
     * live `session_version`/lock state under `FOR UPDATE`, updates password, bumps `session_version`,
     * revokes all refresh families & outstanding reset proofs, and enqueues `credential_change_notice`.
     * @param {{
     *   userId: string,
     *   expectedSessionVersion: number,
     *   currentPassword: string,
     *   newPassword: string,
     *   requestId: string,
     * }} input
     */
    async changePassword({
      userId,
      expectedSessionVersion,
      currentPassword,
      newPassword,
      requestId,
    }) {
      const user = await repo.findUserForPasswordChange(userId);
      if (
        !user ||
        user.is_locked ||
        !user.email_verified_at ||
        user.session_version !== expectedSessionVersion
      ) {
        throw sessionRevokedError();
      }

      if (!user.password_hash) {
        throw googleOnlyPasswordForbiddenError();
      }

      const currentMatches = await bcrypt.compare(
        currentPassword,
        user.password_hash,
      );
      if (!currentMatches) {
        throw invalidCurrentPasswordError();
      }

      if (newPassword === currentPassword) {
        throw passwordPolicyValidationError(
          "New password must be different from current password",
        );
      }

      if (
        isPasswordEqualToIdentity(newPassword, {
          email: user.email,
          fullName: user.full_name,
        })
      ) {
        throw passwordPolicyValidationError(
          "Password must not match your email or full name",
        );
      }

      // Hash outside the DB row lock, then recheck live state under FOR UPDATE
      const newPasswordHash = await bcrypt.hash(newPassword, bcryptRounds);

      await db.transaction(async (trx) => {
        const lockedUser = await repo.findUserByIdForUpdate(trx, userId);
        if (
          !lockedUser ||
          lockedUser.is_locked ||
          !lockedUser.email_verified_at ||
          lockedUser.session_version !== expectedSessionVersion
        ) {
          throw sessionRevokedError();
        }
        if (!lockedUser.password_hash) {
          throw googleOnlyPasswordForbiddenError();
        }

        const dbNow = await repo.getDbNow(trx);
        await commitPasswordUpdateInTrx(trx, {
          user: lockedUser,
          newPasswordHash,
          dbNow,
          change: "password_changed",
          requestId,
        });
      });

      return { message: PASSWORD_CHANGE_SUCCESS_MESSAGE };
    },

    /**
     * Enumeration-resistant public password recovery request (`CRD-02`, `BR-110`, `D-07`, `D-09`).
     * Evaluates and persists durable rolling rate limits uniformly for known & unknown addresses,
     * issues a single-use 30-minute proof only for verified unlocked Customer/Staff/Manager local holders,
     * never runs dummy bcrypt, and always returns the identical generic message on non-429 paths.
     * @param {{
     *   email: string,
     *   clientIp: string,
     *   requestId: string,
     * }} input
     */
    async requestPasswordReset({ email, clientIp, requestId }) {
      const normalizedEmail = normalizeEmail(email);
      const normalizedIp = String(clientIp || "127.0.0.1").trim();
      const emailDigest = hmacSha256Hex(
        config.RATE_LIMIT_HMAC_KEY,
        normalizedEmail,
      );
      const ipDigest = hmacSha256Hex(config.RATE_LIMIT_HMAC_KEY, normalizedIp);

      await db.transaction(async (trx) => {
        await repo.acquireResetRateLocks(trx, [
          `email:${emailDigest}`,
          `ip:${ipDigest}`,
        ]);

        const stats = await repo.getRollingResetRateStats(trx, {
          emailDigest,
          ipDigest,
        });
        assertRollingResetRateBudget(stats, {
          cooldownSeconds: config.RATE_LIMIT_EMAIL_COOLDOWN_SECONDS,
          emailHourlyMax: config.RATE_LIMIT_EMAIL_HOURLY_MAX,
          ipHourlyMax: config.RATE_LIMIT_RESEND_IP_MAX,
        });

        await repo.recordResetRateEvent(trx, {
          keyType: "email",
          keyDigest: emailDigest,
        });
        await repo.recordResetRateEvent(trx, {
          keyType: "ip",
          keyDigest: ipDigest,
        });

        const user = await repo.findUserByEmailForUpdate(trx, normalizedEmail);
        const isEligible =
          Boolean(user) &&
          PUBLIC_RESET_ELIGIBLE_ROLES.has(user.role_code) &&
          !user.is_locked &&
          Boolean(user.email_verified_at) &&
          Boolean(user.password_hash);

        if (isEligible) {
          await issuePasswordResetProofInTrx(trx, {
            user,
            dbNow: stats.dbNow,
            requestId,
          });
        }
      });

      return { message: GENERIC_PASSWORD_RESET_GUIDANCE };
    },

    /**
     * One-time `password_reset` proof redemption (`CRD-03`, `BR-110`, `D-06`).
     * Order after schema validation: (1) validate proof & bindings -> 400;
     * (2) validate password against holder email/fullName -> 422 without consuming proof;
     * (3) bcrypt.hash outside lock; (4) lock user row -> lock token row -> recheck under `clock_timestamp()`
     * -> consume proof, update password, bump `session_version`, revoke all sessions & proofs, enqueue notice.
     * @param {{
     *   token: string,
     *   newPassword: string,
     *   requestId: string,
     * }} input
     */
    async resetPassword({ token, newPassword, requestId }) {
      const tokenHash = sha256Hex(token);
      const proof = await repo.findPasswordResetTokenWithUser(tokenHash);
      if (
        !proof ||
        !isPasswordResetProofValid({
          tokenRow: proof,
          userRow: proof,
          nowMs: new Date(proof.db_now).getTime(),
        })
      ) {
        throw invalidPasswordResetProofError();
      }

      if (
        isPasswordEqualToIdentity(newPassword, {
          email: proof.email,
          fullName: proof.full_name,
        })
      ) {
        throw passwordPolicyValidationError(
          "Password must not match your email or full name",
        );
      }

      // Compute bcrypt outside DB row locks, then serialize redemption under FOR UPDATE.
      const newPasswordHash = await bcrypt.hash(newPassword, bcryptRounds);

      await db.transaction(async (trx) => {
        const lockedUser = await repo.findUserByIdForUpdate(trx, proof.user_id);
        const lockedToken = await repo.findPasswordResetTokenByIdForUpdate(
          trx,
          proof.id,
        );
        const dbNow = await repo.getDbNow(trx);

        if (
          !isPasswordResetProofValid({
            tokenRow: lockedToken,
            userRow: lockedUser,
            nowMs: dbNow.getTime(),
          })
        ) {
          throw invalidPasswordResetProofError();
        }

        if (
          isPasswordEqualToIdentity(newPassword, {
            email: lockedUser.email,
            fullName: lockedUser.full_name,
          })
        ) {
          throw passwordPolicyValidationError(
            "Password must not match your email or full name",
          );
        }

        await repo.markPasswordResetTokenConsumed(trx, lockedToken.id);
        await commitPasswordUpdateInTrx(trx, {
          user: lockedUser,
          newPasswordHash,
          dbNow,
          change: "password_reset",
          requestId,
          excludeTokenId: lockedToken.id,
        });
      });

      return { message: PASSWORD_RESET_SUCCESS_MESSAGE };
    },

    /**
     * Operator-initiated Admin password recovery with durable `command_id` idempotency,
     * audit ledger (`operator_password_reset_commands`), shared per-address rolling limits,
     * and zero raw token/URL disclosure (`BR-110`, `D-10`).
     * @param {{
     *   commandId: string,
     *   email: string,
     *   operatorId: string,
     *   reason: string,
     *   requestId: string,
     *   logger?: import("pino").Logger,
     * }} input
     */
    async issueAdminPasswordResetByOperator({
      commandId,
      email,
      operatorId,
      reason,
      requestId,
      logger,
    }) {
      const parsed = operatorAdminResetInputSchema.safeParse({
        commandId,
        email,
        operatorId,
        reason,
        requestId,
      });
      if (!parsed.success) {
        throw new AppError({
          statusCode: 422,
          code: ERROR_CODES.VALIDATION_ERROR,
          message: "Operator password reset command validation failed",
          details: parsed.error.issues.map((issue) => ({
            field: issue.path.join(".") || "command",
            message: issue.message,
          })),
        });
      }

      const valid = parsed.data;
      const emailDigest = hmacSha256Hex(
        config.RATE_LIMIT_HMAC_KEY,
        valid.email,
      );

      const outcome = await db.transaction(async (trx) => {
        await repo.acquireResetRateLocks(trx, [
          `cmd:${valid.commandId}`,
          `email:${emailDigest}`,
        ]);

        const existing = await repo.findOperatorResetCommand(
          trx,
          valid.commandId,
        );
        if (existing) {
          const targetUser =
            existing.operator_id === valid.operatorId &&
            existing.reason === valid.reason
              ? await repo.findUserByEmailForUpdate(trx, valid.email)
              : null;
          if (!targetUser || targetUser.id !== existing.user_id) {
            throw new AppError({
              statusCode: 409,
              code: ERROR_CODES.IDEMPOTENCY_CONFLICT,
              message:
                "Operator password reset commandId was already used with different parameters.",
            });
          }
          return {
            status: /** @type {const} */ ("already_executed"),
            commandId: existing.command_id,
            userId: existing.user_id,
            executedAt: new Date(existing.executed_at).toISOString(),
          };
        }

        const stats = await repo.getRollingResetRateStats(trx, {
          emailDigest,
          ipDigest: null,
        });
        assertRollingResetRateBudget(stats, {
          cooldownSeconds: config.RATE_LIMIT_EMAIL_COOLDOWN_SECONDS,
          emailHourlyMax: config.RATE_LIMIT_EMAIL_HOURLY_MAX,
          ipHourlyMax: null,
        });

        const user = await repo.findUserByEmailForUpdate(trx, valid.email);
        if (!user) {
          throw new AppError({
            statusCode: 404,
            code: ERROR_CODES.RESOURCE_NOT_FOUND,
            message: "Target Admin account not found.",
          });
        }
        if (
          user.role_code !== ROLES.ADMIN ||
          user.is_locked ||
          !user.email_verified_at ||
          !user.password_hash
        ) {
          throw new AppError({
            statusCode: 403,
            code: ERROR_CODES.AUTH_FORBIDDEN,
            message:
              "Operator password recovery is restricted to verified, unlocked Admin accounts with a local password.",
          });
        }

        await repo.insertOperatorResetCommand(trx, {
          commandId: valid.commandId,
          userId: user.id,
          operatorId: valid.operatorId,
          reason: valid.reason,
          requestId: valid.requestId,
        });
        await repo.recordResetRateEvent(trx, {
          keyType: "email",
          keyDigest: emailDigest,
        });

        const issued = await issuePasswordResetProofInTrx(trx, {
          user,
          dbNow: stats.dbNow,
          requestId: valid.requestId,
        });

        return {
          status: /** @type {const} */ ("issued"),
          commandId: valid.commandId,
          userId: user.id,
          operationId: issued.operationId,
          expiresAt: issued.expiresAt.toISOString(),
        };
      });

      logger?.info(
        {
          event: "operator_admin_password_reset",
          status: outcome.status,
          commandId: outcome.commandId,
          userId: outcome.userId,
          operatorId: valid.operatorId,
          reason: valid.reason,
          requestId: valid.requestId,
          ...(outcome.status === "issued"
            ? { operationId: outcome.operationId, expiresAt: outcome.expiresAt }
            : { executedAt: outcome.executedAt }),
        },
        "Operator Admin password recovery processed",
      );

      return outcome;
    },
  };
}
