import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import {
  ERROR_CODES,
  NOTIFICATION_TEMPLATE_TYPES,
  ROLES,
  S2S_CONTRACTS,
} from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";
import { forbiddenError } from "../errors/auth-errors.js";
import { createAccountRepository } from "../repositories/account-repository.js";
import {
  computeCanonicalPayloadDigest,
  encryptOutboxSecret,
  generateVerificationToken,
  parseEncryptionKey,
  sha256Hex,
} from "./payload-crypto.js";

const EMAIL_CHANGE_TTL_MINUTES = 30;
const EMAIL_CHANGE_TTL_MS = EMAIL_CHANGE_TTL_MINUTES * 60 * 1000;
const NOTICE_SEND_BEFORE_MS = 24 * 60 * 60 * 1000;

function sessionRevokedError() {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.AUTH_SESSION_REVOKED,
    message: "Session has been revoked or account is unavailable",
    headers: { "WWW-Authenticate": "Bearer" },
  });
}

function invalidEmailChangeProofError() {
  return new AppError({
    statusCode: 422,
    code: ERROR_CODES.AUTH_VERIFICATION_INVALID,
    message: "Confirmation link is invalid or has expired.",
  });
}

function emailConflictError() {
  return new AppError({
    statusCode: 409,
    code: ERROR_CODES.CONFLICT,
    message: "Email address is already in use.",
  });
}

/**
 * @param {number} retryAfterSeconds
 */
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
 * Determine whether a user row is eligible for local-password email change (`BR-111`, `DEC-09`).
 * Only active, unlocked, verified Customers with a local `password_hash` are eligible.
 * @param {{
 *   role_code?: string,
 *   is_locked?: boolean,
 *   email_verified_at?: Date | string | null,
 *   password_hash?: string | null,
 * } | null | undefined} user
 * @returns {boolean}
 */
export function canCustomerChangeEmail(user) {
  if (!user) return false;
  return (
    user.role_code === ROLES.CUSTOMER &&
    user.is_locked === false &&
    user.email_verified_at !== null &&
    user.email_verified_at !== undefined &&
    typeof user.password_hash === "string" &&
    user.password_hash.length > 0
  );
}

/**
 * Shape an allowlisted `ACC-01`/`ACC-02` `Profile` DTO.
 * Never returns `password_hash`, `session_version`, `proposed_email`, or proof digests.
 * @param {{
 *   id?: string,
 *   full_name: string,
 *   email: string,
 *   email_verified_at: Date | string | null,
 *   phone: string | null,
 *   password_hash: string | null,
 *   role_code: string,
 *   is_locked: boolean,
 *   session_version: number,
 * }} user
 * @param {{
 *   status: string,
 *   issued_session_version: number,
 *   expires_at: Date | string,
 *   current_confirmed_at: Date | string | null,
 *   proposed_confirmed_at: Date | string | null,
 *   proposed_email?: string | null,
 *   current_proof_hash?: string | null,
 *   proposed_proof_hash?: string | null,
 * } | null | undefined} openEmailChange
 * @param {Date} [now]
 * @param {{
 *   googleIdentity?: { created_at: Date | string } | null,
 *   googleOAuthEnabled?: boolean,
 * }} [options]
 */
