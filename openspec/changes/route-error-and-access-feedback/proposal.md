# Proposal

## Why

While issue `#20` established the foundational backend `ErrorEnvelope`, auth guards, and an initial `SCR-SYS-01` fallback page, several route-error and access-denial gaps remain across the application: `SCR-SYS-01` lacks a `401` (`unauthenticated`) and `429` (`rate_limited`) variant, route-error boundaries and unmatched routes under `/operations` and `/admin` lose the `OpsAdminShell` context (and `RequireAuth` `AUTH-10` renders without any shell/landmark on operational layouts), and feature modules duplicate ad-hoc API error mapping without a shared sanitization and safe-recovery layer. Issue `#48` closes these gaps to deliver consistent, accessible, and leak-free error feedback (`SCR-SYS-01`, `UF-11`) across all public and operational shells.

## What Changes

- **Extend `SCR-SYS-01` and shell-aware route-error boundaries (`apps/web`):**
  - Add missing `401` (`unauthenticated`) and `429` (`rate_limited`) feedback modes alongside `403` (`forbidden`, `session_rejected`), `404` (`not_found`), and `500` (`server_error`), with safe recovery actions (`Đăng nhập` with sanitized `returnTo`, `Về trang được phép`, `Safe Back`, contextual `Thử lại`, and `Đăng nhập tài khoản khác`) and accessibility support (auto-focus heading, `role="alert"` / `role="status"`, `>= 44 px` touch targets, `360`/`768`/`1280 px` responsiveness).
  - Make route error boundaries and unmatched `*` fallback routes shell-aware so operational/admin routes stay inside `OpsAdminShell` when an operational caller is authenticated (and fall back cleanly to `PublicShell` otherwise), and wrap `RequireAuth` `AUTH-10` (`session_rejected`) inside a proper shell landmark.
- **Introduce shared client API error mapping & reusable recovery component (`apps/web`):**
  - Centralize error normalization, classification (`401`/`403`/`404`/`429`/`500`/network), `requestId` sanitization, and safe Vietnamese copy mapping in a shared helper (`apps/web/src/lib/api-error.js`) with zero raw stack-trace, SQL, or private-resource leakage.
  - Provide a reusable `<ApiErrorFeedback />` component and integrate shared error recovery into existing feature views (`showtimes`, `seat-selection`, and admin detail/venue routes) while preserving `#20` auth/refresh-loop protection and `#20` backend middleware without adding new HTTP endpoints.
- **Reinforce backend error-envelope & OpenAPI verification (`services/core`):**
  - Verify existing `#20` error-envelope and cross-cluster `404` masking (`BR-92`, `SEC-03`, `SEC-08`) across core endpoints with integration tests and confirm `services/core/openapi.yaml` parity.

## Capabilities

### New Capabilities
<!-- None; this change extends the existing authorization-and-navigation-shells capability. -->

### Modified Capabilities
- `authorization-and-navigation-shells`: Extend `SCR-SYS-01` and route-guard/error-boundary requirements to cover shell-aware `PublicShell`/`OpsAdminShell` error recovery, `401`/`403`/`404`/`429`/`500` shared API error mapping, safe Back/Retry actions, accessibility announcements/focus management, and unified `404` presentation for missing or cross-cluster/private resources without duplicating `#20` baseline implementation.

## Impact

- **Affected specifications & docs:** `openspec/specs/authorization-and-navigation-shells/spec.md` (via delta spec in this change); no changes to `doc/api-design.md` or new HTTP endpoints required (reuses `#20` `ErrorEnvelope` and `ERROR_CODES`).
- **Affected code:**
  - `apps/web/src/lib/api-error.js` (new shared mapper & safe recovery helpers)
  - `apps/web/src/components/ui/api-error-feedback.jsx` (new reusable error recovery UI)
  - `apps/web/src/pages/system-feedback-page.jsx`, `apps/web/src/routes/router.jsx`, `apps/web/src/routes/guards.jsx`
  - Feature integrations in `apps/web/src/features/showtimes/shared.jsx`, `apps/web/src/features/booking/seat-selection.jsx`, `apps/web/src/features/venues/venue-route.jsx`, `apps/web/src/features/seat-map/route.jsx`, and admin editor pages (`movie-editor-page.jsx`, `admin-price-table-editor-page.jsx`, `admin-combo-editor-page.jsx`).
  - Verification suites in `apps/web/tests/unit/`, `apps/web/tests/component/`, `services/core/tests/integration/`, and `e2e/tests/`.
- **Dependencies:** Builds strictly on `#20` (PR `#25`), `#21`, and `#22`; respects `SEC-03`, `SEC-05`, `SEC-08`, `UI-02`, `UI-04`, `BR-70`, `BR-92`, `SCR-SYS-01`, `UF-11`, `COMMON-05/11/12`, and `AUTH-07/08/09/10`.
