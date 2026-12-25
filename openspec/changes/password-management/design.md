# Design

## Context

See [proposal.md](proposal.md) for motivation and scope (`FR-10`, `UC-08`, `BR-109`, `BR-110`, `SEC-02`, `SEC-06`, `SEC-08`, `SEC-09`, `DEC-09`, `DEC-10`).

The system uses a three-service backend (`services/core`, `services/payment`, `services/notification`) with isolated PostgreSQL 17 databases (`AD-01`, `AD-03`, `AD-07`, `AD-10`), a React 19 CSR SPA served behind Nginx (`apps/web`, `ARC-01`, `AD-06`), and a shared browser-safe Zod 4 contract package (`packages/shared`). Core already owns user credentials, `account_tokens` (already permitting `token_type = 'password_reset'` with `chk_account_tokens_reset_binding` requiring `issued_session_version` and `issued_email_digest`), `refresh_tokens` (already permitting `revoked_reason = 'password_change'`), and a multi-template AES-256-GCM transactional outbox (`core_outbox_events` → `services/notification` `S2S-06`).

Preserved upstream architecture decisions and conventions:
- **`AD-01` / `SEC-07`:** SPA communicates exclusively with Core; Notification remains S2S-only (`X-API-Key` + Ed25519 JWT with `notification:write`).
- **`AD-02` / Database Design `§5.2`:** Single ACID transaction per mutation in Core under `READ COMMITTED`, locking contested `users` rows via `SELECT ... FOR UPDATE` and evaluating all expiry/cooldown/rolling windows against post-lock `SELECT clock_timestamp()`.
- **`AD-03`:** Core DB migrations live exclusively in `services/core/src/db/migrations/`; Notification DB requires zero schema changes (`notification_jobs` already allows `password_reset` and `credential_change_notice`).
- **`AD-04` / `DEC-10`:** Core writes encrypted outbox events inside the committing DB transaction; `outbox-worker.js` relays to `S2S-06` within `sendBefore` (`+30m` for `password_reset`, `+24h` for `credential_change_notice`) and scrubs encrypted payloads upon terminal disposition.
- **`AD-06` / `SEC-02` / `SEC-05`:** Same-origin `/api/v1/auth` routing preserves the host-only `HttpOnly`, `SameSite=Strict`, `Path=/api/v1/auth` refresh cookie and allows `CRD-01`/`CRD-03` to clear it directly.
- **`AD-07` / `AD-10` / `ARC-05`:** Layered MVC (`routes → middlewares → controllers → domain services → Knex repositories → DTOs`), pure ES2023 modules with JSDoc typechecking, shared Zod 4 schemas in `packages/shared`, and auto-generated OpenAPI 3.1 validated by Redocly.
- **`SEC-04` / `SEC-08` / `SEC-09` / `§9.4`:** Explicit DTO allowlists, `Cache-Control: no-store` on `/api/v1/auth/*` and `/reset-password`, `Referrer-Policy: no-referrer` on `/reset-password`, HTML-escaped email templates, and Pino redaction covering `currentPassword`, `newPassword`, `password`, `token`, `resetUrl`, and `email`.

## Goals / Non-Goals

**Goals:**
- Deliver `CRD-01` (`POST /api/v1/auth/change-password`), `CRD-02` (`POST /api/v1/auth/forgot-password`), `CRD-03` (`POST /api/v1/auth/reset-password`), operator-initiated Admin password recovery, and bounded 24-hour `password_reset` cleanup without breaking any `#20` auth behavior.
- Guarantee zero token/password disclosure in API responses, browser history/Referer headers, outbox payloads, SMTP logs, or error summaries.
- Enforce durable PostgreSQL rolling-window rate limits for `CRD-02` and operator Admin recovery so limits hold across restarts and treat known and unknown emails identically.
- Provide responsive Vietnamese UI entry points for all four roles (`SCR-AUTH-01`, `SCR-ACC-01`, `PublicShell`, `OpsAdminShell`) while preserving existing navigation tests and the `≤ 250 KB` gzip initial JS budget.

