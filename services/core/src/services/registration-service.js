import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import {
  ERROR_CODES,
  isClusterScopedRole,
  NOTIFICATION_TEMPLATE_TYPES,
  ROLES,
  S2S_CONTRACTS,
} from "@cinema-booking-system/shared/contracts";
import { isPasswordEqualToIdentity } from "@cinema-booking-system/shared/formatters";
import { AppError } from "../errors/app-error.js";
import { createRegistrationRepository } from "../repositories/registration-repository.js";
import {
  computeCanonicalPayloadDigest,
  encryptOutboxSecret,
  generateVerificationToken,
  parseEncryptionKey,
  sha256Hex,
} from "./payload-crypto.js";

const VERIFICATION_TTL_HOURS = 24;
const VERIFICATION_TTL_MS = VERIFICATION_TTL_HOURS * 60 * 60 * 1000;

export const GENERIC_VERIFICATION_GUIDANCE =
  "If the email address is eligible, a verification email has been sent. Please check your inbox.";

export const VERIFICATION_SUCCESS_MESSAGE =
  "Email verified successfully. You can now sign in.";

function invalidVerificationProofError() {
  return new AppError({
    statusCode: 400,
    code: ERROR_CODES.AUTH_VERIFICATION_INVALID,
    message: "Verification link is invalid or has expired.",
  });
}

