# Design

## Context

See `proposal.md` for motivation and scope. Issue `#20` delivered the Core `ErrorEnvelope` (`{ code, message, requestId, details? }`), `authenticate`/`authorize`/`scopeToCinema`/`originCheck` middlewares, RAM-only JWT refresh coordination (`auth-context.jsx`, `refresh-coordinator.js`), and the initial `SCR-SYS-01` component (`apps/web/src/pages/system-feedback-page.jsx`). However, inspection of `apps/web` shows four gaps:

1. `SystemFeedbackPage` only defines `forbidden`, `not_found`, `session_rejected`, and `server_error`, omitting `401` (`unauthenticated`) and `429` (`rate_limited`) modes, focus management, contextual `onRetry`, and safe Back fallback when history index is `0`.
2. `SystemErrorBoundary` always renders inside `PublicShell` even when mounted on `/operations` and `/admin` in `apps/web/src/routes/router.jsx`, those operational/admin trees lack `*` catch-all routes, and `RequireAuth` in `apps/web/src/routes/guards.jsx` renders `session_rejected` without any shell or `<main>` landmark.
3. Feature views (`showtimes/shared.jsx`, `booking/seat-selection.jsx`, `venues/venue-route.jsx`, `seat-map/route.jsx`, and admin editors) duplicate ad-hoc status checks and error strings instead of using a shared error mapper and recovery component.
4. Integration coverage for cross-cluster `404` masking and non-leakage on `#20` endpoints should be verified alongside end-to-end `UF-11` browser recovery across `360`/`768`/`1280 px`.

## Goals / Non-Goals

**Goals:**
- Provide a single, pure, browser-safe API error normalizer and classifier (`apps/web/src/lib/api-error.js`) preserving `SEC-03`, `SEC-05`, `SEC-08`, and `ARC-07` (`AD-10`).
- Make React Router error boundaries, catch-all `*` routes, and `RequireAuth` role/session failure states shell-aware (`PublicShell` vs `OpsAdminShell`) without redirect/refresh loops.
- Deliver complete `SCR-SYS-01` variants (`401`, `403`, `404`, `429`, `500`, `session_rejected`) and a reusable `<ApiErrorFeedback />` component honoring `UI-02`, `UI-04`, and `doc/design-system.md §§7, 9, 10`.
- Integrate shared error recovery into existing feature views without breaking feature-specific domain messages (e.g., `SEAT-07/08/09`, `CATALOG_IN_USE`, form field errors).

**Non-Goals:**
- Adding new HTTP endpoints or modifying the `doc/api-design.md` `ErrorEnvelope` contract (no new backend endpoints per `#48`).
- Redesigning `#20` authentication, token rotation, `RefreshCoordinator`, or `authReducer`.
- Modifying upstream `doc/` documents (any inconsistencies are reported rather than silently edited per `AGENTS.md`).

## Decisions

### 1. Pure Shared API Error Mapper (`apps/web/src/lib/api-error.js`)
- **Choice:** Isolate error normalization, mode classification, `requestId` allowlist sanitization (`/^[A-Za-z0-9._:-]{1,64}$/`), `buildSafeSignInTarget`, and `canSafelyGoBack` into pure JS functions importing `ERROR_CODES` from `@cinema-booking-system/shared/contracts` (`AD-10`, `system-architecture.md §7.1`).
- **Rationale:** Pure logic is directly unit-testable with Vitest (`QA-01`, `>= 8` cases) without DOM or network setup, guarantees zero raw `error.message`/`stack`/SQL propagation (`SEC-08`), and avoids duplicating status/code classification across `SystemErrorBoundary` and feature screens.
- **Alternatives considered:** Mapping inside each feature or inside `SystemFeedbackPage` directly — rejected because it duplicates logic and leaks internal `Error.message` strings when callers forget to guard them.