**Non-Goals:**
- Implementing Google OAuth sign-in or linking (`EXT-04`), Customer profile editing or verified email change (`DEV-03-01` / `BR-111` `email_change_requests`), or operational Admin invitations (`BR-100`).
- Adding `vercel.json` for cloud demo hosting (not yet present in the repo; Nginx implements the proof-route headers locally/in Compose, and cloud header parity is documented as a deployment requirement).
- Modifying `#20` `email_verification` or `operational_invitation` token retention behavior.

## Decisions

### `D-01` — Endpoint IDs `CRD-01/02/03` under `/api/v1/auth/*`
- **Choice:** Mount the three endpoints at `POST /api/v1/auth/change-password` (`CRD-01`), `POST /api/v1/auth/forgot-password` (`CRD-02`), and `POST /api/v1/auth/reset-password` (`CRD-03`).
- **Rationale:** `/api/v1/account/*` in `doc/api-design.md §4.2` is strictly Customer-scoped, whereas `BR-109`/`BR-110` cover all four roles. Mounting under `/api/v1/auth/*` inherits `Cache-Control: no-store` and aligns with the `Path=/api/v1/auth` refresh cookie clearing path. Using `CRD-01/02/03` avoids colliding with `AUTH-06…AUTH-12` UI state IDs in `doc/ui-states.md`.
- **Alternatives considered:** `AUTH-07/08/09` (collides with `ui-states.md`); `/api/v1/account/password` (misleading Customer-only prefix).

### `D-02` — Reuse Existing `ERROR_CODES`
- **Choice:** Return `400 AUTH_VERIFICATION_INVALID` for invalid/expired/used/revoked/mismatched `CRD-03` proofs, `403 AUTH_FORBIDDEN` for Google-only accounts on `CRD-01`, `401 AUTH_INVALID_CREDENTIALS` for wrong `currentPassword`, and `422 VALIDATION_ERROR` for policy/schema failures.
- **Rationale:** Matches `#20` `POST /api/v1/auth/verify-email` (`400 AUTH_VERIFICATION_INVALID`, `422` without consuming proof) and avoids expanding `ERROR_CODES` unnecessarily.
- **Alternatives considered:** Adding `AUTH_RESET_TOKEN_INVALID` and `AUTH_PASSWORD_UNAVAILABLE` (adds client/OpenAPI enum surface with no distinct recovery action).

### `D-03` — Preserve `401 AUTH_TOKEN_REUSED` on Revoked Refresh Replay
- **Choice:** Keep existing `session-service.js` behavior: replaying a refresh cookie revoked with `revoked_reason = 'password_change'` returns `401 AUTH_TOKEN_REUSED` and clears the cookie, while unexpired access JWTs with stale `session_version` fail immediately on protected endpoints with `401 AUTH_SESSION_REVOKED`.
- **Rationale:** Preserves 100% compatibility with the approved `#20` `session-authentication` specification.
- **Alternatives considered:** Special-casing `password_change` to return `AUTH_SESSION_REVOKED` on `/refresh` (would alter existing `#20` reuse contract).

### `D-04` — Additive `hasLocalPassword` Field on `AuthSessionResponse.user`
- **Choice:** Add `hasLocalPassword: Boolean(userRow.password_hash)` to `toAuthUserDto` and `authSessionResponseSchema.user`.
- **Rationale:** Signed-in shells (`PublicShell`, `OpsAdminShell`, `SCR-ACC-01`) need to know whether a signed-in user has a local password (`BR-104`, `BR-109`) without adding a separate authenticated endpoint for non-Customer roles.
- **Alternatives considered:** Fetching `ACC-01` `GET /account/profile` (Customer-only, not yet implemented in `DEV-03-01`).

### `D-05` — Reject `newPassword === currentPassword` on `CRD-01`, Not `CRD-03`
- **Choice:** Reject identical `newPassword === currentPassword` with `422 VALIDATION_ERROR` on `CRD-01`; skip old-password equality checks on `CRD-03`.
- **Rationale:** Prevents pointless session revocation on `CRD-01` while avoiding an old-password confirmation oracle on unauthenticated `CRD-03`.

