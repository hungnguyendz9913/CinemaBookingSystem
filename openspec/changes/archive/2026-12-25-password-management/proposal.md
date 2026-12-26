# Proposal

## Why

Issue #20 delivered local Customer registration, email verification, credential sign-in, single-use refresh rotation, and logout, while Issue #22 deliberately separated password change and password recovery into a follow-up contract (`doc/api-design.md §1`). Under `FR-10`, `UC-08`, `BR-109`, `BR-110`, `SEC-02`, `SEC-06`, `SEC-08`, and `DEC-09`, local account holders across all four roles need authenticated password changes and secure one-time password recovery with session revocation and Notification Service email delivery.

## What Changes

- Define and approve the missing password-management HTTP and Notification contracts in `doc/api-design.md` and supporting durable control tables in `doc/database-design.md` before implementation (`T-038-01`):
  - `CRD-01` `POST /api/v1/auth/change-password` (`changePassword`): authenticated local password change for `customer`, `staff`, `manager`, and `admin` with current-password verification, password policy validation, atomic session/proof revocation, cookie clearing, and `credential_change_notice` (`password_changed`).
  - `CRD-02` `POST /api/v1/auth/forgot-password` (`requestPasswordReset`): enumeration-resistant public password recovery request (`202 Accepted`) with rolling-window PostgreSQL rate limits (`60s` cooldown, `5/rolling hour` per normalized email, `20/rolling hour` per IP), single-use 30-minute `password_reset` proofs for eligible active non-Admin local accounts, prior proof/outbox superseding, and Notification `S2S-06` delivery.
  - `CRD-03` `POST /api/v1/auth/reset-password` (`resetPasswordWithProof`): one-time proof redemption via POST body (never `GET`/query), preserving proof on `422` password validation errors, enforcing `session_version` / `issued_email_digest` / lock / verification checks atomically under `FOR UPDATE` + `clock_timestamp()`, revoking all sessions and outstanding proofs, clearing refresh cookies, and queuing `credential_change_notice` (`password_reset`) without auto-login.
  - Operator-initiated Admin password reset command with durable `command_id` idempotency, operator identity/reason audit trail, and shared per-address rolling rate limits (`BR-110`, `system-architecture.md §§5.4, 6.1, 9.2`).
  - Bounded 24-hour cleanup worker scoped strictly to terminated `password_reset` `account_tokens` rows and expired `password_reset_rate_events` rows (`system-architecture.md §5.4`, `database-design.md §2.2`).
- Extend `AuthSessionResponse.user` with an additive `hasLocalPassword: boolean` field so signed-in shells hide password change for Google-only Customers (`BR-104`, `BR-109`, `EXT-04`).
- Extend shared Notification Service (`S2S-06`) contracts and templates with `password_reset` (`password_reset.requested`, origin + `/reset-password` fragment validation, 30-minute `sendBefore`, immediate ciphertext scrubbing) and expand `credential_change_notice` (`data.change` enum adding `password_changed` and `password_reset`, 24-hour `sendBefore`).
- Extend the Web SPA and Nginx delivery layer (`SCR-AUTH-01`, `SCR-ACC-01`, `PublicShell`, `OpsAdminShell`):
  - Add `Quên mật khẩu?` entry link on `/sign-in`, lazy `/forgot-password` (`GuestOnlyRoute`) and `/reset-password` (fragment stripped into RAM via `history.replaceState`, zero mutation on `GET`, Nginx `Cache-Control: no-store` and `Referrer-Policy: no-referrer`).
  - Replace the `SCR-ACC-01` (`/account/profile`) placeholder with account summary and password-change security controls for Customers (preserving the `Hồ sơ cá nhân` heading) and add a lazy `ChangePasswordDialog` entry in `OpsAdminShell`'s `SidebarAccountFooter` (outside `<nav>`) and `PublicShell` for all eligible signed-in roles.
  - Clear in-memory access tokens, TanStack Query cache, and sibling tabs via `BroadcastChannel` (`SESSION_CLEARED`) upon password change or reset and require fresh sign-in (`AUTH-11`, `AUTH-12`).
- **Out of Scope:** Google Sign-In/linking (`EXT-04`), Customer profile/email change (`DEV-03-01` / `BR-111` `email_change_requests`), and operational Admin invitations (`BR-100`).

## Capabilities

### New Capabilities
- `password-management`: Authenticated password changes (`BR-109`), enumeration-resistant public password recovery, operator-initiated Admin password recovery, one-time proof redemption (`BR-110`), durable rolling rate limits and 24-hour proof cleanup, and corresponding SPA recovery and account-security UI journeys (`SCR-AUTH-01`, `SCR-ACC-01`, signed-in shells).

### Modified Capabilities
- `session-authentication`: Add `hasLocalPassword: boolean` to the allowlisted `AuthSessionResponse.user` DTO on `login` and `refresh`, and align cross-tab session termination (`SESSION_CLEARED`) with password-change/reset revocation while preserving `401 AUTH_SESSION_REVOKED` (stale access JWT) and `401 AUTH_TOKEN_REUSED` (revoked refresh cookie).
- `shared-notification-service`: Extend `S2S-06` intake, Core outbox relay, and Vietnamese HTML/text rendering to support the `password_reset` template and expand `credential_change_notice` (`data.change` accepting `email_changed`, `password_changed`, and `password_reset`).

## Impact

- **Upstream docs (updated together with OpenSpec in `T-038-01`):** `doc/api-design.md`, `doc/database-design.md`.
- **Shared contracts & schemas:** `packages/shared/src/contracts/index.js`, `packages/shared/src/schemas/index.js`, `packages/shared/src/schemas/notification.js`, and schema/contract unit tests.
- **Core Service (`services/core`):** New migration `202612240002_password_reset_controls.js`, password-management repository/service/routes/controller/rate-limiters, operator Admin reset script, `proof-cleanup-worker.js` wired into `server.js` graceful shutdown, logger redaction (`currentPassword`, `newPassword`), `session-service.js` DTO update, OpenAPI regeneration (`services/core/openapi.yaml`), and unit + isolated-DB integration tests.
- **Notification Service (`services/notification`):** `password_reset` URL validator and Vietnamese HTML/text renderer, expanded `credential_change_notice` template variants, OpenAPI regeneration (`services/notification/openapi.yaml`), and unit + integration tests.
- **Web SPA & Delivery (`apps/web`):** `apps/web/nginx.conf` proof-route headers, `apps/web/src/routes/router.jsx`, `account-routes.jsx`, `sign-in-page.jsx`, new lazy pages (`forgot-password-page.jsx`, `reset-password-page.jsx`, `account-profile-page.jsx`), reusable `change-password-form.jsx` / lazy `change-password-dialog.jsx`, `public-shell.jsx`, `ops-admin-shell.jsx`, `auth-context.jsx`, `refresh-coordinator.js`, `redirect.js`, `validation-messages.js`, `api.js`, and unit + RTL component tests.
- **End-to-End Verification (`e2e`, `scripts/isolated.js`):** Mailpit helpers (`waitForPasswordResetEmail`, `waitForCredentialChangeNoticeEmail`), E2E rate-limit config, and isolated-account Playwright spec `e2e/tests/password-management.spec.js`.
- **Service boundaries & deployment order:** Strictly respects `AD-01`, `AD-03`, `AD-04`, and `doc/api-design.md §2.2` — Notification template support deploys before Core emits `password_reset` or expanded `credential_change_notice` payloads, and `T-038-03` bundles Notification `password_reset` support with Core issuance so `outbox-worker` never marks valid jobs `failed_terminal`.