export function toProfileDto(
  user,
  openEmailChange = null,
  now = new Date(),
  options = {},
) {
  let pendingEmailChange = null;
  if (
    openEmailChange &&
    openEmailChange.status === "pending" &&
    openEmailChange.issued_session_version === user.session_version &&
    new Date(openEmailChange.expires_at).getTime() > now.getTime()
  ) {
    pendingEmailChange = {
      status: "pending",
      expiresAt: new Date(openEmailChange.expires_at).toISOString(),
      confirmed: {
        current: openEmailChange.current_confirmed_at !== null,
        proposed: openEmailChange.proposed_confirmed_at !== null,
      },
    };
  }

  const googleIdentity = options.googleIdentity ?? null;
  const linked = Boolean(googleIdentity);
  const linkedAt =
    linked && googleIdentity?.created_at
      ? new Date(googleIdentity.created_at).toISOString()
      : null;
  const canLink =
    Boolean(options.googleOAuthEnabled) &&
    !linked &&
    canCustomerChangeEmail(user);

  return {
    fullName: user.full_name,
    email: user.email,
    emailVerified:
      user.email_verified_at !== null && user.email_verified_at !== undefined,
    phone: user.phone ?? null,
    canChangeEmail: canCustomerChangeEmail(user),
    pendingEmailChange,
    googleAccount: {
      linked,
      linkedAt,
      canLink,
    },
  };
}

/**
 * Map a joined Core booking row + ordered seat labels into the `ACC-03` `BookingHistoryItem` DTO.
 * Returns `totalVnd: null` for unpriced draft holds; non-negative integer once priced/locked.
 * Never includes `bookingCode` (`BR-103`).
 * @param {{
 *   id: string,
 *   movie_title: string,
 *   cinema_name: string,
 *   scheduled_start: Date | string,
 *   status: "pending" | "confirmed" | "expired" | "cancelled",
 *   is_locked: boolean,
 *   total_amount_vnd: string | number,
 *   has_priced_selection?: boolean,
 * }} row
 * @param {string[]} seatLabels
 */
export function toBookingHistoryItemDto(row, seatLabels) {
  const numericTotal = Number(row.total_amount_vnd ?? 0);
  const isPriced =
    row.is_locked === true ||
    row.status === "confirmed" ||
    row.status === "cancelled" ||
    numericTotal > 0 ||
    Boolean(row.has_priced_selection);

  return {
    id: row.id,
    movieTitle: row.movie_title,
    cinemaName: row.cinema_name,
    scheduledStart: new Date(row.scheduled_start).toISOString(),
    seatLabels,
    totalVnd: isPriced ? numericTotal : null,
    status: row.status,
  };
}

/**
 * Core service implementing Customer profile (`ACC-01`/`ACC-02`), owned booking history (`ACC-03`),
 * and dual-mailbox email change (`ACC-04`/`ACC-05`).
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 *   repository?: ReturnType<typeof createAccountRepository>,
 *   comparePassword?: (plain: string, hash: string) => Promise<boolean>,
 *   onBeforeCommitEmailChange?: (ctx: {
 *     trx: import("knex").Knex.Transaction,
 *     userId: string,
 *     oldEmail: string,
 *     newEmail: string,
 *   }) => Promise<void>,
 * }} deps
 */