### `D-06` — Strict Validation Order & Token Schema Parity on `CRD-03`
- **Choice:** Validate `CRD-03` in three steps mirroring `#20` `verifyEmail`: (1) Zod schema (`token: z.string().min(1).max(256)` matching `verifyEmailRequestSchema`, `newPassword: setupPasswordSchema` `8–72` UTF-8 bytes) → `422` before DB access; (2) lookup and validate proof state → `400 AUTH_VERIFICATION_INVALID`; (3) check `isPasswordEqualToIdentity(newPassword, { email, fullName })` → `422 VALIDATION_ERROR` without consuming the proof; (4) `bcrypt.hash` outside the DB lock; (5) lock `users` with `SELECT ... FOR UPDATE`, recheck all proof and account bindings against post-lock `clock_timestamp()`, and commit atomically.
- **Rationale:** Short/truncated proofs consistently fail with `400 AUTH_VERIFICATION_INVALID`, and identity checks only execute after proof validation so no unauthenticated identity oracle is exposed.
- **Alternatives considered:** Regex 43-character token validation (would change short/corrupted tokens from `400` to `422`, diverging from `#20`).

### `D-07` — Authoritative Rolling-Window Rate Limit Table (`password_reset_rate_events`)
- **Choice:** Use `password_reset_rate_events` (`key_type IN ('email','ip')`, `key_digest`, `created_at`) as the single authoritative source of truth for `CRD-02` and operator Admin recovery rolling limits (`60s` cooldown, `5 / rolling hour` per HMAC-SHA256 normalized email, `20 / rolling hour` per HMAC-SHA256 IP), evaluated against PostgreSQL `clock_timestamp()` and serialized per digest with `pg_advisory_xact_lock(hashtextextended(key_type || ':' || key_digest, 0))`. Keep `globalIpLimiter` as the outer DoS guard only (no competing in-memory fixed-window Express email limiter).
- **Rationale:** `BR-110` requires rolling-hour windows and `doc/database-design.md §2.2` requires counting known and unknown addresses/IPs independently of account existence. `express-rate-limit` is fixed-window in memory and loses counters when Render Free sleeps after 15 minutes (`§9.2`).
- **Alternatives considered:** Express in-memory rate limiters + `account_tokens` (cannot persist unknown-email or IP counters across restarts and drifts from rolling windows).

### `D-08` — Isolated Rate-Limit Keys Reusing Existing Credential Thresholds
- **Choice:** `CRD-01` reuses `RATE_LIMIT_LOGIN_IP_MAX` and `RATE_LIMIT_LOGIN_ACCOUNT_MAX` (15-min window per `BR-109`) with isolated keys `chgpwd:ip:<ip>` and `chgpwd:user:<userId>` (user-scoped without IP to stop distributed guessing on a stolen token). `CRD-03` reuses `RATE_LIMIT_VERIFY_IP_MAX` (15-min window) with key `pwreset-redeem:ip:<ip>`.
- **Rationale:** Avoids inventing arbitrary thresholds and guarantees zero quota mixing with `/login` or `/register` (`email:`).

### `D-09` — Domain-Separated `issued_email_digest`
- **Choice:** Compute `issued_email_digest` as `sha256Hex("pwreset-email:" + normalizeEmail(user.email))`.
- **Rationale:** Separates cryptographic purpose from `RATE_LIMIT_HMAC_KEY`, requires no extra env secret, fits `VARCHAR(128)`, and matches `token_hash` conventions on `account_tokens`.

### `D-10` — Audited, Replay-Safe Operator Admin Recovery (`operator_password_reset_commands`)
- **Choice:** Persist `(command_id PK, user_id, operator_id, reason, request_id, executed_at)` in `operator_password_reset_commands` before issuing an Admin `password_reset` proof via CLI (`services/core/src/scripts/admin-password-reset.js`) or controlled Render Free startup env hook (`§9.2`), sharing the `password_reset_rate_events` per-address budget and emitting a structured Pino audit log without raw token or `resetUrl`.
- **Rationale:** Preserves `BR-110` (Admin cannot use public forgot-password, must redeem the same verified-mailbox flow), `§5.4` (operator identity & reason), and `§9.2` (durable command ID preventing restart replay).

