# session-authentication Specification

## Purpose

Manages credential sign-in, short-lived memory-only bearer access tokens, single-use refresh cookie rotation with reuse family revocation, Origin validation, live session version enforcement, and logout.

## Requirements

### Requirement: Credential sign-in authenticates verified users without leaking account status
Per `FR-10`, `UC-08`, `UF-02`, `SCR-AUTH-01`, `AUTH-06`, `BR-104/109`, and `SEC-01/02/06/08`, `POST /api/v1/auth/login` and `/sign-in` SHALL authenticate verified local users via email and password without role selection. Core SHALL enforce IP and `(IP, email)` rate limits, timing-consistent checks, `403 AUTH_ACCOUNT_LOCKED` only after password match, and issue a 15-minute access token, allowlisted user DTO (with `hasLocalPassword`), and `HttpOnly` `SameSite=Strict` refresh cookie.

#### Scenario: Verified unlocked user signs in and redirects by role
- **WHEN** a verified, unlocked user submits valid credentials to `POST /api/v1/auth/login`
- **THEN** Core creates a refresh token family hash, sets the `refresh_token` cookie (`HttpOnly`, `SameSite=Strict`, `Path=/api/v1/auth`, `Secure` when enabled), returns `200 OK` with `Cache-Control: no-store`, `accessToken`, `expiresInSeconds: 900`, and allowlisted `user` (`id`, `email`, `fullName`, `role`, `cinemaClusterId`, `hasLocalPassword: true`, omitting `password_hash`, `token_hash`, `session_version`), and the SPA redirects to a role-permitted destination

#### Scenario: Login input bounds reject empty or over-72-byte passwords without enforcing registration rules
- **WHEN** a caller submits a valid non-empty password within `1–72` UTF-8 bytes that predates length rules versus an empty or `> 72` UTF-8 byte password
- **THEN** Core authenticates the `1–72` byte password normally and returns `422 VALIDATION_ERROR` for empty or `> 72` UTF-8 byte payloads

#### Scenario: Unknown, unverified, or invalid-password login fails uniformly
- **WHEN** a caller submits an unknown email, an unverified Customer email, or a wrong password to `POST /api/v1/auth/login`
- **THEN** Core runs consistent password verification timing and returns `401 AUTH_INVALID_CREDENTIALS` with generic error and verification guidance (`AUTH-06`)

#### Scenario: Locked account is disclosed only after correct password
- **WHEN** a locked user (`is_locked = true`) submits the correct password versus an incorrect password
- **THEN** Core returns `403 AUTH_ACCOUNT_LOCKED` only when the password matches, and returns `401 AUTH_INVALID_CREDENTIALS` when the password does not match

#### Scenario: Sign-in form enforces open-redirect safety and authenticated redirect
- **WHEN** an already authenticated user opens `/sign-in` or submits login with an external return URL
- **THEN** the SPA redirects authenticated callers to their authorized home and ignores untrusted external return targets

#### Scenario: Excessive login attempts trigger 429 rate limit
- **WHEN** requests to `POST /api/v1/auth/login` exceed IP or `(IP, email)` rate thresholds
- **THEN** Core returns `429 RATE_LIMIT_EXCEEDED` with `Retry-After` and `/sign-in` displays `COMMON-11`

### Requirement: Protected requests validate access token claims and live account state
Per `SEC-01`, `SEC-08`, and `BR-101`, protected Core routes SHALL validate the `Authorization: Bearer` token signature, `iss`, `aud`, `exp`, and symmetric algorithm allowlist. Missing, tampered, or `alg: none` tokens MUST fail with `401 AUTH_UNAUTHORIZED` (`WWW-Authenticate: Bearer`), expired tokens with `401 AUTH_TOKEN_EXPIRED`, and mismatched `session_version` or `is_locked` DB states with `401 AUTH_SESSION_REVOKED`.

#### Scenario: Tampered, missing, or alg-none bearer token fails with 401
- **WHEN** a protected endpoint receives no token, a malformed signature, wrong `iss`/`aud`, or an `alg: none` token
- **THEN** Core rejects the request with `401 AUTH_UNAUTHORIZED` and `WWW-Authenticate: Bearer`

