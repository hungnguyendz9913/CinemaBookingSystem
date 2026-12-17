import { randomUUID } from "node:crypto";
import {
  ERROR_CODES,
  isValidRole,
} from "@cinema-booking-system/shared/contracts";
import { SignJWT, errors as joseErrors, jwtVerify } from "jose";
import { AppError } from "../errors/app-error.js";

const ACCESS_TOKEN_ALGORITHMS = ["HS256"];
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const utf8Encoder = new TextEncoder();

/**
 * @param {string} secret
 * @returns {Uint8Array}
 */
function encodeSecret(secret) {
  return utf8Encoder.encode(secret);
}

/**
 * Sign a short-lived HS256 access JWT per SEC-01 and design.md §3.
 * @param {{
 *   user: {
 *     id: string,
 *     role?: string,
 *     role_code?: string,
 *     cinemaClusterId?: string | null,
 *     cinema_cluster_id?: string | null,
 *     sessionVersion?: number,
 *     session_version?: number,
 *   },
 *   config: {
 *     JWT_ACCESS_SECRET: string,
 *     JWT_ISSUER: string,
 *     JWT_AUDIENCE: string,
 *     JWT_ACCESS_TTL_SECONDS: number,
 *   },
 *   nowEpochSeconds?: number,
 *   ttlSeconds?: number,
 *   jti?: string,
 * }} params
 * @returns {Promise<string>}
 */
export async function signAccessToken({
  user,
  config,
  nowEpochSeconds = Math.floor(Date.now() / 1000),
  ttlSeconds = config.JWT_ACCESS_TTL_SECONDS,
  jti = randomUUID(),
}) {
  const role = user.role ?? user.role_code;
  const cinemaClusterId =
    user.cinemaClusterId !== undefined
      ? user.cinemaClusterId
      : (user.cinema_cluster_id ?? null);
  const sessionVersion = user.sessionVersion ?? user.session_version;

  return new SignJWT({
    role,
    cinemaClusterId,
    sessionVersion,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(user.id)
    .setIssuer(config.JWT_ISSUER)
    .setAudience(config.JWT_AUDIENCE)
    .setJti(jti)
    .setIssuedAt(nowEpochSeconds)
    .setExpirationTime(nowEpochSeconds + ttlSeconds)
    .sign(encodeSecret(config.JWT_ACCESS_SECRET));
}

/**
 * Verify an HS256 access JWT and validate its claims.
 * Distinguishes validly signed expired tokens (AUTH_TOKEN_EXPIRED) from invalid/tampered tokens (AUTH_UNAUTHORIZED).
 * @param {{
 *   token: string,
 *   config: {
 *     JWT_ACCESS_SECRET: string,
 *     JWT_ISSUER: string,
 *     JWT_AUDIENCE: string,
 *   },
 *   currentDate?: Date,
 * }} params
 */
export async function verifyAccessToken({ token, config, currentDate }) {
  if (typeof token !== "string" || token.trim().length === 0) {
    throw createUnauthorizedError("Missing access token");
  }

  let payload;
  try {
    const result = await jwtVerify(
      token,
      encodeSecret(config.JWT_ACCESS_SECRET),
      {
        algorithms: ACCESS_TOKEN_ALGORITHMS,
        issuer: config.JWT_ISSUER,
        audience: config.JWT_AUDIENCE,
        requiredClaims: ["sub", "jti", "iat", "exp"],
        currentDate,
      },
    );
    payload = result.payload;
  } catch (err) {
    if (err instanceof joseErrors.JWTExpired) {
      throw new AppError({
        statusCode: 401,
        code: ERROR_CODES.AUTH_TOKEN_EXPIRED,
        message: "Access token has expired",
        headers: {
          "WWW-Authenticate":
            'Bearer error="invalid_token", error_description="token_expired"',
        },
      });
    }
    throw createUnauthorizedError("Invalid access token");
  }

  const sub = typeof payload.sub === "string" ? payload.sub : "";
  const role = payload.role;
  const sessionVersion = payload.sessionVersion;
  const cinemaClusterId =
    payload.cinemaClusterId === undefined ? null : payload.cinemaClusterId;

  if (
    !UUID_PATTERN.test(sub) ||
    !isValidRole(role) ||
    typeof sessionVersion !== "number" ||
    !Number.isInteger(sessionVersion) ||
    sessionVersion <= 0 ||
    (cinemaClusterId !== null &&
      (typeof cinemaClusterId !== "string" ||
        !UUID_PATTERN.test(cinemaClusterId)))
  ) {
    throw createUnauthorizedError("Invalid access token claims");
  }

  return {
    sub,
    role: /** @type {"customer" | "staff" | "manager" | "admin"} */ (role),
    cinemaClusterId,
    sessionVersion,
    iss: String(payload.iss),
    aud: payload.aud,
    jti: String(payload.jti),
    iat: Number(payload.iat),
    exp: Number(payload.exp),
  };
}

/**
 * @param {string} message
 */
function createUnauthorizedError(message) {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.AUTH_UNAUTHORIZED,
    message,
    headers: { "WWW-Authenticate": "Bearer" },
  });
}