### `D-11` — Scoped 24-Hour Cleanup Worker with Graceful Shutdown
- **Choice:** Implement `services/core/src/workers/proof-cleanup-worker.js` (`start()`, `async stop()`, `runOnce()`, default 15-min interval) wired into `server.js` shutdown before `db.destroy()`. Delete only `account_tokens` rows where `token_type = 'password_reset'` and `COALESCE(consumed_at, revoked_at, expires_at) <= clock_timestamp() - interval '24 hours'` (plus `password_reset_rate_events` older than 24 hours).
- **Rationale:** Complies with `§5.4` / `database-design.md §2.2` without altering `#20` `email_verification` / `operational_invitation` retention or hanging integration tests on shutdown.

### `D-12` — UI Entry Points, Lazy Dialog, Proof Route Headers & E2E Account Isolation
- **Choice:**
  - Customer `SCR-ACC-01` (`/account/profile`) replaces the placeholder with an account summary + password-change card while retaining `<h1>Hồ sơ cá nhân</h1>` (preserving `shells-and-guards.test.jsx`).
  - `OpsAdminShell` places a `Đổi mật khẩu` button in `SidebarAccountFooter` (outside `<nav aria-label="Điều hướng vận hành">`) and `PublicShell` offers a `Đổi mật khẩu` action for authenticated local holders, both opening a `React.lazy`-loaded `ChangePasswordDialog` (preserving the `≤ 250 KB` gzip initial bundle gate).
  - `/forgot-password` mounts inside `GuestOnlyRoute`; `/reset-password` mounts outside `GuestOnlyRoute` (like `/verify-email`), strips `#token=` into RAM via `history.replaceState`, never mutates on `GET`, and receives `Cache-Control: no-store` and `Referrer-Policy: no-referrer` from `apps/web/nginx.conf`.
  - E2E tests (`e2e/tests/password-management.spec.js`) never change passwords of the 4 shared demo accounts; Customer registers fresh via Mailpit, and Staff/Admin uses an isolated E2E fixture account (created/cleaned or dedicated without breaking seed-count assertions).

## Risks / Trade-offs

- **[Deferred `BR-109/110` revocation of `email_change_requests` (`DEV-03-01` out of scope)]** → Isolate revocation into `revokeOutstandingAccountProofs(trx, userId)` revoking open `password_reset` tokens and superseding pending reset outbox rows; record an explicit integration requirement so `DEV-03-01` extends this helper in the same PR that creates `email_change_requests`.
- **[Sub-millisecond timing difference on `CRD-02` eligible vs ineligible path]** → Do **not** run dummy `bcrypt` on the ineligible path (the eligible path performs no `bcrypt`, so dummy `bcrypt` would create a 50–100× inverse timing oracle); keep identical rate-limit evaluation and lookup path, accepting ~1–3 ms DB-write variance mitigated by uniform `D-07` rolling rate limits.
- **[Outbox `422` terminal drop if Core emits `password_reset` before Notification supports it]** → `outbox-worker.js` marks non-`408/429` `4xx` responses `failed_terminal`. Bundle `packages/shared` + `services/notification` `password_reset` support at the start of `T-038-03` before Core emits the event, and deploy Notification before Core in staging/prod (`doc/api-design.md §2.2`).
- **[Cloud demo (`vercel.json`) proof headers not in repo yet]** → Enforce and test `Cache-Control: no-store` and `Referrer-Policy: no-referrer` on `apps/web/nginx.conf` now; document equivalent Vercel header rules when `vercel.json` is introduced.
- **[Figma prototype frames predate `DEC-09`]** → Confirmed directly during `T-038-01` review of the live Figma prototype: no frames exist yet for forgot-password, reset-password, or shell password-change, matching `doc/wireframes.md §3.2` and `doc/ui-prototype.md §7` (`DEC-09`). UI implementation therefore uses `doc/screen-specification.md §5`, `doc/ui-states.md` (`AUTH-11`, `AUTH-12`, `COMMON-06/07/08/11`), `doc/design-system.md`, and the existing `apps/web` baseline components (`sign-in-page.jsx`, `register-page.jsx`, `verify-email-page.jsx`, `public-shell.jsx`, `ops-admin-shell.jsx`, `components/ui/*`) as the authoritative visual baseline.

## Migration Plan

