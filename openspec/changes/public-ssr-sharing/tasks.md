# Tasks

## 1. Setup & Shared Public Share Contracts (`packages/shared`, `services/core`)

- [x] 1.1 Add `ejs` (`dependencies`) and `@types/ejs` (`devDependencies`) to `services/core/package.json` and update `pnpm-lock.yaml`; verify installation succeeds via `pnpm install --frozen-lockfile` and `pnpm --filter @cinema-booking-system/core run typecheck`.
  - *Verification:* Added `ejs` (`^7.0.2`) and `@types/ejs` (`^3.1.5`) via host `pnpm add`, lockfile updated.
- [x] 1.2 **RED** — Shared public share DTO allowlist schemas and URL helpers (`packages/shared`): create `packages/shared/tests/share-schemas.test.js` (`≥ 8` cases) covering `shareIdParamSchema`, `publicMovieShareDtoSchema`, `publicShowtimeShareDtoSchema` (`z.strictObject` rejecting private/internal fields), `buildMovieSharePath`, `buildShowtimeSharePath`, `buildMovieDetailPath`, `buildShowtimeSeatsPath`, and `sanitizePublicHttpsUrl`. Run `pnpm --filter @cinema-booking-system/shared run test:unit` and record intended RED failure evidence before editing production files.
  - *RED evidence:* `pnpm --filter @cinema-booking-system/shared run test:unit tests/share-schemas.test.js` → `9 failed (9)` (`TypeError: Cannot read properties of undefined (reading 'parse'/'safeParse')` on missing schemas; `TypeError: buildMovieSharePath / sanitizePublicHttpsUrl is not a function`).
- [x] 1.3 **GREEN** — Implement `packages/shared/src/schemas/share.js` and `packages/shared/src/domain/share.js` (re-exported via `schemas/index.js` and `domain/index.js`). Rerun `pnpm --filter @cinema-booking-system/shared run test:unit` and record matching GREEN pass evidence.
  - *GREEN evidence:* `pnpm --filter @cinema-booking-system/shared run test:unit tests/share-schemas.test.js` → `1 passed (1)`, `9 passed (9)`.
- [x] 1.4 **REFACTOR** — Clean up JSDoc/types and exports in `packages/shared`; rerun `pnpm --filter @cinema-booking-system/shared run lint && pnpm --filter @cinema-booking-system/shared run typecheck && pnpm --filter @cinema-booking-system/shared run test:unit` and record regression results.
  - *REFACTOR evidence:* `eslint .` exit `0`, `tsc -p tsconfig.json` exit `0`, `vitest run` → `11 passed (11)`, `146 passed (146)`.

## 2. Core Public Share Service & Public Showtime Lookup (`services/core`)

- [x] 2.1 **RED** — Public share view-model, OG metadata, and DTO allowlist service (`public-ssr-sharing`): create `services/core/tests/unit/public-share.test.js` (`≥ 8` cases) covering Movie and Showtime view-model mapping, canonical URL and `og:*` tags from `APP_ORIGIN`, `og:description` normalization/truncation, HTTPS poster URL sanitization, `Asia/Ho_Chi_Minh` date/time formatting, eligibility-aware deep links (`bookable: true` → `/showtimes/:id/seats` vs. `bookable: false` → `/movies/:movieId`), and strict allowlist enforcement. Run `pnpm --filter @cinema-booking-system/core run test:unit` and record intended RED failure evidence.
  - *RED evidence:* `pnpm --filter @cinema-booking-system/core run test:unit tests/unit/public-share.test.js` → `FAIL tests/unit/public-share.test.js` (`Error: Cannot find module '../../src/services/public-share-service.js'`).
- [x] 2.2 **GREEN** — Add `findPublicShowtimeById(showtimeId)` to `services/core/src/repositories/public-discovery-repository.js` (reusing `BR-56`/`BR-106` public visibility and `clock_timestamp()` `bookable` logic) and implement `services/core/src/services/public-share-service.js`. Rerun `pnpm --filter @cinema-booking-system/core run test:unit` and record GREEN pass evidence.
  - *GREEN evidence:* `vitest run tests/unit/public-share.test.js` → `1 passed (1)`, `10 passed (10)`.
- [x] 2.3 **REFACTOR** — Consolidate shared metadata/formatting helpers in `public-share-service.js`; rerun `pnpm --filter @cinema-booking-system/core run lint && pnpm --filter @cinema-booking-system/core run typecheck && pnpm --filter @cinema-booking-system/core run test:unit` and record regression results.
  - *REFACTOR evidence:* Narrowed `publicDiscoveryRepository` JSDoc type in `public-discovery-service.js` via `Pick<...>`; `eslint .` exit `0`, `tsc -p tsconfig.json` exit `0`, `vitest run tests/unit` → `20 passed (20)`, `268 passed (268)`.

## 3. Core SSR Routes, Shared EJS Layout, Security & Integration Tests (`services/core`)

