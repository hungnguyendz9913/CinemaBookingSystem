# password-management Specification

## Purpose

Manages authenticated local password changes, enumeration-resistant public password recovery requests, operator-initiated Admin password recovery, one-time reset proof redemption, rolling recovery rate limits, bounded proof cleanup, and corresponding SPA recovery and signed-in security flows under `FR-10`, `UC-08`, `BR-109`, `BR-110`, `SEC-02`, `SEC-06`, `SEC-08`, and `DEC-09`.

## Requirements

### Requirement: Authenticated local holders can change their password via CRD-01
Per `FR-10`, `UC-08`, `BR-109`, `SEC-02`, `SEC-06`, `SEC-08`, and `doc/api-design.md` (`CRD-01` `POST /api/v1/auth/change-password`), Core SHALL allow signed-in `customer`, `staff`, `manager`, and `admin` holders with a local password to set a new password after verifying their current password and live account state. On commit, Core MUST atomically invalidate all sessions and outstanding reset proofs, clear the refresh cookie, and enqueue `credential_change_notice` (`password_changed`).

#### Scenario: Eligible signed-in holder changes password and revokes all active sessions
- **WHEN** an authenticated, verified, unlocked `customer`, `staff`, `manager`, or `admin` user with a local password submits a valid `currentPassword` and compliant `newPassword` (`8–72` UTF-8 bytes, distinct from email, full name, and `currentPassword`) to `CRD-01`
- **THEN** Core verifies the current password, rechecks live `session_version` and lock state under row lock, stores the new password hash, increments `session_version`, revokes all active refresh token families (`password_change`), revokes outstanding `password_reset` proofs and pending reset outbox jobs, enqueues an encrypted `credential_change_notice` (`change: "password_changed"`, `sendBefore: +24h`), clears `refresh_token`, and returns `200 OK` with `Cache-Control: no-store`

#### Scenario: Wrong current password or unauthenticated caller is rejected without mutation
- **WHEN** a caller submits an incorrect `currentPassword`, a missing/invalid/expired bearer token, or a token with a stale `session_version` to `CRD-01`
- **THEN** Core leaves the stored password, `session_version`, and sessions unchanged and returns `401 AUTH_INVALID_CREDENTIALS`, `401 AUTH_UNAUTHORIZED`, `401 AUTH_TOKEN_EXPIRED`, or `401 AUTH_SESSION_REVOKED` respectively

#### Scenario: Google-only account without a local password is rejected with 403
- **WHEN** an authenticated Customer whose account has no local password submits a request to `CRD-01`
- **THEN** Core rejects the request with `403 AUTH_FORBIDDEN` without modifying account or session state

#### Scenario: Policy violation, unchanged password, or unknown fields return 422
- **WHEN** an authenticated holder submits a `newPassword` outside `8–72` UTF-8 bytes, matching their email or full name, equal to `currentPassword`, or a payload containing unknown fields to `CRD-01`
- **THEN** Core rejects the request with `422 VALIDATION_ERROR` and leaves account state and active sessions unchanged

#### Scenario: Excessive password-change attempts are rate-limited
- **WHEN** requests to `CRD-01` exceed the per-IP or per-user credential rate limits
- **THEN** Core returns `429 RATE_LIMIT_EXCEEDED` with `Retry-After` without verifying or mutating credentials

### Requirement: Public password recovery requests resist account enumeration via CRD-02
Per `FR-10`, `UC-08`, `BR-71`, `BR-110`, `SEC-06`, `SEC-08`, and `doc/api-design.md` (`CRD-02` `POST /api/v1/auth/forgot-password`), Core SHALL accept syntactically valid emails with a uniform `202 Accepted` response and generic check-email guidance, issuing a single-use 30-minute `password_reset` proof only for verified, unlocked `customer`, `staff`, and `manager` accounts with a local password.

#### Scenario: Eligible active non-Admin local account receives a single-use 30-minute reset proof
- **WHEN** a caller submits the email of a verified, unlocked `customer`, `staff`, or `manager` account with a local password to `CRD-02` within rate limits
- **THEN** Core atomically revokes any prior unused `password_reset` proof and supersedes pending reset outbox jobs for that user, stores only the SHA-256 hash of a 32-byte random token bound to current `session_version` and normalized verified email digest (`expires_at = +30m`), enqueues an encrypted `password_reset.requested` outbox job (`sendBefore = expires_at`), and returns `202 Accepted` with `Cache-Control: no-store` and generic guidance