export function createAccountService({
  db,
  config,
  repository,
  comparePassword = bcrypt.compare,
  onBeforeCommitEmailChange,
}) {
  const repo = repository ?? createAccountRepository(db);
  const outboxKeySpec = parseEncryptionKey(config.OUTBOX_ENCRYPTION_KEY);

  /**
   * Enforce durable PostgreSQL 60-second replacement cooldown & 5/hour rolling cap (`BR-111`).
   * @param {import("knex").Knex.Transaction} trx
   * @param {string} userId
   */
  async function assertEmailChangeBudget(trx, userId) {
    const stats = await repo.getRecentEmailChangeStats(trx, userId);
    const nowMs = stats.dbNow.getTime();
    const cooldownMs = config.RATE_LIMIT_EMAIL_COOLDOWN_SECONDS * 1000;

    if (stats.latestCreatedAt) {
      const elapsedMs = nowMs - stats.latestCreatedAt.getTime();
      if (elapsedMs < cooldownMs) {
        throw durableRateLimitError((cooldownMs - elapsedMs) / 1000);
      }
    }

    if (
      stats.hourlyCount >= config.RATE_LIMIT_EMAIL_HOURLY_MAX &&
      stats.oldestInHour
    ) {
      const remainingMs = stats.oldestInHour.getTime() + 3600 * 1000 - nowMs;
      throw durableRateLimitError(Math.max(1, remainingMs / 1000));
    }
  }

  /**
   * Encrypt and persist one `email_change_confirmation` outbox row inside the active transaction.
   * @param {import("knex").Knex.Transaction} trx
   * @param {{
   *   userId: string,
   *   recipientEmail: string,
   *   mailbox: "current" | "proposed",
   *   rawProof: string,
   *   expiresAt: Date,
   *   requestId: string,
   * }} params
   */
  async function enqueueEmailChangeConfirmation(
    trx,
    { userId, recipientEmail, mailbox, rawProof, expiresAt, requestId },
  ) {
    const operationId = randomUUID();
    const confirmationUrl = `${config.APP_ORIGIN}/account/confirm-email#proof=${rawProof}`;
    const sendBefore = expiresAt.toISOString();
    const eventType = S2S_CONTRACTS.EMAIL_CHANGE_CONFIRMATION_EVENT_TYPE;

    const payloadDigest = computeCanonicalPayloadDigest({
      deliveryId: operationId,
      templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
      recipientEmail,
      userId,
      sendBefore,
      data: {
        confirmationUrl,
        mailbox,
      },
    });

    const aad = `${eventType}:${operationId}`;
    const encrypted = encryptOutboxSecret(
      {
        recipientEmail,
        data: { confirmationUrl, mailbox },
      },
      outboxKeySpec,
      aad,
    );

    await repo.insertOutboxEvent(trx, {
      operationId,
      targetService: "notification",
      eventType,
      aggregateId: userId,
      requestId,
      payload: {
        version: 1,
        templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
        userId,
        sendBefore,
        payloadDigest,
        encrypted,
      },
    });
  }

  /**
   * Encrypt and persist one `credential_change_notice` outbox row inside the active transaction.
   * @param {import("knex").Knex.Transaction} trx
   * @param {{
   *   userId: string,
   *   recipientEmail: string,
   *   changedAt: Date,
   *   requestId: string,
   * }} params
   */
  async function enqueueCredentialChangeNotice(
    trx,
    { userId, recipientEmail, changedAt, requestId },
  ) {
    const operationId = randomUUID();
    const changedAtIso = changedAt.toISOString();
    const sendBefore = new Date(
      changedAt.getTime() + NOTICE_SEND_BEFORE_MS,
    ).toISOString();
    const eventType = S2S_CONTRACTS.CREDENTIAL_CHANGE_NOTICE_EVENT_TYPE;

    const payloadDigest = computeCanonicalPayloadDigest({
      deliveryId: operationId,
      templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
      recipientEmail,
      userId,
      sendBefore,
      data: {
        change: "email_changed",
        changedAt: changedAtIso,
      },
    });

    const aad = `${eventType}:${operationId}`;
    const encrypted = encryptOutboxSecret(
      {
        recipientEmail,
        data: { change: "email_changed", changedAt: changedAtIso },
      },
      outboxKeySpec,
      aad,
    );

    await repo.insertOutboxEvent(trx, {
      operationId,
      targetService: "notification",
      eventType,
      aggregateId: userId,
      requestId,
      payload: {
        version: 1,
        templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
        userId,
        sendBefore,
        payloadDigest,
        encrypted,
      },
    });
  }

  return {
    /**
     * `ACC-01` Read the authenticated Customer's profile and live pending email-change progress.
     * @param {{ userId: string }} input
     */
    async getProfile({ userId }) {
      const user = await repo.findUserProfileById(db, userId);
      if (!user || user.is_locked || !user.email_verified_at) {
        throw sessionRevokedError();
      }
      const openReq = await repo.findOpenEmailChangeByUserId(db, userId);
      const googleIdentity = repo.findGoogleIdentityByUserId
        ? await repo.findGoogleIdentityByUserId(db, userId)
        : null;
      const dbNow = openReq?.db_now ? new Date(openReq.db_now) : new Date();
      return toProfileDto(user, openReq, dbNow, {
        googleIdentity,
        googleOAuthEnabled: Boolean(config.GOOGLE_OAUTH_ENABLED),
      });
    },

    /**
     * `ACC-02` Update permitted Customer profile fields (`fullName`, `phone`) while preserving prior bookings.
     * @param {{ userId: string, sessionVersion: number, fullName?: string, phone?: string | null }} input
     */
    async updateProfile({ userId, sessionVersion, fullName, phone }) {
      return db.transaction(async (trx) => {
        const lockedUser = await repo.findUserProfileByIdForUpdate(trx, userId);
        if (
          !lockedUser ||
          lockedUser.role_code !== ROLES.CUSTOMER ||
          lockedUser.is_locked ||
          !lockedUser.email_verified_at ||
          lockedUser.session_version !== sessionVersion
        ) {
          throw sessionRevokedError();
        }

        /** @type {{ full_name?: string, phone?: string | null }} */
        const patch = {};
        if (fullName !== undefined) {
          patch.full_name = fullName;
        }
        if (phone !== undefined) {
          patch.phone = phone;
        }

        const updatedUser = await repo.updateUserProfile(trx, userId, patch);
        const openReq = await repo.findOpenEmailChangeByUserId(trx, userId);
        const googleIdentity = repo.findGoogleIdentityByUserId
          ? await repo.findGoogleIdentityByUserId(trx, userId)
          : null;
        const dbNow = openReq?.db_now ? new Date(openReq.db_now) : new Date();
        return toProfileDto(updatedUser, openReq, dbNow, {
          googleIdentity,
          googleOAuthEnabled: Boolean(config.GOOGLE_OAUTH_ENABLED),
        });
      });
    },

    /**
     * `ACC-03` List strictly owned bookings for the authenticated Customer.
     * @param {{
     *   userId: string,
     *   page: number,
     *   pageSize: number,
     *   status?: "pending" | "confirmed" | "expired" | "cancelled",
     *   dateFrom?: string,
     *   dateTo?: string,
     * }} input
     */
    async listBookings({ userId, page, pageSize, status, dateFrom, dateTo }) {
      const { rows, seatLabelsByBookingId, totalItems } =
        await repo.listOwnedBookings({
          userId,
          page,
          pageSize,
          status,
          dateFrom,
          dateTo,
        });

      return {
        items: rows.map((row) =>
          toBookingHistoryItemDto(row, seatLabelsByBookingId.get(row.id) ?? []),
        ),
        page,
        pageSize,
        totalItems,
      };
    },

    /**
     * `ACC-04` Initiate a dual-mailbox verified email change after local password verification.
     * @param {{
     *   userId: string,
     *   sessionVersion: number,
     *   newEmail: string,
     *   currentPassword: string,
     *   requestId: string,
     * }} input
     */
    async requestEmailChange({
      userId,
      sessionVersion,
      newEmail,
      currentPassword,
      requestId,
    }) {
      // Perform bcrypt password verification outside the PostgreSQL row lock
      const previewUser = await repo.findUserProfileById(db, userId);
      if (
        !previewUser ||
        previewUser.is_locked ||
        !previewUser.email_verified_at ||
        previewUser.session_version !== sessionVersion
      ) {
        throw sessionRevokedError();
      }
      if (!canCustomerChangeEmail(previewUser)) {
        throw forbiddenError(
          "Email change requires a Customer account with a local password",
        );
      }

      const passwordMatches = await comparePassword(
        currentPassword,
        previewUser.password_hash,
      );
      if (!passwordMatches) {
        throw new AppError({
          statusCode: 422,
          code: ERROR_CODES.VALIDATION_ERROR,
          message: "Request validation failed",
          details: [
            {
              field: "currentPassword",
              message: "Current password is incorrect",
            },
          ],
        });
      }

      const normalizedNewEmail = newEmail.trim().toLowerCase();
      if (normalizedNewEmail === previewUser.email) {
        throw new AppError({
          statusCode: 422,
          code: ERROR_CODES.VALIDATION_ERROR,
          message: "Request validation failed",
          details: [
            {
              field: "newEmail",
              message: "New email must be different from your current email",
            },
          ],
        });
      }

      return db.transaction(async (trx) => {
        const lockedUser = await repo.findUserProfileByIdForUpdate(trx, userId);
        if (
          !lockedUser ||
          lockedUser.is_locked ||
          !lockedUser.email_verified_at ||
          lockedUser.password_hash !== previewUser.password_hash ||
          lockedUser.session_version !== sessionVersion
        ) {
          throw sessionRevokedError();
        }
        if (!canCustomerChangeEmail(lockedUser)) {
          throw forbiddenError(
            "Email change requires a Customer account with a local password",
          );
        }
        if (normalizedNewEmail === lockedUser.email) {
          throw new AppError({
            statusCode: 422,
            code: ERROR_CODES.VALIDATION_ERROR,
            message: "Request validation failed",
            details: [
              {
                field: "newEmail",
                message: "New email must be different from your current email",
              },
            ],
          });
        }

        await assertEmailChangeBudget(trx, userId);

        const emailTaken = await repo.isEmailRegistered(
          trx,
          normalizedNewEmail,
          userId,
        );
        if (emailTaken) {
          throw emailConflictError();
        }

        await repo.closeOpenEmailChangesForUser(trx, userId, "replaced");
        await repo.supersedePendingEmailChangeOutbox(trx, userId);

        const dbNow = await repo.getDbNow(trx);
        const expiresAt = new Date(dbNow.getTime() + EMAIL_CHANGE_TTL_MS);
        const currentRawProof = generateVerificationToken();
        const proposedRawProof = generateVerificationToken();

        await repo.insertEmailChangeRequest(trx, {
          userId,
          proposedEmail: normalizedNewEmail,
          issuedSessionVersion: lockedUser.session_version,
          currentProofHash: sha256Hex(currentRawProof),
          proposedProofHash: sha256Hex(proposedRawProof),
          expiresAt,
        });

        await enqueueEmailChangeConfirmation(trx, {
          userId,
          recipientEmail: lockedUser.email,
          mailbox: "current",
          rawProof: currentRawProof,
          expiresAt,
          requestId,
        });
        await enqueueEmailChangeConfirmation(trx, {
          userId,
          recipientEmail: normalizedNewEmail,
          mailbox: "proposed",
          rawProof: proposedRawProof,
          expiresAt,
          requestId,
        });

        return {
          status: "pending",
          expiresAt: expiresAt.toISOString(),
          confirmed: {
            current: false,
            proposed: false,
          },
        };
      });
    },

    /**
     * `ACC-05` Confirm one mailbox proof of an active email-change request.
     * Terminal closure/scrubbing (`expired`, `revoked`, `conflict`) commits before throwing the HTTP error.
     * @param {{
     *   userId: string,
     *   sessionVersion: number,
     *   proof: string,
     *   requestId: string,
     * }} input
     */
    async confirmEmailChange({ userId, sessionVersion, proof, requestId }) {
      const proofHash = sha256Hex(proof);

      const outcome = await db.transaction(async (trx) => {
        const lockedUser = await repo.findUserProfileByIdForUpdate(trx, userId);
        if (
          !lockedUser ||
          lockedUser.is_locked ||
          !lockedUser.email_verified_at ||
          lockedUser.session_version !== sessionVersion
        ) {
          return { kind: "session_revoked" };
        }
        if (!canCustomerChangeEmail(lockedUser)) {
          return { kind: "forbidden" };
        }

        const openReq = await repo.findOpenEmailChangeByUserIdForUpdate(
          trx,
          userId,
        );
        if (!openReq) {
          return { kind: "invalid" };
        }

        const dbNow = new Date(openReq.db_now);

        if (new Date(openReq.expires_at).getTime() <= dbNow.getTime()) {
          await repo.closeAndScrubEmailChangeRequest(trx, {
            requestId: openReq.id,
            status: "expired",
          });
          await repo.supersedePendingEmailChangeOutbox(trx, userId);
          return { kind: "invalid" };
        }

        if (openReq.issued_session_version !== lockedUser.session_version) {
          await repo.closeAndScrubEmailChangeRequest(trx, {
            requestId: openReq.id,
            status: "revoked",
          });
          await repo.supersedePendingEmailChangeOutbox(trx, userId);
          return { kind: "invalid" };
        }

        /** @type {"current" | "proposed" | null} */
        let matchedMailbox = null;
        if (openReq.current_proof_hash === proofHash) {
          matchedMailbox = "current";
        } else if (openReq.proposed_proof_hash === proofHash) {
          matchedMailbox = "proposed";
        }

        if (!matchedMailbox) {
          return { kind: "invalid" };
        }

        const alreadyConfirmed =
          matchedMailbox === "current"
            ? openReq.current_confirmed_at !== null
            : openReq.proposed_confirmed_at !== null;
        if (alreadyConfirmed) {
          return { kind: "invalid" };
        }

        const otherConfirmed =
          matchedMailbox === "current"
            ? openReq.proposed_confirmed_at !== null
            : openReq.current_confirmed_at !== null;

        if (!otherConfirmed) {
          const updated = await repo.markEmailChangeMailboxConfirmed(
            trx,
            openReq.id,
            matchedMailbox,
          );
          return {
            kind: "pending",
            progress: {
              status: "pending",
              expiresAt: new Date(updated.expires_at).toISOString(),
              confirmed: {
                current: updated.current_confirmed_at !== null,
                proposed: updated.proposed_confirmed_at !== null,
              },
            },
          };
        }

        // Second confirmation: recheck uniqueness under SAVEPOINT & commit atomically
        const oldEmail = lockedUser.email;
        const newEmail = openReq.proposed_email;

        const commitResult = await repo.tryCommitUserEmailChange(trx, {
          userId,
          newEmail,
        });
        if (!commitResult.ok) {
          await repo.closeAndScrubEmailChangeRequest(trx, {
            requestId: openReq.id,
            status: "conflict",
          });
          await repo.supersedePendingEmailChangeOutbox(trx, userId);
          return { kind: "conflict" };
        }

        await repo.closeAndScrubEmailChangeRequest(trx, {
          requestId: openReq.id,
          status: "completed",
          markMailboxConfirmed: matchedMailbox,
        });
        await repo.supersedePendingEmailChangeOutbox(trx, userId);
        await repo.revokeAllUserSessionsAndTokens(trx, userId);

        await enqueueCredentialChangeNotice(trx, {
          userId,
          recipientEmail: oldEmail,
          changedAt: commitResult.changedAt,
          requestId,
        });
        await enqueueCredentialChangeNotice(trx, {
          userId,
          recipientEmail: newEmail,
          changedAt: commitResult.changedAt,
          requestId,
        });

        if (typeof onBeforeCommitEmailChange === "function") {
          await onBeforeCommitEmailChange({ trx, userId, oldEmail, newEmail });
        }

        return {
          kind: "completed",
          progress: {
            status: "completed",
            expiresAt: new Date(openReq.expires_at).toISOString(),
            confirmed: {
              current: true,
              proposed: true,
            },
          },
        };
      });

      if (outcome.kind === "session_revoked") throw sessionRevokedError();
      if (outcome.kind === "forbidden") {
        throw forbiddenError(
          "Email change requires a Customer account with a local password",
        );
      }
      if (outcome.kind === "invalid") throw invalidEmailChangeProofError();
      if (outcome.kind === "conflict") throw emailConflictError();

      return outcome.progress;
    },
  };
}