### 2. Shell-Aware Error Boundaries & Role-Contextual Forbidden Rendering
- **Choice:** Provide `PublicErrorBoundary` (for `/`) and `OperationalErrorBoundary` (for `/operations` and `/admin`). `OperationalErrorBoundary` inspects `useAuthSession()`: when `isAuthenticated` is true for an operational role (`staff`, `manager`, `admin`) and the classified mode is not `unauthenticated` or `session_rejected`, it renders `SystemFeedbackPage` inside `OpsAdminShell`; otherwise it falls back to `PublicShell` so unauthenticated or rejected callers never see operational navigation (`SEC-03`). Add `path: "*"` children under `/operations` and `/admin` for `404` within `OpsAdminShell`. In `RequireAuth`, wrap `status === "error"` (`AUTH-10`) inside `PublicShell` when used as a shell layout guard so `<main>` and skip-link landmarks always exist; for authenticated operational callers hitting disallowed operational/admin routes, render `SystemFeedbackPage mode="forbidden"` inside `OpsAdminShell` rather than redirecting to `/forbidden` under `PublicShell`.
- **Rationale:** Preserves `OpsAdminShell` sidebar and role context for authorized operators (`SCR-SYS-01`: *"Detail adapted to the current shell"*) while preventing unauthenticated leakage and keeping `PERF-03` (`<= 250 KB` gzip initial bundle) intact because `OpsAdminShell` remains lazy-loaded inside the operational/admin chunks.
- **Alternatives considered:** Using one root `SystemErrorBoundary` with `<PublicShell>` — rejected because operators lose their sidebar on `/operations/*` and `/admin/*` errors and `404` URLs.

### 3. Unified `SCR-SYS-01` & `<ApiErrorFeedback />` Recovery Contract
- **Choice:** Extend `SystemFeedbackPage` to support `mode` in `["unauthenticated", "forbidden", "session_rejected", "not_found", "rate_limited", "server_error"]`, optional `requestId`, `retryAfterSeconds`, `onRetry`, and `focusHeadingOnMount`. Build `<ApiErrorFeedback error={...} onRetry={...} compact={...} />` on top of `mapApiErrorToFeedback` so pages can render either full-page `SCR-SYS-01` recovery or an inline card/alert for query failures (`LoadingOrError` in `showtimes/shared.jsx`, `SeatSelectionRoute`, `VenueRoute`, `SeatMapRoute`, and admin detail editors).
- **Rationale:** Ensures `404` for nonexistent records, wrong-owner bookings (`BR-70`), and out-of-cluster operational records (`BR-92`) renders the exact same neutral `COMMON-12` Vietnamese copy and recovery options (`Về trang được phép` + `Safe Back`), while `500` offers contextual `onRetry` instead of a blunt full-page reload when a query can simply refetch.
- **Alternatives considered:** Keeping separate custom JSX alerts per feature — rejected due to inconsistent `401`/`403`/`404` handling (e.g., `VenueRoute` and `SeatMapRoute` currently redirect `401` to `/sign-in` without `returnTo` and show raw `<p>` tags for `404`).

### 4. Accessibility, Focus & Security Guardrails (`UI-02`, `UI-04`, `SEC-03/05/08`)
- **Choice:** Use `role="alert"` (`assertive`) for `unauthenticated`, `forbidden`, `session_rejected`, and `server_error`, and `role="status"` (`aria-live="polite"`) for `not_found` and `rate_limited`. Focus `<h1 tabIndex={-1}>` when `SystemFeedbackPage` mounts as a route-level error view. Ensure all links/buttons use `min-h-11` (`>= 44 px`), pair icons (`aria-hidden="true"`) with Vietnamese labels and status badges (never color alone), and validate `returnTo` through `sanitizeReturnTo`.
- **Rationale:** Satisfies `doc/design-system.md §§7, 9`, `doc/ui-states.md §3`, and `doc/requirement.md §9` (`UI-02`, `UI-04`) without announcing transient poll states or breaking keyboard navigation.

## Verification & Test Layer Mapping

Per `doc/requirement.md §§5–7` and `doc/system-architecture.md §§7.1, 9.4, 10.3`:

| Behavior / Scenario | Required Test Layer & Isolation | QA Gate Target |
| --- | --- | --- |
| Error classification (`401/403/404/429/500/network`), `requestId` sanitization, zero-leakage, `buildSafeSignInTarget`, `canSafelyGoBack` | **Vitest Unit** (`apps/web/tests/unit/api-error-mapper.test.js`) — pure JS, no DOM/DB | `QA-01` (`>= 8` cases; target `>= 12`), `SEC-05`, `SEC-08` |
| `SCR-SYS-01` modes, shell-aware `PublicErrorBoundary` / `OperationalErrorBoundary`, `RequireAuth` `AUTH-09`/`AUTH-10`, no `403` refresh loop, `ApiErrorFeedback`, feature error integration (`showtimes`, `seat-selection`, `venues`, `seat-map`, admin editors) | **Vitest + React Testing Library** (`apps/web/tests/component/system-feedback.test.jsx`, `shells-and-guards.test.jsx`, existing feature component tests) — mocked `authApi` & router memory entries | `QA-03`, `UI-02`, `UI-04`, `SEC-03` |
| Core `ErrorEnvelope` (`401`, `403 AUTH_FORBIDDEN`, `403 AUTH_ORIGIN_FORBIDDEN`, `404` missing vs cross-cluster `BR-92`, `500` non-leakage) & OpenAPI parity | **Vitest + Supertest Integration** (`services/core/tests/integration/perimeter.test.js`, `auth-rbac-scope.test.js`) on isolated PostgreSQL test DB + `check:openapi` | `QA-02`, `QA-06`, `SEC-03`, `SEC-05`, `SEC-08`, `OPS-03` |
| Full `UF-11` journeys (`401` redirect + `returnTo`, `403` Public & Ops shells without loops, `404` unknown & cross-cluster, `500` + contextual retry) across `360`/`768`/`1280 px` | **Playwright E2E** (`e2e/tests/error-recovery.spec.js`) against isolated Docker Compose stack | `QA-04`, `UI-03`, `UF-11` |
| Static, bundle & security gates (`eslint`, `tsc`, Vite gzip bundle size `<= 250 KB`, `audit:ci`) | Workspace CI scripts (`pnpm run lint`, `typecheck`, `build`, `audit:ci`) | `PERF-03`, `QA-07`, `SEC-09` |

*Omitted layers rationale:* Payment and Notification service integration suites are untouched and out of scope because `#48` introduces no S2S/webhook/email changes; existing service suites remain part of regression if run.

## Risks / Trade-offs

- **[Risk] Existing component tests in `shells-and-guards.test.jsx` or feature suites may assert old `/forbidden` redirect URLs or plain error text** → **Mitigation:** Inspect all existing assertions in `shells-and-guards.test.jsx`, `venues.test.jsx`, `seat-map.test.jsx`, `admin-movies.test.jsx`, and `admin-pricing-screens.test.jsx` before editing, keep `Route`/URL compatibility where expected (e.g., `/forbidden` route stays valid while operational layout handles role denial cleanly), and rerun the full `apps/web` suite.
- **[Risk] Focusing `h1` on mount in embedded inline `<ApiErrorFeedback />` inside a form/page could steal focus unexpectedly** → **Mitigation:** Enable `focusHeadingOnMount` by default only on route-level `SCR-SYS-01` (`SystemFeedbackPage` route/boundary) and keep it `false` for inline `ApiErrorFeedback` unless explicitly opted in.
- **[Risk] Bundle size growth from importing `OpsAdminShell` into `SystemErrorBoundary`** → **Mitigation:** Keep `OperationalErrorBoundary` inside a lazy-loaded operational chunk or re-export cleanly with `OpsAdminShell` already in the `/operations` and `/admin` lazy route modules so the initial public bundle stays well under `250 KB` gzip (`PERF-03`).

## Migration Plan

- Purely additive/refactor changes in `apps/web` and additive test coverage in `services/core` and `e2e`.
- No database migrations, seed changes, or environment variable changes are required.
- Rollback is a standard git revert of the feature branch/PR with zero data impact.