#### Scenario: Expired access token signals refresh eligibility
- **WHEN** a protected endpoint receives a validly signed access token whose `exp` has passed
- **THEN** Core returns `401 AUTH_TOKEN_EXPIRED` so the SPA triggers refresh without discarding a valid session prematurely

#### Scenario: Stale session version or locked user fails immediately
- **WHEN** a caller presents an unexpired access token whose `sessionVersion` no longer matches `users.session_version` or whose account has `is_locked = true`
- **THEN** Core rejects the request with `401 AUTH_SESSION_REVOKED` and zero mutation side effects

### Requirement: Single-use refresh rotation revokes reused families and untrusted origins
Per `SEC-02`, `SEC-05`, `QAS-07`, `QAS-08`, `BR-101`, `BR-104`, `BR-109`, `BR-110`, and `AUTH-07`–`AUTH-10`, `POST /api/v1/auth/refresh` SHALL validate `Origin` (or `Referer` if absent), check live user status, and atomically rotate the single-use `refresh_token`. Replaying a rotated or revoked token (including tokens revoked due to `password_change`) MUST revoke the entire `family_id` (`401 AUTH_TOKEN_REUSED`). The SPA MUST keep tokens solely in memory and serialize concurrent refreshes.

#### Scenario: Valid refresh rotates cookie and renews memory access token
- **WHEN** a caller with a trusted `Origin` and an unused, unrevoked, non-expired `refresh_token` cookie calls `POST /api/v1/auth/refresh`
- **THEN** Core atomically marks the old token `used_at`, inserts a new `refresh_token` in the same `family_id`, sets the new cookie, and returns `200 OK` with a new 15-minute `accessToken` and allowlisted `user` including `hasLocalPassword` (`true` when a local password hash exists, `false` for Google-only accounts)

#### Scenario: Reusing a rotated or revoked refresh token revokes the entire family
- **WHEN** a caller replays a previously rotated or revoked `refresh_token` cookie on `POST /api/v1/auth/refresh` (including after a password change or password reset set `revoked_reason = 'password_change'`)
- **THEN** Core revokes every unrevoked row in that `family_id` with `revoked_reason = 'reuse_detected'` while preserving existing revocation reasons, clears the cookie, returns `401 AUTH_TOKEN_REUSED`, and subsequent refresh attempts using the newer token in that family also fail with `401 AUTH_TOKEN_REUSED`

#### Scenario: Untrusted or missing Origin/Referer is rejected with 403
- **WHEN** `POST /api/v1/auth/refresh` is called with an untrusted `Origin` or with both `Origin` and `Referer` missing/untrusted
- **THEN** Core returns `403 AUTH_ORIGIN_FORBIDDEN` without modifying token state, and the SPA stops automatic refresh loops (`AUTH-10`)

#### Scenario: Concurrent SPA API calls serialize token refresh
- **WHEN** multiple browser requests or open tabs encounter `AUTH_TOKEN_EXPIRED` simultaneously
- **THEN** the SPA coordinates refresh via a single shared request/cross-tab lock so only one `/api/v1/auth/refresh` call executes and queued callers retry with the renewed token without triggering reuse detection

#### Scenario: Explicit cross-tab login supersedes older in-flight refreshes
- **WHEN** one browser tab has an in-flight `/api/v1/auth/refresh` for Account A while a sibling tab completes an explicit `POST /api/v1/auth/login` for Account B
- **THEN** the SPA coordinates login and refresh across tabs so the older in-flight refresh is aborted and any delayed refresh response, error, or broadcast cannot overwrite Account B's authenticated identity or shared refresh cookie, and private cached data is cleared whenever user, role, or cinema cluster changes

