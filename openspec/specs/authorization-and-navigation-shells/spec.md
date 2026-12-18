# authorization-and-navigation-shells Specification

## Purpose

Provides reusable server RBAC and single-cluster isolation controls, standardized API validation and error handling, responsive role-scoped navigation shells, route guards, and safe error recovery views.

## Requirements

### Requirement: Reusable authorization enforces role permissions and single-cluster isolation
Per `SEC-03`, `BR-70`, `BR-92`, `QAS-09`, `actor-analysis.md`, and `system-architecture.md §8.4`, Core SHALL enforce reusable role authorization and server-derived cinema-cluster scoping on protected routes. Role mismatches MUST return `403 AUTH_FORBIDDEN`, while `staff` or `manager` requests targeting resources outside their server-assigned `cinema_cluster_id` MUST ignore client-supplied cluster identifiers and return `404 RESOURCE_NOT_FOUND` without disclosing existence.

#### Scenario: Role mismatch fails with 403 Forbidden
- **WHEN** an authenticated `customer` calls an operational/admin route or an authenticated `admin` calls a `staff`/`manager`-only check-in route
- **THEN** Core rejects the request with `403 AUTH_FORBIDDEN`

#### Scenario: Cross-cluster access ignores client filter and returns 404 Not Found
- **WHEN** a `staff` or `manager` assigned to Cluster A requests a single resource belonging to Cluster B, even while supplying Cluster B's ID in path, query, or body
- **THEN** Core binds scope strictly from server account state and returns `404 RESOURCE_NOT_FOUND`

#### Scenario: Authorized cluster and system-wide roles succeed within scope
- **WHEN** a `staff` or `manager` queries collection endpoints or accesses a resource inside their assigned cluster, or an `admin` accesses permitted system-wide endpoints
- **THEN** Core constrains collection filters to the server cluster for `staff`/`manager` and allows `admin` across clusters

### Requirement: Standard API perimeter enforces validation, limits, health checks, and sanitized errors
Per `SEC-04`, `SEC-06`, `SEC-08`, `OPS-01`, `OPS-02`, `QAS-12`, and `system-architecture.md §§5.2, 9.4`, Core and Notification SHALL validate required environment config on startup, expose `GET /health` checking DB connectivity (`200` / `503`), enforce body-size limits (`413 PAYLOAD_TOO_LARGE`) and PostgreSQL `statement_timeout`, propagate `X-Request-Id`, redact sensitive fields from logs, and emit uniform `{ code, message, requestId, details? }` errors free of stack traces or SQL details.

#### Scenario: Oversized JSON body is rejected with 413
- **WHEN** a caller sends a request body exceeding the configured Express payload limit
- **THEN** the service returns `413 PAYLOAD_TOO_LARGE` using the standard error envelope

#### Scenario: Unexpected server error leaks no internals
- **WHEN** an unexpected unhandled exception occurs during request processing
- **THEN** the service returns `500 INTERNAL_ERROR` with `requestId` and omits stack traces, SQL queries, and secrets

#### Scenario: Health check reports readiness accurately
- **WHEN** `GET /health` runs with database reachable versus unreachable
- **THEN** the service returns `200 OK` when ready and `503 Service Unavailable` when unavailable without exposing connection strings

### Requirement: Responsive shells, route guards, and SCR-SYS-01 enforce Vietnamese UI navigation
Per `FR-10`, `ARC-06`, `ARC-07`, `QAS-04`, `UI-01`–`UI-06`, `sitemap.md §§2, 4`, `ui-prototype.md §§3.2, 5.2`, `SCR-SYS-01`, and `UF-11`, the SPA SHALL render Vietnamese `PublicShell` (`360`/`768`/`1280 px`) and `OpsAdminShell` (`768`/`1280 px`), guard protected routes without auto-refresh loops, render `SCR-SYS-01` for `/forbidden`, unmatched `*`, and route errors, and keep initial client JS `<= 250 KB` gzip with zero server secrets.

#### Scenario: PublicShell adapts navigation for Guest versus Customer across viewports
- **WHEN** a Guest versus an authenticated Customer views the application at `1280 px`, `768 px`, or `360 px`
- **THEN** Guest sees `Phim`, `Tra cứu vé`, and `Đăng nhập`, Customer sees `Phim`, `Hồ sơ`, `Lịch sử vé`, and `Đăng xuất`, and mobile `360 px` renders a drawer navigation with `>= 44 px` touch targets

#### Scenario: OpsAdminShell exposes strictly role-permitted sidebar items
- **WHEN** an authenticated `staff`, `manager`, or `admin` views `OpsAdminShell` at `1280 px` or `768 px` (collapsible drawer)
- **THEN** `staff` sees only `Suất chiếu`, `manager` sees `Suất chiếu`, `Đặt chỗ`, and `Báo cáo`, and `admin` sees the 9 configuration/operational entries with no check-in navigation item

#### Scenario: Route guards and SCR-SYS-01 recover safely without redirect loops
- **WHEN** an unauthenticated caller visits a protected route, an authenticated caller hits an unauthorized role route, or a user visits an unknown route
- **THEN** unauthenticated callers resolve `AUTH-07` before redirecting to `/sign-in` with a safe internal return path, unauthorized roles render `SCR-SYS-01` (`/forbidden`) without infinite refresh loops, and unknown paths render safe `404` recovery navigation
