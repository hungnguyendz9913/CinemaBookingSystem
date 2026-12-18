import {
  ERROR_CODES,
  isValidRole,
} from "@cinema-booking-system/shared/contracts";
import { forbiddenError, unauthorizedError } from "../errors/auth-errors.js";

/**
 * Reusable RBAC middleware enforcing allowed canonical roles (SEC-03, system-architecture.md §8.4).
 * Must run after `authenticate`. Role mismatches fail with `403 AUTH_FORBIDDEN`.
 *
 * @param {...(string | readonly string[])} rolesInput
 */
export function authorize(...rolesInput) {
  const allowedRoles = rolesInput.flat();
  if (allowedRoles.length === 0) {
    throw new Error("At least one allowed role must be specified");
  }
  for (const role of allowedRoles) {
    if (!isValidRole(role)) {
      throw new Error(`Invalid role configured in authorize(): ${String(role)}`);
    }
  }
  const allowedSet = new Set(allowedRoles);

  /**
   * @param {import("express").Request & { auth?: { role?: string } }} req
   * @param {import("express").Response} _res
   * @param {import("express").NextFunction} next
   */
  return function authorizeMiddleware(req, _res, next) {
    if (!req.auth) {
      next(unauthorizedError());
      return;
    }

    if (!allowedSet.has(String(req.auth.role))) {
      next(forbiddenError());
      return;
    }

    next();
  };
}

export { ERROR_CODES };