#### Scenario: Serialized concurrent cross-tab logins converge on the last lock-holding login under asynchronous broadcasts
- **WHEN** Tab A completes `POST /api/v1/auth/login` for Account A, queues `SESSION_AUTHENTICATED`, and releases the shared Web Lock, Tab B acquires the lock and starts `POST /api/v1/auth/login` for Account B, and Tab A's queued authentication broadcast arrives in Tab B while Tab B's login request is still pending
- **THEN** Tab B's executing login is not invalidated by Account A's earlier completion broadcast, both tabs converge on Account B consistent with the browser's shared refresh cookie while clearing private cached data on identity or scope changes, logout still invalidates any in-flight login, and if Tab B's login fails Tab B synchronizes to Account A without using Web Storage

### Requirement: Logout revokes active session family and clears client private cache
Per `UC-08`, `SEC-02`, `SEC-05`, and `AUTH-08`, `POST /api/v1/auth/logout` SHALL enforce the `Origin`/`Referer` allowlist (`403 AUTH_ORIGIN_FORBIDDEN`), revoke all active tokens in the cookie's `family_id` with `revoked_reason = 'logout'` when present, clear the `refresh_token` cookie (`Max-Age=0`), and return `204 No Content`. On logout or terminal revocation, the SPA SHALL wipe its in-memory access token and clear private cached data.

#### Scenario: Trusted logout revokes session family and clears private cache
- **WHEN** an authenticated caller triggers sign-out from the SPA shell or calls `POST /api/v1/auth/logout` with a trusted `Origin` and valid cookie
- **THEN** Core revokes the `family_id`, clears `refresh_token`, returns `204 No Content`, the SPA clears RAM tokens and private query cache (`AUTH-08`), and reusing the old refresh cookie returns `401 AUTH_TOKEN_REUSED`

#### Scenario: Explicit re-login after logout synchronizes across sibling tabs while rejecting delayed events
- **WHEN** a tab logs out and broadcasts session termination to sibling tabs, and a subsequent explicit `POST /api/v1/auth/login` succeeds in that tab or another sibling tab
- **THEN** sibling tabs remain protected against delayed events belonging to the terminated session while synchronizing cleanly to the newer explicit login session without using Web Storage

### Requirement: Credential changes broadcast explicit session termination across browser tabs
Per `BR-109`, `BR-110`, `SEC-02`, `AUTH-08`, and `AUTH-12`, when a tab completes an authenticated password change or password reset, the SPA SHALL clear its in-memory access token and private query cache and broadcast an explicit session termination (`password_changed` or `password_reset`) so sibling tabs immediately drop stale sessions without using Web Storage.

#### Scenario: Sibling tab clears private state after password change or reset
- **WHEN** Tab A completes `CRD-01` (`POST /api/v1/auth/change-password`) or `CRD-03` (`POST /api/v1/auth/reset-password`) while Tab B holds an active session for the browser
- **THEN** Tab A clears its in-memory token and private query cache, broadcasts `SESSION_CLEARED` with reason `password_changed` or `password_reset`, Tab B invalidates any in-flight refresh and clears its private state without touching Web Storage, and subsequent explicit login re-synchronizes both tabs cleanly

### Requirement: Google OAuth sign-in synchronizes sessions across browser tabs without Web Storage
Per `EXT-04`, `BR-104`, `SEC-01`, `SEC-02`, and `AVS-04`, when a browser tab establishes a Customer session via `OAU-03` (`POST /api/v1/auth/google/callback`, `purpose = 'sign_in'`), Core SHALL issue a standard refresh token family and 15-minute access JWT, and the SPA SHALL apply and broadcast the session across sibling tabs using the same Web Lock and generation coordination as `POST /api/v1/auth/login` with zero Web Storage usage.

#### Scenario: Google sign-in in one tab updates sibling tabs and clears prior identity cache
- **WHEN** Tab A completes `OAU-03` (`purpose = 'sign_in'`) for Customer B while Tab B holds an unauthenticated state or a different account's cached views
- **THEN** Core issues a new refresh family cookie and 15-minute access JWT without revoking unrelated existing families, Tab A applies the session via coordinated login and broadcasts `SESSION_AUTHENTICATED`, Tab B clears private cached data if identity changed and synchronizes to Customer B, and both `localStorage` and `sessionStorage` remain empty
