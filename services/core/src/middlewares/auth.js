/**
 * Reusable Core authentication, RBAC, and single-cluster isolation guards.
 *
 * Standard route composition order (`doc/system-architecture.md §8.4`):
 *   1. `authenticate` — validates HS256 Bearer JWT + live `users` row (`BR-101`), populates `req.auth`.
 *   2. `authorize(...roles)` — checks `req.auth.role`, returns `403 AUTH_FORBIDDEN` on mismatch.
 *   3. `scopeToCinema({ clusterParam? })` — binds `req.scope` from server state for `staff`/`manager`
 *      (`isSystemWide: true` for `admin`) and rejects foreign `clusterParam` with `404 RESOURCE_NOT_FOUND`.
 *   4. In handlers/services:
 *      - Collections / reports: `getScopedClusterFilter(req, requestedClusterId)`
 *      - Single resources: `assertClusterAccess(req, resource?.cinema_cluster_id)` (`404` on mismatch)
 */
export { createAuthenticate } from "./authenticate.js";
export { authorize } from "./authorize.js";
export {
  assertClusterAccess,
  getScopedClusterFilter,
  scopeToCinema,
} from "./scope-to-cinema.js";
