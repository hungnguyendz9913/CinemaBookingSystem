# Proposal

## Why

The Cinema Booking System currently has approved architecture, business rules, database schemas, UI/UX specifications, and Docker/CI scaffolding on `main`, while all six workspaces (`packages/shared`, `apps/web`, `services/core`, `services/payment`, `services/notification`, `e2e`) remain unimplemented. Issue #20 requires building the foundational authentication, authorization, and navigation shell capabilities (`FR-10`, `UC-02`, `UC-07`, `UC-08`, `UF-01`, `UF-02`, `UF-11`, `SEC-01`–`SEC-09`) so Customer onboarding, role-based operational access, and downstream feature modules can build on one verified security baseline without duplicating auth middleware, schemas, or layout shells.

## What Changes

- Initialize pure shared ESM schemas, role/error contracts, and email/password normalization helpers in `packages/shared` (`AD-10`, `system-architecture.md §7.1`).
- Implement Core database migrations (`roles`, `cinema_clusters`, `users`, `account_tokens`, `refresh_tokens`, `core_outbox_events` strictly matching `database-design.md §§2.2–2.3, 6.1`) and idempotent local/test seed data (`OPS-04`).
- Implement the six public authentication endpoints in `services/core` (`/api/v1/auth/register`, `/resend-verification`, `/verify-email`, `/login`, `/refresh`, `/logout`) plus reusable `authenticate`, `authorize`, `scopeToCinema`, validation, rate-limit, Origin/CSRF, error-envelope, and OpenAPI 3.1 infrastructure (`BR-70`, `BR-92`, `BR-98`, `BR-101`, `system-architecture.md §§5.2, 6.1, 8.3–8.4`).
- Implement `services/notification` database migrations (`notification_jobs`, `delivery_attempts`, `notification_inbox_events` per `database-design.md §§4.2, 6.1`), S2S intake (`POST /api/v1/internal/notifications/jobs` protected by `X-API-Key` + `Ed25519` JWT per `SEC-07`), Core outbox relay + AES-256-GCM payload encryption/scrubbing, and Notification SMTP worker for Mailpit (`AD-04`, `DEC-10`, `system-architecture.md §§5.3–5.4`).
- Implement `apps/web` foundation: Tailwind CSS 4 + `shadcn/ui` primitives (`design-system.md`), `PublicShell`, `OpsAdminShell`, `SCR-SYS-01` (`/forbidden`, `*`, error boundaries), `AuthSessionContext` (RAM-only JWT + `single-flight` / Web Locks refresh), role-aware route guards, and responsive (`1280` / `768` / `360 px`) screens `SCR-AUTH-01`, `SCR-AUTH-02`, and `SCR-AUTH-03` honoring `DEC-03` (`BR-98`: password set during email verification, no password field on registration).
- Add missing local/Compose integration wiring needed for Auth runtime and E2E (`proxy_set_header X-Forwarded-For` in `apps/web/nginx.conf`; Auth/S2S environment variables in `.env.example`, `services/docker-compose.yml`, and isolated test config), and add multi-layer automated tests (Vitest unit, RTL component, Supertest integration + security with `>= 60%` service coverage per `QA-06`, and Playwright E2E on Compose + Mailpit).
- **Out of scope for this change:** Google OAuth (`EXT-04`, `BR-104`), password reset/forgot password (`BR-110`), profile/email/password management (`SCR-ACC-01`/`02`, `BR-99`, `BR-109`, `BR-111`), Admin staff/manager invitation (`SCR-ADM-14`, `BR-100`), and operator Admin bootstrap CLI (`BR-100`).

## Capabilities

### New Capabilities
- `account-registration-and-verification`: Guest-to-Customer self-registration (`SCR-AUTH-02`), single-use 24-hour verification proof issuance and replacement (`BR-98`, `DEC-03`), atomic proof redemption with password setup (`SCR-AUTH-03`), shared non-enumerating responses, and dual-layer cooldown/rate limiting without schema changes.
- `session-authentication`: Local credential login (`SCR-AUTH-01`), RAM-only 15-minute Access JWT (`SEC-01`), single-use `HttpOnly`/`SameSite=Strict` refresh token cookie rotation with reuse family revocation (`SEC-02`), `Origin`/`Referer` CSRF gate (`SEC-05`), live `session_version`/`is_locked` validation (`BR-101`), logout, and client `single-flight`/Web Locks refresh coordination.
- `authorization-and-navigation-shells`: Reusable server RBAC (`authorize`), server-derived single-cluster isolation returning `404` on foreign clusters (`scopeToCinema`, `BR-70`, `BR-92`), responsive `PublicShell` and `OpsAdminShell` navigation (`sitemap.md §§2, 4`), protected route guards, and `SCR-SYS-01` safe error/access recovery (`UF-11`).
- `verification-email-delivery`: Durable Core outbox relay (`FOR UPDATE SKIP LOCKED`, `AD-04`, `DEC-10`), `X-API-Key` + `Ed25519` S2S authentication (`SEC-07`), Notification inbox deduplication, AES-256-GCM payload encryption and post-completion/superseded scrubbing (`system-architecture.md §5.4`), and escaped HTML SMTP verification email delivery via Mailpit.

### Modified Capabilities
<!-- None: openspec/specs/ currently contains no finalized capabilities. -->

## Impact

- **Workspaces & source code:** Activates `packages/shared`, `services/core`, `services/notification`, `apps/web`, and `e2e` (subject to `scripts/workspace-plan.js` CI script and coverage gates; `services/payment` remains inactive).
- **Databases (`database-design.md §§2.2–2.3, 4.2, 6.1`):** Applies initial identity/outbox tables plus `cinema_clusters` (unmodified schema reused by future catalog/venue modules) in `core_db` and notification tables in `notification_db`; zero schema changes to upstream `doc/database-design.md`.
- **Infrastructure & CI coordination:** Updates `apps/web/nginx.conf`, `.env.example`, and `services/docker-compose.yml` for Auth/S2S env vars and `X-Forwarded-For` forwarding; leaves `.github/workflows/ci.yml` untouched (noting that commit `112e861` removed `pull_request:` trigger, which must be confirmed with the team prior to PR gate verification).
- **Parallel API contract coordination (`doc/api-design.md`):** Locks the baseline REST conventions (`camelCase`, uniform error envelope, `400` vs `422` split), the 6 Auth public endpoints, and S2S notification intake contract excluded from `doc/api-design.md` without modifying `openspec/config.yaml`.
- **Dependencies:** Adds `zod` (`4.6.7`), `react` 19, `react-router` (`8.5.5`), `@tanstack/react-query` 5, `react-hook-form`, `@hookform/resolvers` (`7.0.22`), `tailwindcss` 4, `express` (`5.3.0`), `knex` 3, `pg`, `jose` (`6.3.1`), `bcrypt`, `express-rate-limit` (`8.7.6`), `@asteasolutions/zod-to-openapi` (`9.3.0`), `@redocly/cli` (`2.95.0`), `swagger-ui-express`, `pino`, `pino-http`, `helmet`, `cors`, `cookie-parser`, `nodemailer`, and test tooling (`supertest`, `@testing-library/react`, `@playwright/test`).