/** @param {string} password @param {{email:string,full_name:string}} user */
function assertPasswordDiffersFromIdentity(password, user) {
  if (isPasswordEqualToIdentity(password, { email: user.email, fullName: user.full_name })) {
    throw new AppError({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
      message: "Request validation failed",
      details: [{ field: "password", message: "Password must not match your email or full name" }],
    });
  }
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
 * Verify that an email verification proof and owning customer account remain redeemable.
 * @param {{
 *   roleCode: string,
 *   tokenType: string,
 *   locked: boolean,
 *   emailVerifiedAt: Date | string | null,
 *   consumedAt: Date | string | null,
 *   revokedAt: Date | string | null,
 *   expiresAt: Date | string,
 *   nowMs: number,
 * }} state
 */
function isVerificationProofUsable({
  roleCode,
  tokenType,
  locked,
  emailVerifiedAt,
  consumedAt,
  revokedAt,
  expiresAt,
  nowMs,
}) {
  return (
    (tokenType === "operational_invitation" ? isClusterScopedRole(roleCode) && !locked : roleCode === ROLES.CUSTOMER) &&
    emailVerifiedAt === null &&
    consumedAt === null &&
    revokedAt === null &&
    new Date(expiresAt).getTime() > nowMs
  );
}

/**
 * Core service implementing Guest self-registration, verification resend, and proof redemption (BR-98, DEC-03).
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 *   repository?: ReturnType<typeof createRegistrationRepository>,
 * }} deps
 */
export function createRegistrationService({ db, config, repository }) {
  const repo = repository ?? createRegistrationRepository(db);
  const outboxKeySpec = parseEncryptionKey(config.OUTBOX_ENCRYPTION_KEY);
  const bcryptRounds = config.NODE_ENV === "test" ? 10 : 12;

  /**
   * Enforce durable PostgreSQL cooldown & rolling hourly cap for existing unverified accounts.
   * Survives process restarts without requiring an extra DB table.
   * @param {import("knex").Knex.Transaction} trx
   * @param {string} userId
   */
  async function assertDurableResendBudget(trx, userId, invitation = false) {
    const stats = await repo.getRecentVerificationStats(trx, userId, invitation ? "operational_invitation" : "email_verification");
    const nowMs = stats.dbNow.getTime();
    const cooldownMs = (invitation ? 60 : config.RATE_LIMIT_EMAIL_COOLDOWN_SECONDS) * 1000;

    if (stats.latestCreatedAt) {
      const elapsedMs = nowMs - stats.latestCreatedAt.getTime();
      if (elapsedMs < cooldownMs) {
        throw durableRateLimitError((cooldownMs - elapsedMs) / 1000);
      }
    }

    if (stats.hourlyCount >= (invitation ? 5 : config.RATE_LIMIT_EMAIL_HOURLY_MAX) && stats.oldestInHour) {
      const remainingMs = stats.oldestInHour.getTime() + 3600 * 1000 - nowMs;
      throw durableRateLimitError(Math.max(1, remainingMs / 1000));
    }
  }

  /**
   * Revoke prior unused proofs, supersede prior pending outbox jobs, issue a new 24h proof,
   * and persist an AES-256-GCM encrypted Core outbox job inside the active user-locked transaction.
   * @param {import("knex").Knex.Transaction} trx
   * @param {{ user: any, requestId: string, supersedeExisting: boolean, invitation?: boolean }} params
   */
  async function issueProofAndEnqueueOutbox(
    trx,
    { user, requestId, supersedeExisting, invitation = false },
  ) {
    const templateType = invitation ? NOTIFICATION_TEMPLATE_TYPES.OPERATIONAL_INVITATION : NOTIFICATION_TEMPLATE_TYPES.EMAIL_VERIFICATION;
    const eventType = invitation ? S2S_CONTRACTS.OPERATIONAL_INVITATION_EVENT_TYPE : S2S_CONTRACTS.EMAIL_VERIFICATION_EVENT_TYPE;
    if (supersedeExisting) {
      await repo.revokeUnusedVerificationTokens(trx, user.id, undefined, templateType);
      await repo.supersedePendingVerificationOutbox(trx, user.id, eventType);
    }

    const dbNow = await repo.getDbNow(trx);
    const expiresAt = new Date(dbNow.getTime() + VERIFICATION_TTL_MS);
    const rawToken = generateVerificationToken();
    const tokenHash = sha256Hex(rawToken);
    const operationId = randomUUID();
    const verificationUrl = `${config.APP_ORIGIN}/verify-email#token=${rawToken}`;

    await repo.insertVerificationToken(trx, {
      userId: user.id,
      tokenHash,
      expiresAt,
      tokenType: templateType,
    });

    const sendBefore = expiresAt.toISOString();
    const data = {
      fullName: user.full_name,
      ...(invitation ? { activationUrl: verificationUrl } : { verificationUrl }),
      expiresInHours: VERIFICATION_TTL_HOURS,
    };
    const payloadDigest = computeCanonicalPayloadDigest({
      deliveryId: operationId,
      templateType,
      recipientEmail: user.email,
      userId: user.id,
      sendBefore,
      data,
    });

    const aad = `${eventType}:${operationId}`;
    const secret = invitation
      ? { recipientEmail: user.email, data }
      : { recipientEmail: user.email, fullName: user.full_name, verificationUrl };
    const encrypted = encryptOutboxSecret(secret, outboxKeySpec, aad);

    await repo.insertOutboxEvent(trx, {
      operationId,
      targetService: "notification",
      eventType,
      aggregateId: user.id,
      requestId,
      payload: {
        version: 1,
        templateType,
        userId: user.id,
        sendBefore,
        expiresInHours: VERIFICATION_TTL_HOURS,
        payloadDigest,
        encrypted,
      },
    });
  }

  return {
    /** @param {import("knex").Knex.Transaction} trx @param {{user:any,requestId:string,replacement:boolean}} input */
    async issueOperationalInvitation(trx, { user, requestId, replacement }) {
      if (replacement) await assertDurableResendBudget(trx, user.id, true);
      await issueProofAndEnqueueOutbox(trx, { user, requestId, supersedeExisting: replacement, invitation: true });
    },
    /** @param {import("knex").Knex.Transaction} trx @param {string} userId */
    async revokeOperationalInvitation(trx, userId) {
      await repo.revokeUnusedVerificationTokens(trx, userId, undefined, NOTIFICATION_TEMPLATE_TYPES.OPERATIONAL_INVITATION);
      await repo.supersedePendingVerificationOutbox(trx, userId, S2S_CONTRACTS.OPERATIONAL_INVITATION_EVENT_TYPE);
    },
    /**
     * Register a Guest as an unverified Customer or reissue proof for an existing unverified Customer.
     * Never overwrites existing full_name or discloses account existence.
     * @param {{ fullName: string, email: string, requestId: string }} input
     */
    async register({ fullName, email, requestId }) {
      await db.transaction(async (trx) => {
        const { user, created } =
          await repo.findOrCreateUnverifiedCustomerForUpdate(trx, {
            email,
            fullName,
          });

        if (!user) {
          return;
        }

        // Verified customers or operational accounts produce zero proofs or disclosure
        if (user.role_code !== ROLES.CUSTOMER || user.email_verified_at !== null) {
          return;
        }

        if (!created) {
          await assertDurableResendBudget(trx, user.id);
        }

        await issueProofAndEnqueueOutbox(trx, {
          user,
          requestId,
          supersedeExisting: !created,
        });
      });

      return { message: GENERIC_VERIFICATION_GUIDANCE };
    },

    /**
     * Reissue a single-use 24h verification proof for an existing unverified Customer.
     * Returns identical guidance for unknown, verified, and operational emails.
     * @param {{ email: string, requestId: string }} input
     */
    async resendVerification({ email, requestId }) {
      await db.transaction(async (trx) => {
        const user = await repo.findUserByEmailForUpdate(trx, email);
        if (
          !user ||
          user.role_code !== ROLES.CUSTOMER ||
          user.email_verified_at !== null
        ) {
          return;
        }

        await assertDurableResendBudget(trx, user.id);

        await issueProofAndEnqueueOutbox(trx, {
          user,
          requestId,
          supersedeExisting: true,
        });
      });

      return { message: GENERIC_VERIFICATION_GUIDANCE };
    },

    /**
     * Atomically redeem a verification proof, set the user's password hash, and mark email verified
     * without signing the user in (BR-98, DEC-03).
     * @param {{ token: string, password: string }} input
     */
    async verifyEmail({ token, password }) {
      const tokenHash = sha256Hex(token);
      const preview = await repo.findVerificationTokenWithUser(tokenHash);

      if (
        !preview ||
        !isVerificationProofUsable({
          roleCode: preview.role_code,
          tokenType: preview.token_type,
          locked: preview.is_locked,
          emailVerifiedAt: preview.email_verified_at,
          consumedAt: preview.consumed_at,
          revokedAt: preview.revoked_at,
          expiresAt: preview.expires_at,
          nowMs: new Date(preview.db_now).getTime(),
        })
      ) {
        throw invalidVerificationProofError();
      }

      assertPasswordDiffersFromIdentity(password, preview);

      // Hash outside the DB row lock, then verify & commit atomically under FOR UPDATE locks
      const passwordHash = await bcrypt.hash(password, bcryptRounds);

      await db.transaction(async (trx) => {
        const lockedUser = await repo.findUserByIdForUpdate(trx, preview.user_id);
        const lockedToken = await repo.findTokenByIdForUpdate(
          trx,
          preview.token_id,
        );
        const dbNow = await repo.getDbNow(trx);

        if (
          !lockedUser ||
          !lockedToken ||
          !isVerificationProofUsable({
            roleCode: lockedUser.role_code,
            tokenType: lockedToken.token_type,
            locked: lockedUser.is_locked,
            emailVerifiedAt: lockedUser.email_verified_at,
            consumedAt: lockedToken.consumed_at,
            revokedAt: lockedToken.revoked_at,
            expiresAt: lockedToken.expires_at,
            nowMs: dbNow.getTime(),
          })
        ) {
          throw invalidVerificationProofError();
        }

        assertPasswordDiffersFromIdentity(password, lockedUser);
        await repo.consumeTokenAndActivateUser(trx, {
          tokenId: lockedToken.id,
          userId: lockedUser.id,
          passwordHash,
          tokenType: lockedToken.token_type,
        });
      });

      return { message: VERIFICATION_SUCCESS_MESSAGE };
    },
  };
}
