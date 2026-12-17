import {
  ROLES,
  isClusterScopedRole,
} from "@cinema-booking-system/shared/contracts";
import {
  forbiddenError,
  notFoundError,
  unauthorizedError,
} from "../errors/auth-errors.js";

/**
 * @typedef {Readonly<{
 *   cinemaClusterId: string | null,
 *   isSystemWide: boolean,
 * }>} CinemaScope
 */

/**
 * Reusable single-cluster isolation middleware per BR-70, BR-92, SEC-03, and system-architecture.md §8.4.
 * - For `staff` and `manager`: derives `req.scope.cinemaClusterId` strictly from authenticated server state,
 *   ignoring client-supplied query/body/path filters and returning `404 RESOURCE_NOT_FOUND` on foreign clusters.
 * - For `admin`: sets `req.scope = { cinemaClusterId: null, isSystemWide: true }`.
 * - For `customer`: rejects with `403 AUTH_FORBIDDEN`.
 *
 * @param {{ clusterParam?: string }} [options]
 */
export function scopeToCinema({ clusterParam } = {}) {
  /**
   * @param {import("express").Request & {
   *   auth?: { role?: string, cinemaClusterId?: string | null },
   *   scope?: CinemaScope,
   * }} req
   * @param {import("express").Response} _res
   * @param {import("express").NextFunction} next
   */
  return function scopeToCinemaMiddleware(req, _res, next) {
    if (!req.auth) {
      next(unauthorizedError());
      return;
    }

    const { role, cinemaClusterId } = req.auth;

    if (role === ROLES.ADMIN) {
      req.scope = Object.freeze({
        cinemaClusterId: null,
        isSystemWide: true,
      });
      next();
      return;
    }

    if (isClusterScopedRole(role)) {
      if (!cinemaClusterId) {
        next(forbiddenError("Account is missing an assigned cinema cluster"));
        return;
      }

      req.scope = Object.freeze({
        cinemaClusterId,
        isSystemWide: false,
      });

      if (clusterParam && req.params?.[clusterParam] !== undefined) {
        if (req.params[clusterParam] !== cinemaClusterId) {
          next(notFoundError());
          return;
        }
      }

      next();
      return;
    }

    next(
      forbiddenError("Operational cinema scope is not permitted for this role"),
    );
  };
}

/**
 * Extract the verified CinemaScope from an Express request, failing closed if middleware was omitted.
 * @param {any} req
 * @returns {CinemaScope}
 */
function requireScope(req) {
  if (!req?.scope) {
    throw forbiddenError("Cinema scope context is required");
  }
  return req.scope;
}

/**
 * Enforce single-resource cluster isolation without disclosing existence across clusters (BR-92).
 * Throws `404 RESOURCE_NOT_FOUND` when the resource is absent or belongs to a foreign cluster.
 *
 * @param {any} req Express request populated by `scopeToCinema()`
 * @param {string | null | undefined} resourceCinemaClusterId
 */
export function assertClusterAccess(req, resourceCinemaClusterId) {
  if (!resourceCinemaClusterId) {
    throw notFoundError();
  }
  const scope = requireScope(req);
  if (!scope.isSystemWide && scope.cinemaClusterId !== resourceCinemaClusterId) {
    throw notFoundError();
  }
}

/**
 * Derive a Knex/SQL filter object for collection queries and FR-18 reports.
 * Always forces server-assigned `cinema_cluster_id` for `staff`/`manager`, ignoring client-supplied IDs.
 *
 * @param {any} req Express request populated by `scopeToCinema()`
 * @param {string | undefined} [requestedClusterId] Optional filter respected only for system-wide `admin`
 * @returns {{ cinema_cluster_id?: string }}
 */
export function getScopedClusterFilter(req, requestedClusterId) {
  const scope = requireScope(req);
  if (!scope.isSystemWide) {
    return { cinema_cluster_id: String(scope.cinemaClusterId) };
  }
  return requestedClusterId ? { cinema_cluster_id: requestedClusterId } : {};
}