#### Scenario: Unknown, unverified, locked, Google-only, and Admin emails return identical 202 without issuing proofs
- **WHEN** a caller submits an unknown email, an unverified Customer email, a locked account email, a Google-only Customer email, or an `admin` email to `CRD-02` within rate limits
- **THEN** Core creates zero `account_tokens` and zero outbox events and returns the exact same `202 Accepted` status and generic message as an eligible email

#### Scenario: Rolling rate limits apply identically to known and unknown addresses
- **WHEN** requests to `CRD-02` exceed the 60-second per-address cooldown, 5 requests per rolling hour per normalized email digest, or 20 requests per rolling hour per IP digest—regardless of whether an account exists
- **THEN** Core persists and evaluates rolling-window usage durably in PostgreSQL, returns `429 RATE_LIMIT_EXCEEDED` with `Retry-After`, and issues no new proof

#### Scenario: Malformed email or unknown fields return 422
- **WHEN** a caller submits a syntactically invalid email or unknown JSON field to `CRD-02`
- **THEN** Core returns `422 VALIDATION_ERROR` without recording a valid issuance

### Requirement: Authorized deployment operator initiates audited Admin password recovery
Per `BR-110` and `doc/system-architecture.md` (`§§5.4, 6.1, 9.2`), Core SHALL provide an operator command to initiate password recovery for a verified, unlocked `admin` account with a local password, enforcing durable `command_id` idempotency, operator identity/reason audit recording, and the shared per-address rolling rate limits without exposing raw proofs in logs or command output.

#### Scenario: Operator issues one-time reset proof for eligible Admin with audit record
- **WHEN** the deployment operator executes the Admin recovery command with a fresh `commandId`, valid `operatorId`, non-empty `reason`, and the verified email of an active, unlocked `admin` account with a local password within per-address limits
- **THEN** Core records `(command_id, user_id, operator_id, reason, request_id, executed_at)`, revokes prior unused Admin reset proofs, issues a 30-minute `password_reset` proof bound to live `session_version` and verified email digest, enqueues `password_reset.requested` to the Admin's current verified address, logs sanitized audit metadata, and omits the raw token and reset URL from stdout and logs

#### Scenario: Replayed commandId, non-Admin target, or exceeded address budget is blocked safely
- **WHEN** the operator replays an already-recorded `commandId` with identical parameters, reuses a `commandId` with a different email, `operatorId`, or `reason`, targets a non-Admin, locked, or unverified account, or exceeds the 60-second / 5-per-rolling-hour per-address limit
- **THEN** Core returns `already_executed` without issuing a duplicate proof on an exact `commandId` replay, rejects changed-parameter `commandId` reuse with `409 IDEMPOTENCY_CONFLICT`, rejects ineligible targets and rate-limited requests safely, and never emits a raw reset token

### Requirement: One-time reset proofs redeem atomically and revoke all sessions via CRD-03
Per `FR-10`, `UC-08`, `BR-110`, `SEC-02`, `SEC-06`, `SEC-08`, and `doc/api-design.md` (`CRD-03` `POST /api/v1/auth/reset-password`), Core SHALL redeem a valid `password_reset` proof submitted in a POST JSON body (never via `GET` or query string), validate password policy without consuming the proof on `422`, and atomically update the password, revoke sessions and proofs, clear refresh cookies, and enqueue `credential_change_notice` (`password_reset`) without signing the user in.

#### Scenario: Valid proof resets password for eligible Customer, Staff, Manager, or operator-issued Admin
- **WHEN** a caller submits an unused, unrevoked, unexpired (`clock_timestamp() < expires_at`) `password_reset` token matching the user's current `session_version`, verified email digest, unlocked status, and non-null local password along with a compliant `newPassword` to `CRD-03`
- **THEN** Core locks the user row, rechecks all validity bindings post-lock using `clock_timestamp()`, marks the proof consumed, stores the new password hash, increments `session_version`, revokes all active refresh token families (`password_change`), revokes any other open `password_reset` proofs, enqueues `credential_change_notice` (`change: "password_reset"`, `sendBefore: +24h`), clears `refresh_token`, and returns `200 OK` without issuing an access token or session cookie