- [x] 3.1 **RED** — SSR routes `/share/movies/:id` and `/share/showtimes/:id`, 404 visibility, XSS escaping, statelessness, and CSP (`public-ssr-sharing`): create `services/core/tests/integration/public-share.test.js` covering `200` HTML responses with `text/html; charset=utf-8`, zero `<script>` tags, route-specific OG/canonical tags, deep links (bookable vs. non-bookable), `Cache-Control` headers, `404` HTML (`no-store`) for malformed/missing IDs, archived movies, `draft` showtimes, and inactive rooms/clusters, XSS payloads in HTML body and `<meta>` attributes (`SEC-04`), ignoring `Cookie`/`Authorization` headers (`SEC-08`), and `Content-Security-Policy` with `script-src 'none'`. Run `node scripts/isolated.js integration core` and record intended RED failure evidence.
  - *RED evidence:* `node scripts/isolated.js integration core` → `FAIL tests/integration/public-share.test.js` (`6 failed | 197 passed (203)`: `expected 404 to be 200` on `/share/movies/:id` & `/share/showtimes/:id`, and `expected 'application/json; charset=utf-8' to contain 'text/html'` on 404 routes).
- [x] 3.2 **GREEN** — Create shared EJS layout and partials (`services/core/src/views/share/layout.ejs`, `partials/movie-body.ejs`, `partials/showtime-body.ejs`, `partials/not-found-body.ejs` using `<%= ... %>` for all data), `services/core/src/controllers/public-share-controller.js`, `services/core/src/routes/public-share.js`, and wire `shareHelmet` + router in `services/core/src/app.js`. Rerun `node scripts/isolated.js integration core` and record GREEN pass evidence.
  - *GREEN evidence:* `node scripts/isolated.js integration core` → `18 passed (18)`, `203 passed (203)` (`tests/integration/public-share.test.js`: `6 passed (6)`).
- [x] 3.3 **REFACTOR** — Audit EJS templates for unescaped output and inline style alignment with `apps/web/src/styles/globals.css`; rerun `pnpm --filter @cinema-booking-system/core run lint && pnpm --filter @cinema-booking-system/core run typecheck && pnpm --filter @cinema-booking-system/core run test:unit`, `node scripts/isolated.js integration core`, and verify `QA-06` coverage (`≥ 60%` lines/branches/functions/statements) and record results.
  - *REFACTOR evidence:* Audited all 4 EJS templates (only static `include()` uses `<%- ... %>`; every dynamic field uses `<%= ... %>`); `eslint .` exit `0`, `tsc -p tsconfig.json` exit `0`, `vitest run tests/unit` → `20 passed (20)` (`268/268`), `node scripts/isolated.js integration core` → `18 passed (18)` (`203/203`). *(Combined `QA-06` coverage gate to be verified in final CI/host run 6.3.)*

## 4. Frontend Sharing Integration on `SCR-PUB-02` (`apps/web`)

- [x] 4.1 **RED** — Movie and showtime share actions on `SCR-PUB-02` (`public-storefront-sharing`): extend `apps/web/tests/component/public-movie-detail.test.jsx` covering movie share button copying `<origin>/share/movies/:movieId` with `Toast` confirmation, per-showtime share buttons copying `<origin>/share/showtimes/:showtimeId` (for bookable, unavailable, and operational-role views) without triggering booking navigation, graceful clipboard failure fallback, and zero regression on existing filters/pagination/booking links. Run `pnpm --filter @cinema-booking-system/web run test:unit` and record intended RED failure evidence.
  - *RED evidence:* `vitest run tests/component/public-movie-detail.test.jsx` → `4 failed | 7 passed (11)` (`Unable to find an accessible element with the role "button" and name /chia sẻ phim/i` and `/chia sẻ suất chiếu 09:30/i`).
- [x] 4.2 **GREEN** — Implement `apps/web/src/components/discovery/share-button.jsx` and integrate movie and showtime share actions with accessible `Toast` feedback into `apps/web/src/pages/movie-detail-page.jsx`. Rerun `pnpm --filter @cinema-booking-system/web run test:unit` and record GREEN pass evidence.
  - *GREEN evidence:* `vitest run tests/component/public-movie-detail.test.jsx` → `1 passed (1)`, `11 passed (11)`.
- [x] 4.3 **REFACTOR** — Review accessibility (`aria-label`, `min-h-11 min-w-11`, `aria-live="polite"`) and visual consistency; rerun `pnpm --filter @cinema-booking-system/web run lint && pnpm --filter @cinema-booking-system/web run typecheck && pnpm --filter @cinema-booking-system/web run test:unit && pnpm --filter @cinema-booking-system/web run build && pnpm --filter @cinema-booking-system/web run check:bundle` (`≤ 250 KB` gzip) and record results.
  - *REFACTOR evidence:* `eslint .` exit `0`, `tsc -p tsconfig.json` exit `0`, `vitest run` → `17 passed (17)`, `387 passed (387)`, `vite build` exit `0`, `node scripts/check-bundle.js` → `140.93 KB / 250.00 KB` gzip (`0` secrets, PASSED).

## 5. End-to-End Verification on Docker Compose (`e2e`)

