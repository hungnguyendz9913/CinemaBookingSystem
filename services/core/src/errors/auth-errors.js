import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";

/**
 * Create a standardized 401 AUTH_UNAUTHORIZED error with WWW-Authenticate: Bearer.
 * @param {string} [message]
 */
export function unauthorizedError(message = "Authentication required") {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.AUTH_UNAUTHORIZED,
    message,
    headers: { "WWW-Authenticate": "Bearer" },
  });
}

/**
 * Create a standardized 403 AUTH_FORBIDDEN error.
 * @param {string} [message]
 */
export function forbiddenError(message = "Insufficient role permissions") {
  return new AppError({
    statusCode: 403,
    code: ERROR_CODES.AUTH_FORBIDDEN,
    message,
  });
}

/**
 * Create a standardized 404 RESOURCE_NOT_FOUND error (also used for cross-cluster IDOR per BR-92).
 * @param {string} [message]
 */
export function notFoundError(message = "Resource not found") {
  return new AppError({
    statusCode: 404,
    code: ERROR_CODES.RESOURCE_NOT_FOUND,
    message,
  });
}