1. **PR 1 (`T-038-01`):** Merge OpenSpec artifacts + synchronized `doc/api-design.md` and `doc/database-design.md` (zero runtime impact).
2. **PR 2 (`T-038-02`):** Deploy `services/notification` (`credential_change_notice` expanded variants) before `services/core` (`CRD-01`, `hasLocalPassword`) and `apps/web` (`SCR-ACC-01` + lazy shell dialog).
3. **PR 3 (`T-038-03`):** Deploy `services/notification` (`password_reset` validator/renderer) before running Core migration `202612240002_password_reset_controls.js` and deploying `services/core` (`CRD-02`, `CRD-03`, operator script, cleanup worker). Rollback of `202612240002` cleanly drops the two additive tables (`down` migration) with zero impact on existing tables.
4. **PR 4 (`T-038-04`):** Deploy `apps/web` (`/forgot-password`, `/reset-password`, `/sign-in` link, `nginx.conf` proof headers) and verify full E2E journeys against Compose + Mailpit.

## Test Layer & QA Gate Mapping

Per `doc/requirement.md §§5–7` and `doc/system-architecture.md §§7.1, 9.4, 10.3`, all four layers apply (no layer omitted):

| Layer & Isolation | Mapped Scenarios & Targets | QA Gate |
| --- | --- | --- |
| **Unit (Vitest)** | `packages/shared` (auth & notification schemas, ≥ 8 cases/module); `services/core` (`password-management-service` policy/state/race/timing logic, `proof-cleanup-worker`, Pino redaction of `currentPassword`/`newPassword`/`token`/`resetUrl`, ≥ 12 cases); `services/notification` (`validatePasswordResetUrl`, `renderPasswordResetTemplate`, 3 `credential_change_notice` variants, XSS escaping, ≥ 8 cases); `apps/web` (`redirect.js` loop paths & hash extraction, `validation-messages.js`, `refresh-coordinator.js` `password_changed`/`password_reset` explicit termination). | `pnpm run test:unit`; ≥ 8 cases/module. |
| **Component (React Testing Library)** | `apps/web/tests/component/password-change.test.jsx` (`SCR-ACC-01`, `OpsAdminShell`/`PublicShell` lazy dialog, hidden when `hasLocalPassword === false`, `COMMON-06/07/11`, `AUTH-12`); `apps/web/tests/component/password-recovery.test.jsx` (`/sign-in` link, `/forgot-password` generic `AUTH-11` & 60s countdown, `/reset-password` fragment strip into RAM, `GET` no-consume, `422` keep token, `400` wipe token); regression check on `shells-and-guards.test.jsx`. | `pnpm run test:unit` (includes RTL); zero regressions. |
| **API Integration (Vitest + Supertest + Isolated Service DB + Stubbed Peers)** | `services/core/tests/integration/password-change.test.js` (4 roles, `401/403/422/429`, immediate `AUTH_SESSION_REVOKED`, refresh `AUTH_TOKEN_REUSED`, cookie clear, proof revocation, encrypted outbox); `services/core/tests/integration/password-recovery.test.js` (6-category anti-enumeration, durable rolling `60s/5h/20h` + concurrent advisory lock, replacement/superseded, single-use, expired `clock_timestamp() >= expires_at`, `Promise.all` concurrent redeem, operator Admin reset + `command_id` idempotency + audit, 24h cleanup + graceful stop); `services/notification/tests/integration/password-notification.test.js` (`S2S-06`, origin/path/query checks, `202/409` idempotency, HTML escaping, ciphertext scrub). | `node scripts/isolated.js integration core\|notification`; `coverage core\|notification` **≥ 60%** on statements, branches, functions, and lines. |
| **E2E (Playwright on Docker Compose + Mailpit)** | `e2e/tests/password-management.spec.js` (isolated accounts per `D-12`): Customer & Staff/Admin password change → cross-session revocation + Mailpit alert + re-login; Forgot password → Mailpit reset email → `/reset-password#token=...` Nginx `no-store`/`no-referrer` header check & clean URL → reset → prior session revoked + Mailpit alert + re-login + old link rejected; responsive `360/768/1280px` no horizontal overflow + `expectEmptyWebStorage`. | `pnpm run test:e2e` (all existing specs remain green). |
| **Static, Contract & Security Gates** | ESLint, `tsc` JSDoc typecheck, Redocly OpenAPI lint (`core`, `notification`, `payment`), SPA bundle check (`≤ 250 KB` gzip, 0 secrets), `pnpm run audit:ci`. | All CI checks pass on every PR. |