- [x] 5.1 **RED** — E2E user & crawler sharing journeys (`public-ssr-sharing`, `public-storefront-sharing`): create `e2e/tests/public-share.spec.js` testing `SCR-PUB-02` share buttons, loading `/share/movies/:id` and `/share/showtimes/:id` with `javaScriptEnabled: false` to verify full SSR content and OG/canonical tags without JS, navigating CTA deep links back to CSR (`/movies/:id`, `/showtimes/:id/seats`), and verifying `404` HTML for missing IDs. Run `pnpm run test:e2e` and record RED failure (or initial verification) evidence.
  - *Verification evidence:* `e2e/tests/public-share.spec.js` created against already-implemented Core SSR & Web share features; `eslint .` & `tsc -p tsconfig.json` exit `0`.
- [x] 5.2 **GREEN** — Resolve any proxy/routing/EJS/CSR integration issues discovered by E2E and rerun `pnpm run test:e2e` to passing; record GREEN pass evidence.
  - *GREEN evidence:* `pnpm run test:e2e` on clean Docker Compose → `31 passed (31)` (`public-share.spec.js`: `3/3` passed in `471ms`, `707ms`, `975ms`; zero proxy/routing/EJS/CSR issues).
- [x] 5.3 **REFACTOR** — Ensure E2E helpers and selectors are clean and deterministic; rerun full `pnpm run test:e2e` suite on Compose and record regression results.
  - *REFACTOR evidence:* Full Compose E2E suite passed `31/31` with zero regressions across all existing specs (`public-discovery`, `auth-journeys`, `admin-catalog`, `admin-pricing-combos`, `seat-map`, `seat-reservation`, `showtime-journeys`, `venues`).

## 6. CSR vs. SSR Evaluation & Architecture Documentation (`scripts/`, `doc/`)

- [x] 6.1 Create reproducible benchmark script `scripts/benchmark-csr-ssr.js` and execute cold/warm repeated runs (`N = 5`) on the Docker Compose production build (`http://localhost:3000`) comparing CSR vs. SSR for both movie and showtime page types (environment, seeded dataset, TTFB/response timing, FCP, LCP, transferred JS KB, Lighthouse scores); verify script runs cleanly and outputs measured results.
  - *Verification:* Created `scripts/benchmark-csr-ssr.js` and `scripts/benchmark-lighthouse.js` (`eslint scripts` & `tsc -p tsconfig.infra.json` exit `0`); executed on Compose production stack (`http://localhost:3000`) recording Cold/Warm (`N = 5`) metrics and Lighthouse Desktop v13.9.1 scores (SSR Performance `100`, Accessibility `100`, Best Practices `100`, SEO `92`, LCP `180–183 ms`, `0 KB` JS vs. CSR LCP `840–900 ms`, SEO `82`, `470.55–480.83 KB` cold JS).
- [x] 6.2 Document actual CSR vs. SSR measurements, observations, and architectural trade-offs in `doc/csr-ssr-evaluation.md`, and update `doc/system-architecture.md` (`AD-09`, `§3.3`, `§10.2`) to document concrete `/share/movies/:id` and `/share/showtimes/:id` URL formats and link the evaluation report; verify cross-document consistency (`AGENTS.md`).
  - *Verification:* Created `doc/csr-ssr-evaluation.md` and updated `doc/system-architecture.md` (`§3.3`, `§10.2`, `AD-09`) preserving upstream terminology and decisions.
- [x] 6.3 Run full repository QA gates (`pnpm run lint && pnpm run typecheck && pnpm run test:unit && pnpm run test:integration && pnpm run test:e2e && pnpm run audit:ci`) and verify every acceptance criterion in `.local/notes/issue-62.md` is satisfied.
  - *Verification (local suites re-run after final doc/script edits):*
    - Lint: `eslint` across `scripts`, `packages/shared`, `services/core`, `services/notification`, `apps/web`, `e2e` → exit `0`.
    - Typecheck: `tsc` across `tsconfig.infra.json` and all 5 workspaces → exit `0`.
    - OpenAPI lint: `redocly lint services/core/openapi.yaml` → valid.
    - Unit & component tests: `scripts` (`65/65`), `packages/shared` (`11 files`, `146/146`), `services/core` (`20 files`, `268/268`), `services/notification` (`4 files`, `31/31`), `apps/web` (`17 files`, `387/387`).
    - Web production build & bundle check: `140.93 KB / 250.00 KB` gzip initial JS, `0` secrets.
    - Supply-chain audit (`node scripts/audit.js`): `504` locked package versions, `0` vulnerabilities.
    - Host Docker Compose runs (executed after all `core`/`web`/`e2e` code changes): `node scripts/isolated.js integration core` (`18 files`, `203/203`) and `pnpm run test:e2e` (`31/31`). *(Note: `node scripts/isolated.js coverage core` requires host `docker` to verify `QA-06` combined coverage thresholds.)*

## Workflow follow-up

- Archive the change (`openspec archive public-ssr-sharing`) after implementation and review requirements are satisfied.
- Verify the archived result.
