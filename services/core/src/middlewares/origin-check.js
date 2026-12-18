import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";

/**
 * Validate and extract a trusted frontend origin from `Origin` (falling back to `Referer` ONLY when `Origin` is absent).
 * Enforces SEC-05 (`doc/system-architecture.md §8.3`).
 * @param {{
 *   originHeader: string | undefined,
 *   refererHeader: string | undefined,
 *   allowedOrigins: Set<string>,
 * }} params
 * @returns {string | null}
 */
export function extractTrustedOrigin({
  originHeader,
  refererHeader,
  allowedOrigins,
}) {
  if (originHeader !== undefined) {
    const trimmed = originHeader.trim();
    if (!trimmed || trimmed === "null") {
      return null;
    }
    try {
      const parsed = new URL(trimmed);
      if (
        (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
        parsed.origin !== trimmed
      ) {
        return null;
      }
      return allowedOrigins.has(parsed.origin) ? parsed.origin : null;
    } catch {
      return null;
    }
  }

  if (typeof refererHeader !== "string" || refererHeader.trim().length === 0) {
    return null;
  }

  try {
    const parsed = new URL(refererHeader.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return allowedOrigins.has(parsed.origin) ? parsed.origin : null;
  } catch {
    return null;
  }
}

/**
 * Create Express middleware enforcing strict Origin/Referer allowlist on cookie-authenticated auth endpoints.
 * Rejects untrusted or missing Origin/Referer with `403 AUTH_ORIGIN_FORBIDDEN` before touching session state.
 * @param {Iterable<string>} allowedOrigins
 * @returns {import("express").RequestHandler}
 */
export function createOriginCheck(allowedOrigins) {
  const allowSet =
    allowedOrigins instanceof Set ? allowedOrigins : new Set(allowedOrigins);

  return function originCheck(req, _res, next) {
    const trustedOrigin = extractTrustedOrigin({
      originHeader: req.get("origin"),
      refererHeader: req.get("referer"),
      allowedOrigins: allowSet,
    });

    if (!trustedOrigin) {
      next(
        new AppError({
          statusCode: 403,
          code: ERROR_CODES.AUTH_ORIGIN_FORBIDDEN,
          message: "Request origin is not permitted",
        }),
      );
      return;
    }

    next();
  };
}