#### Scenario: Invalid, expired, used, replaced, or stale-binding proof fails with 400
- **WHEN** a caller submits a nonexistent, expired (`clock_timestamp() >= expires_at`), already-consumed, revoked/replaced, stale-`session_version`, stale-email-digest, locked-account, or non-local-password (`password_hash: null`) proof to `CRD-03`
- **THEN** Core leaves the account and sessions unchanged and returns `400 AUTH_VERIFICATION_INVALID`

#### Scenario: Policy error returns 422 without consuming a valid proof
- **WHEN** a caller submits a `newPassword` outside `8–72` UTF-8 bytes (rejected at schema validation before DB lookup) or matching the valid token holder's email or full name (checked only after validating the token) to `CRD-03`
- **THEN** Core returns `422 VALIDATION_ERROR` and leaves a valid proof unconsumed so the holder can retry with a compliant password

#### Scenario: Concurrent redemption attempts allow exactly one success
- **WHEN** two concurrent `CRD-03` requests submit the same valid `password_reset` proof simultaneously
- **THEN** row locking serializes redemption so exactly one request commits and returns `200 OK`, and the second request fails with `400 AUTH_VERIFICATION_INVALID`

### Requirement: Terminated password-reset proofs and expired rate events are cleaned up after 24 hours
Per `doc/system-architecture.md` (`§5.4`) and `doc/database-design.md` (`§2.2`), Core SHALL periodically remove `password_reset` `account_tokens` rows whose expiration, consumption, or revocation timestamp is older than 24 hours alongside `password_reset_rate_events` older than 24 hours, without altering non-`password_reset` tokens, and SHALL stop cleanly during server shutdown.

#### Scenario: Cleanup sweep removes only aged password-reset records and stops gracefully
- **WHEN** the cleanup sweep runs after 24 hours have elapsed since a `password_reset` proof terminated or a rate event was recorded
- **THEN** Core deletes only terminated `password_reset` rows and aged `password_reset_rate_events` rows while preserving active/recent records and all `email_verification` and `operational_invitation` tokens, and server shutdown stops the worker cleanly before closing the database pool

### Requirement: SPA provides secure recovery and signed-in password change flows
Per `FR-10`, `UC-08`, `BR-109`, `BR-110`, `SCR-AUTH-01`, `SCR-ACC-01`, `AUTH-08`, `AUTH-11`, `AUTH-12`, `COMMON-06/07/08/11`, and `doc/system-architecture.md` (`§6.1`), the SPA and web proxy SHALL provide Vietnamese, responsive password recovery (`/sign-in` → `/forgot-password`, `/reset-password`) and signed-in password change (`SCR-ACC-01` and shared signed-in shells for all four roles) while protecting URL proofs and clearing client state on credential change.

#### Scenario: Signed-in local holder changes password from SCR-ACC-01 or shell dialog and must sign in again
- **WHEN** a signed-in Customer uses the password-change form on `/account/profile` (`SCR-ACC-01`) or a signed-in Customer, Staff, Manager, or Admin opens the `Đổi mật khẩu` dialog from the signed-in shell (hidden when `hasLocalPassword === false`) and submits valid current and new passwords
- **THEN** the SPA clears its in-memory access token and private query cache, broadcasts `SESSION_CLEARED` (`password_changed`) to sibling tabs without Web Storage, redirects to `/sign-in` with `AUTH-12` feedback, and preserves `OpsAdminShell` `<nav>` entries and the `Hồ sơ cá nhân` heading

#### Scenario: Recovery request page shows generic guidance and rate-limit feedback
- **WHEN** a guest follows `Quên mật khẩu?` from `/sign-in` to `/forgot-password` and submits an email
- **THEN** the SPA displays `AUTH-11` generic check-email guidance with a 60-second resend countdown on `202 Accepted` without disclosing account existence, or `COMMON-06`/`COMMON-11` validation and retry feedback on `422`/`429`

#### Scenario: Reset route strips fragment proof into memory, enforces proxy headers, and never mutates on GET
- **WHEN** a user opens `/reset-password#token=<raw>` in the browser
- **THEN** the web proxy serves `/reset-password` with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`, the SPA extracts the token into memory and immediately strips the fragment via `history.replaceState` without sending any mutation request on load, retains the token on `422` for retry, wipes the token and links to `/forgot-password` on `400`, and wipes any local session and directs the user to `/sign-in` without auto-login on `200`
