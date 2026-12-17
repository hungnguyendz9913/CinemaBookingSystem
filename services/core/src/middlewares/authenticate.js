import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";
import { unauthorizedError } from "../errors/auth-errors.js";
import { verifyAccessToken } from "../services/access-token.js";

/**
 * Extract raw JWT from `Authorization: Bearer <token>` header.
 * @param {string | undefined} headerValue
 * @returns {string | null}
 */
function extractBearerToken(headerValue) {
  if (typeof headerValue !== "string") return null;
  const parts = headerValue.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== "bearer" || !parts[1]) {
    return null;
  }
  return parts[1];
}

/**
 * Create reusable Core authentication middleware verifying HS256 JWT + live DB session state (SEC-01, BR-101).
 * Populates frozen `req.auth = { userId, email, fullName, role, cinemaClusterId, sessionVersion, jti }`.
 *
 * Error contract:
 * - Missing/malformed/tampered/alg:none JWT → `401 AUTH_UNAUTHORIZED` (`WWW-Authenticate: Bearer`)
 * - Validly signed expired JWT → `401 AUTH_TOKEN_EXPIRED` (SPA refresh-eligible)
 * - Stale `session_version`, `is_locked = true`, unverified, or deleted account → `401 AUTH_SESSION_REVOKED`
 *
 * @param {{
 *   config: {
 *     JWT_ACCESS_SECRET: string,
 *     JWT_ISSUER: string,
 *     JWT_AUDIENCE: string,
 *   },
 *   userAuthRepository: {
 *     findAuthStateById: (userId: string) => Promise<{
 *       id: string,
 *       email: string,
 *       full_name: string,
 *       role_code: string,
 *       cinema_cluster_id: string | null,
 *       email_verified_at: Date | string | null,
 *       session_version: number,
 *       is_locked: boolean,
 *     } | undefined>,
 *   },
 * }} deps
 */
export function createAuthenticate({ config, userAuthRepository }) {
  /**
   * @param {import("express").Request & { auth?: Record<string, unknown> }} req
   * @param {import("express").Response} _res
   * @param {import("express").NextFunction} next
   */
  return async function authenticate(req, _res, next) {
    try {
      const token = extractBearerToken(req.get("authorization"));
      if (!token) {
        throw unauthorizedError("Missing or malformed Authorization header");
      }

      const claims = await verifyAccessToken({ token, config });
      const user = await userAuthRepository.findAuthStateById(claims.sub);

      if (
        !user ||
        user.is_locked ||
        !user.email_verified_at ||
        user.session_version !== claims.sessionVersion
      ) {
        throw new AppError({
          statusCode: 401,
          code: ERROR_CODES.AUTH_SESSION_REVOKED,
          message: "Session has been revoked or account is unavailable",
          headers: { "WWW-Authenticate": "Bearer" },
        });
      }

      req.auth = Object.freeze({
        userId: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role_code,
        cinemaClusterId: user.cinema_cluster_id,
        sessionVersion: user.session_version,
        jti: claims.jti,
      });

      next();
    } catch (err) {
      next(err);
    }
  };
}
