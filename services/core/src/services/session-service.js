import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";
import { createSessionRepository } from "../repositories/session-repository.js";
import { signAccessToken } from "./access-token.js";
import { hmacSha256Hex } from "./payload-crypto.js";

export const REFRESH_COOKIE_NAME = "refresh_token";
export const REFRESH_COOKIE_PATH = "/api/v1/auth";
export const REFRESH_TOKEN_TTL_DAYS = 7;
export const REFRESH_TOKEN_TTL_MS =
  REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

export const INVALID_CREDENTIALS_MESSAGE =
  "Invalid email or password. If you recently registered, please verify your email before signing in.";

export const ACCOUNT_LOCKED_MESSAGE =
  "This account has been locked. Please contact support or an administrator.";

/** @type {Map<number, string>} */
const dummyHashCache = new Map();

/**
 * Lazily cache a valid bcrypt hash per cost factor so login runs timing-consistent verification
 * even when the email does not exist or has no password_hash (SEC-08).
 * @param {number} rounds
 * @returns {string}
 */
function getDummyPasswordHash(rounds) {
  let cached = dummyHashCache.get(rounds);
  if (!cached) {
    cached = bcrypt.hashSync("cinema-auth-dummy-timing-parity", rounds);
    dummyHashCache.set(rounds, cached);
  }
  return cached;
}

/**
 * Generate a 256-bit CSPRNG opaque base64url refresh token (SEC-02).
 * @returns {string}
 */
export function generateRefreshToken() {
  return randomBytes(32).toString("base64url");
}

/**
 * Build explicit allowlisted user DTO omitting password_hash, token_hash, session_version, and internal fields (SEC-08).
 * Includes additive `hasLocalPassword` boolean per Issue #38 D-04 (`BR-104`, `BR-109`).
 * @param {{
 *   id: string,
 *   email: string,
 *   full_name: string,
 *   role_code: string,
 *   cinema_cluster_id?: string | null,
 *   password_hash?: string | null,
 *   [key: string]: unknown,
 * }} userRow
 */
export function toAuthUserDto(userRow) {
  return {
    id: userRow.id,
    email: userRow.email,
    fullName: userRow.full_name,
    role: userRow.role_code,
    cinemaClusterId: userRow.cinema_cluster_id ?? null,
    hasLocalPassword: Boolean(userRow.password_hash),
  };
}

/**
 * Build Set-Cookie options for the HttpOnly SameSite=Strict refresh_token cookie.
 * @param {{ COOKIE_SECURE?: boolean }} config
 * @returns {import("express").CookieOptions}
 */
export function buildRefreshCookieOptions(config) {
  return {
    httpOnly: true,
    sameSite: "strict",
    path: REFRESH_COOKIE_PATH,
    secure: Boolean(config.COOKIE_SECURE),
    maxAge: REFRESH_TOKEN_TTL_MS,
  };
}

/**
 * Build cookie clearing options (`Max-Age=0` and epoch Expires) matching the refresh cookie scope.
 * @param {{ COOKIE_SECURE?: boolean }} config
 * @returns {import("express").CookieOptions}
 */
export function buildClearRefreshCookieOptions(config) {
  return {
    httpOnly: true,
    sameSite: "strict",
    path: REFRESH_COOKIE_PATH,
    secure: Boolean(config.COOKIE_SECURE),
    maxAge: 0,
    expires: new Date(0),
  };
}

/**
 * Type guard verifying raw refresh cookie value is a non-empty bounded string.
 * @param {unknown} value
 * @returns {value is string}
 */
function isNonEmptyRefreshToken(value) {
  return (
    typeof value === "string" && value.length > 0 && value.length <= 256
  );
}

/**
 * Generate a fresh opaque refresh token and its peppered HMAC-SHA256 digest.
 * @param {string} pepper
 */
function createRefreshTokenPair(pepper) {
  const refreshToken = generateRefreshToken();
  return {
    refreshToken,
    tokenHash: hmacSha256Hex(pepper, refreshToken),
  };
}

