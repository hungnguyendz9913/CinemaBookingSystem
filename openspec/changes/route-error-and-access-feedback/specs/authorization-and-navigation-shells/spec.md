## MODIFIED Requirements

### Requirement: Responsive shells, route guards, and SCR-SYS-01 enforce Vietnamese UI navigation
Per `FR-10`, `ARC-06`, `ARC-07`, `QAS-04`, `UI-01`–`UI-06`, `sitemap.md §§2, 4`, `ui-prototype.md §§3.2, 5.2`, `SCR-SYS-01`, and `UF-11`, the SPA SHALL render Vietnamese `PublicShell` (`360`/`768`/`1280 px`) and `OpsAdminShell` (`768`/`1280 px`), guard protected routes without auto-refresh loops, render `SCR-SYS-01` for `/forbidden`, unmatched `*`, and route errors, and keep initial client JS `<= 250 KB` gzip with zero server secrets.

#### Scenario: PublicShell adapts navigation for Guest versus Customer across viewports
- **WHEN** a Guest versus an authenticated Customer views the application at `1280 px`, `768 px`, or `360 px`
- **THEN** Guest sees `Phim`, `Tra cứu vé`, and `Đăng nhập`, Customer sees `Phim`, `Hồ sơ`, `Lịch sử vé`, and `Đăng xuất`, and mobile `360 px` renders a drawer navigation with `>= 44 px` touch targets

#### Scenario: OpsAdminShell exposes strictly role-permitted sidebar items
- **WHEN** an authenticated `staff`, `manager`, or `admin` views `OpsAdminShell` at `1280 px` or `768 px` (collapsible drawer)
- **THEN** `staff` sees only `Suất chiếu`, `manager` sees `Suất chiếu`, `Đặt chỗ`, and `Báo cáo`, and `admin` sees the 9 configuration/operational entries with no check-in navigation item

#### Scenario: Route guards and SCR-SYS-01 recover safely without redirect loops
- **WHEN** an unauthenticated caller visits a protected route, an authenticated caller hits an unauthorized role route, or a user visits an unknown route under public, operational, or admin trees
- **THEN** unauthenticated callers resolve `AUTH-07` before redirecting to `/sign-in` with a safe internal return path, unauthorized operational/admin callers or unmatched operational/admin paths render `SCR-SYS-01` within `OpsAdminShell` without infinite refresh loops, unauthorized public/customer callers render `SCR-SYS-01` within `PublicShell`, and `AUTH-10` session rejections render within a valid shell landmark

## ADDED Requirements

### Requirement: Shared API error mapping sanitizes responses and preserves privacy
Per `SEC-03`, `SEC-05`, `SEC-08`, `BR-70`, `BR-92`, `doc/api-design.md §2`, `COMMON-05`, `COMMON-11`, `COMMON-12`, and `AUTH-08`–`AUTH-10`, the SPA SHALL normalize Core `ErrorEnvelope`, HTTP, router, and network errors into safe Vietnamese descriptors without exposing stack traces, SQL errors, credentials, or private resource existence.

#### Scenario: Cross-cluster and private resource 404 matches nonexistent resource feedback
- **WHEN** an authorized caller requests a nonexistent record, another user's private record (`BR-70`), or an out-of-cluster operational resource (`BR-92`) and Core returns `404 RESOURCE_NOT_FOUND`
- **THEN** the shared mapper produces the same neutral `404` (`COMMON-12`) descriptor as a missing path without disclosing record ownership or cinema cluster existence

#### Scenario: Unexpected, network, and rate-limited failures strip internal details
- **WHEN** an API call or route throws an unhandled `500`/`502`/`504` error, network failure, raw `Error` containing SQL/stack details, or `429 RATE_LIMIT_EXCEEDED` with `Retry-After`
- **THEN** the shared mapper omits stack traces and internal messages, preserves only a sanitized `requestId` when valid, and formats `429` wait guidance (`COMMON-11`) or safe `500` retry feedback (`COMMON-05`)

#### Scenario: Forbidden and origin-rejected responses prevent refresh loops
- **WHEN** an authenticated request or session refresh fails with `403 AUTH_FORBIDDEN` or `403 AUTH_ORIGIN_FORBIDDEN`
- **THEN** the client classifies `AUTH-09` or `AUTH-10` respectively and MUST NOT trigger automatic token-refresh retry loops

### Requirement: SCR-SYS-01 presents distinct accessible recovery for 401, 403, 404, 429, and 500 failures
Per `SCR-SYS-01`, `UF-11`, `UI-02`, `UI-04`, and `doc/design-system.md §§7, 9`, `SCR-SYS-01` and shared contextual error views SHALL present distinct Vietnamese recovery for `401`, `403`, `404`, `429`, and `500` failures across `360`/`768`/`1280 px` with accessible announcements, focus management, and safe navigation.

#### Scenario: Unauthenticated and session-rejected views offer safe sign-in recovery
- **WHEN** `SCR-SYS-01` renders in `401` (`unauthenticated`) or `403 AUTH_ORIGIN_FORBIDDEN` (`session_rejected`) mode
- **THEN** it displays a clear Vietnamese prompt, offers a `Đăng nhập` link targeting `/sign-in` with a sanitized internal `returnTo` (excluding auth-loop and external URLs), and renders a `>= 44 px` touch target

#### Scenario: Safe Back and contextual Retry handle missing history and read errors
- **WHEN** a user activates `Quay lại` with no prior in-app history entry or activates `Thử lại` on a contextual API read failure
- **THEN** `Quay lại` falls back safely to the user's permitted role home instead of failing silently, and `Thử lại` invokes the contextual retry handler when provided rather than forcing a full page reload

#### Scenario: Error views meet accessibility announcement, focus, and responsive rules
- **WHEN** `SCR-SYS-01` or shared API error feedback mounts on `360 px`, `768 px`, or `1280 px` viewports
- **THEN** the primary heading receives focus when mounted as a route error view, critical errors announce via `role="alert"` and non-color icons/badges, and layouts render with zero horizontal overflow
