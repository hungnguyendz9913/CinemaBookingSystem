# Proposal

## Why

Issue #62 (Parent epic #28, depending on #35 — Public Movie Discovery) requires satisfying `ARC-01` and `AD-09` (`doc/requirement.md`, `doc/system-architecture.md` §3.3, §10.2, §11): the main Cinema Booking product must remain a client-side rendered (CSR) React SPA, while public movie and showtime sharing links must be rendered server-side (SSR) by `Core` so social crawlers and zero-JS clients receive route-specific Open Graph previews and canonical URLs, alongside measured CSR vs. SSR performance evidence. Currently, `apps/web/nginx.conf` proxies `/share` to `Core`, but `Core` serves no `/share/*` SSR routes, `SCR-PUB-02` exposes no share actions, and no CSR/SSR benchmark data has been collected.

## What Changes

- **Shared public share DTO allowlist schemas and URL helpers (`packages/shared`):**
  - Add strict Zod 4 schemas (`shareIdParamSchema`, `publicMovieShareDtoSchema`, `publicShowtimeShareDtoSchema`) using `z.strictObject` so only allowlisted public catalog fields reach the SSR renderer (`SEC-04`, `SEC-08`).
  - Add shared pure path/URL builders (`buildMovieSharePath`, `buildShowtimeSharePath`, `buildMovieDetailPath`, `buildShowtimeSeatsPath`) and HTTPS poster URL sanitization (`sanitizePublicHttpsUrl`).
- **Core public SSR sharing routes and shared EJS renderer (`services/core`):**
  - Add `ejs` (and `@types/ejs`) to `services/core` and extend `public-discovery-repository.js` with `findPublicShowtimeById(showtimeId)` reusing existing public visibility and `bookable` lifecycle rules (`BR-56`, `BR-106`, `PUB-04`, `PUB-05`).
  - Implement a shared SSR service, controller, router, and shared EJS layout/partials serving `GET /share/movies/:id` and `GET /share/showtimes/:id` (plus HTML `404` for invalid/missing/non-public resources).
  - Emit route-specific Open Graph (`og:title`, `og:description`, `og:image`, `og:url`, `og:type`, `og:locale`) and `<link rel="canonical">` tags using `APP_ORIGIN`, escape all dynamic fields (`SEC-04`), enforce a dedicated `shareHelmet` CSP (`script-src 'none'`), remain completely stateless (no auth cookie/JWT reading), and set safe public caching headers on `200` (`no-store` on `404`/errors).
  - Provide deep-link CTAs from SSR pages into the existing CSR SPA (`/movies/:id` and `/showtimes/:id/seats` when `bookable`, or `/movies/:movieId` when unavailable).
- **Frontend sharing integration on `SCR-PUB-02` (`apps/web`):**
  - Extend `SCR-PUB-02` (`apps/web/src/pages/movie-detail-page.jsx`) with a reusable share button component for sharing both the movie (`/share/movies/:id`) and each visible public showtime (`/share/showtimes/:id`), with accessible `Toast` confirmation and graceful fallback if the Clipboard API is unavailable, without altering existing CSR discovery or booking behavior.
- **Automated testing, CSR/SSR evaluation, and documentation (`services/core`, `apps/web`, `e2e`, `doc/`):**
  - Add unit, component, integration/security (XSS escaping, DTO allowlist, 404, statelessness, CSP), and Compose E2E tests (including JS-disabled browser verification).
  - Conduct reproducible cold/warm CSR vs. SSR measurements for both movie and showtime sharing page types (`TTFB`, `FCP`, `LCP`, transferred JS size, Lighthouse), document results in `doc/csr-ssr-evaluation.md`, and document the concrete `/share/movies/:id` and `/share/showtimes/:id` URL formats consistent with `AD-09` in `doc/system-architecture.md`.
- **Out of scope:**
  - Replacing the main React SPA with Next.js or React Router SSR framework mode (forbidden by `ARC-01`), adding a fourth Express service (forbidden by `ARC-02` / `AD-09`), or exposing any authenticated, booking, ticket, or seat-hold data on SSR routes.

## Capabilities

### New Capabilities
- `public-ssr-sharing`: Stateless public SSR HTML pages (`/share/movies/:id` and `/share/showtimes/:id`) served by `Core` using a shared EJS layout, strict public DTO allowlist, HTML escaping (`SEC-04`), route-specific Open Graph and canonical metadata, public visibility enforcement (`BR-56`, `BR-106`), CSP/caching controls, and CSR deep links (`ARC-01`, `AD-09`).
- `public-storefront-sharing`: Sharing actions on `SCR-PUB-02` (`/movies/:movieId`) enabling visitors of all roles to copy public movie and showtime share URLs with accessible status feedback and clipboard fallback while preserving existing CSR functionality.

### Modified Capabilities
- None (existing finalized specs under `openspec/specs/` cover authentication, navigation shells, verification email delivery, and seat-map editor).

## Impact

- **Workspaces & files:** Updates `packages/shared`, `services/core` (adds `ejs` dependency and `src/views/share/`), `apps/web`, `e2e`, `scripts/benchmark-csr-ssr.js`, `doc/csr-ssr-evaluation.md`, and `doc/system-architecture.md` (`AD-09`, `§3.3`, `§10.2`).
- **Database (`core_db`):** No new migrations required; reads existing `movies`, `genres`, `movie_genres`, `cinema_clusters`, `screening_rooms`, and `showtimes` tables.
- **Reverse proxy & runtime:** Reuses existing `/share` proxy rule in `apps/web/nginx.conf` and existing `services/core/Dockerfile` packaging.
- **Service boundaries & user journeys:** Preserves the 3-service boundary (`ARC-02`), keeps all interactive booking/checkout flows in the React CSR SPA (`UF-03`, `SCR-PUB-02` → `SCR-BKG-01`), and adds a read-only crawler/share recipient landing journey (`Guest / Crawler → /share/* → CSR SPA`).