function invalidCredentialsError() {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.AUTH_INVALID_CREDENTIALS,
    message: INVALID_CREDENTIALS_MESSAGE,
  });
}

function accountLockedError() {
  return new AppError({
    statusCode: 403,
    code: ERROR_CODES.AUTH_ACCOUNT_LOCKED,
    message: ACCOUNT_LOCKED_MESSAGE,
  });
}

function refreshInvalidError() {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.AUTH_REFRESH_INVALID,
    message: "Refresh session is missing or invalid",
  });
}

function tokenReusedError() {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.AUTH_TOKEN_REUSED,
    message: "Refresh token reuse detected. Session family has been revoked.",
  });
}

function sessionRevokedError() {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.AUTH_SESSION_REVOKED,
    message: "Session has been revoked or account is unavailable",
  });
}

/**
 * Core service implementing credential login, strict single-use refresh rotation,
 * reuse family revocation, and logout (FR-10, UC-08, SEC-01, SEC-02, SEC-08, BR-101).
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 *   repository?: ReturnType<typeof createSessionRepository>,
 *   comparePassword?: (plain: string, hash: string) => Promise<boolean>,
 * }} deps
 */
export function createSessionService({
  db,
  config,
  repository,
  comparePassword = (plain, hash) => bcrypt.compare(plain, hash),
}) {
  const repo = repository ?? createSessionRepository(db);
  const bcryptRounds = config.NODE_ENV === "test" ? 10 : 12;
  const dummyPasswordHash = getDummyPasswordHash(bcryptRounds);

  async function buildSessionResult({ user, refreshToken }) {
    const accessToken = await signAccessToken({ user, config });
    return {
      accessToken,
      expiresInSeconds: config.JWT_ACCESS_TTL_SECONDS,
      user: toAuthUserDto(user),
      refreshToken,
    };
  }

  /**
   * Issue a fresh refresh token family and signed access JWT for an already-verified active user
   * inside an existing transaction (`AVS-04`, `SEC-01`, `SEC-02`).
   * @param {import("knex").Knex.Transaction} trx
   * @param {{
   *   id: string,
   *   email: string,
   *   full_name: string,
   *   role_code: string,
   *   cinema_cluster_id?: string | null,
   *   password_hash?: string | null,
   *   session_version: number,
   * }} user
   */
  async function issueSessionForUser(trx, user) {
    const familyId = randomUUID();
    const { refreshToken, tokenHash } = createRefreshTokenPair(
      config.REFRESH_TOKEN_PEPPER,
    );
    await repo.insertRefreshToken(trx, {
      userId: user.id,
      familyId,
      tokenHash,
    });
    return buildSessionResult({ user, refreshToken });
  }

  return {
    issueSessionForUser,

    /**
     * Authenticate verified unlocked users with timing-consistent bcrypt verification.
     * Discloses `403 AUTH_ACCOUNT_LOCKED` ONLY after a verified password match.
     * @param {{ email: string, password: string }} input
     */
    async login({ email, password }) {
      const user = await repo.findUserByEmail(email);
      const hashToCompare = user?.password_hash || dummyPasswordHash;
      const passwordMatches = await comparePassword(password, hashToCompare);

      if (
        !user ||
        !user.password_hash ||
        !user.email_verified_at ||
        !passwordMatches
      ) {
        throw invalidCredentialsError();
      }

      if (user.is_locked) {
        throw accountLockedError();
      }

      return db.transaction(async (trx) => {
        const current = await repo.findUserById(trx, user.id, true);
        if (
          !current?.email_verified_at ||
          current.password_hash !== user.password_hash ||
          current.email !== user.email
        ) {
          throw invalidCredentialsError();
        }
        if (current.is_locked) throw accountLockedError();
        return issueSessionForUser(trx, current);
      });
    },

    /**
     * Atomically rotate a single-use refresh token without any server-side grace window.
     * Replaying a rotated or revoked token revokes the entire family with `reuse_detected`.
     * @param {{ rawRefreshToken: unknown }} input
     */
    async refresh({ rawRefreshToken }) {
      if (!isNonEmptyRefreshToken(rawRefreshToken)) {
        throw refreshInvalidError();
      }

      const tokenHash = hmacSha256Hex(
        config.REFRESH_TOKEN_PEPPER,
        rawRefreshToken,
      );

      // Return structured outcome so family revocation commits atomically before throwing 401
      const outcome = await db.transaction(async (trx) => {
        const existing = await repo.findRefreshTokenByHash(trx, tokenHash);
        if (!existing) {
          return { status: /** @type {const} */ ("invalid") };
        }

        // Match account edits: take the user lock before any refresh-family mutation.
        const user = await repo.findUserById(trx, existing.user_id, true);
        // Serialize rotation and family revocation across concurrent transactions on this family.
        await repo.lockRefreshFamily(trx, existing.family_id);

        if (await repo.hasRevokedTokenInFamily(trx, existing.family_id)) {
          await repo.revokeRefreshFamily(
            trx,
            existing.family_id,
            "reuse_detected",
          );
          return { status: /** @type {const} */ ("reused") };
        }

        const consumed = await repo.consumeRefreshTokenAtomically(
          trx,
          existing.id,
        );

        if (consumed) {
          if (!user || !user.email_verified_at) {
            await repo.revokeRefreshFamily(
              trx,
              consumed.family_id,
              "role_or_scope_changed",
            );
            return { status: /** @type {const} */ ("session_revoked") };
          }
          if (user.is_locked) {
            await repo.revokeRefreshFamily(
              trx,
              consumed.family_id,
              "account_locked",
            );
            return { status: /** @type {const} */ ("session_revoked") };
          }

          const { refreshToken: nextRefreshToken, tokenHash: nextTokenHash } =
            createRefreshTokenPair(config.REFRESH_TOKEN_PEPPER);

          await repo.insertRefreshToken(trx, {
            userId: user.id,
            familyId: consumed.family_id,
            tokenHash: nextTokenHash,
          });

          return {
            status: /** @type {const} */ ("ok"),
            user,
            nextRefreshToken,
          };
        }

        // Conditional UPDATE matched 0 rows: re-read committed state to distinguish reuse vs pure expiry
        const latest = await repo.findRefreshTokenById(trx, existing.id);
        if (!latest) {
          return { status: /** @type {const} */ ("invalid") };
        }

        if (latest.used_at !== null || latest.revoked_at !== null) {
          await repo.revokeRefreshFamily(
            trx,
            latest.family_id,
            "reuse_detected",
          );
          return { status: /** @type {const} */ ("reused") };
        }

        return { status: /** @type {const} */ ("expired") };
      });

      if (outcome.status === "reused") {
        throw tokenReusedError();
      }
      if (outcome.status === "session_revoked") {
        throw sessionRevokedError();
      }
      if (outcome.status !== "ok") {
        throw refreshInvalidError();
      }

      return buildSessionResult({
        user: outcome.user,
        refreshToken: outcome.nextRefreshToken,
      });
    },

    /**
     * Revoke the active session family for the presented refresh cookie (idempotent when absent).
     * @param {{ rawRefreshToken: unknown }} input
     */
    async logout({ rawRefreshToken }) {
      if (!isNonEmptyRefreshToken(rawRefreshToken)) {
        return;
      }

      const tokenHash = hmacSha256Hex(
        config.REFRESH_TOKEN_PEPPER,
        rawRefreshToken,
      );

      await db.transaction(async (trx) => {
        const existing = await repo.findRefreshTokenByHash(trx, tokenHash);
        if (!existing) {
          return;
        }

        await repo.lockRefreshFamily(trx, existing.family_id);
        await repo.revokeRefreshFamily(trx, existing.family_id, "logout");
      });
    },
  };
}
