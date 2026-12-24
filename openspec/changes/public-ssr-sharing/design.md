# Design

## Context

See `proposal.md` — Why for motivation and upstream traceability (`ARC-01`, `SEC-04`, `SEC-08`, `ARC-07`, `AD-09`, `BR-56`, `BR-106`, `SCR-PUB-02`).

Current repository state relevant to this design:
- `apps/web/nginx.conf` already proxies `location ~ ^/(api|share|ws)(/|$)` to `http://core:4000`, so `/share/movies/:id` and `/share/showtimes/:id` work through the same-origin Compose entrypoint (`http://localhost:3000`) with zero Nginx changes.
- `services/core/Dockerfile` copies the full `services/core/` tree into the runtime image, so `services/core/src/views/share/` is packaged automatically.
- `services/core/src/config/env.js` already validates and freezes `APP_ORIGIN`, which serves as the authoritative origin for canonical URLs and `og:url`.
- `services/core/src/repositories/public-discovery-repository.js` already implements `findPublicMovieById(movieId)` and `buildActiveShowtimeBaseQuery` enforcing `BR-56` and `BR-106`; it lacks a single-showtime lookup (`findPublicShowtimeById`).
- `services/core/src/app.js` applies default `helmet()` (whose default CSP restricts `img-src` to `'self' data:`) to all non-`/docs` paths, which would block HTTPS Cloudinary poster images on SSR pages unless `/share` gets a dedicated CSP.
- `apps/web/src/pages/movie-detail-page.jsx` renders `SCR-PUB-02` with `Toast` (`apps/web/src/components/ui/toast.jsx`) and design tokens in `apps/web/src/styles/globals.css`.

## Goals / Non-Goals

**Goals:**
- Serve lightweight, read-only, zero-JS SSR HTML pages at `GET /share/movies/:id` and `GET /share/showtimes/:id` inside `services/core` using Express 5 + EJS with a shared layout and shared rendering/DTO pipeline (`AD-07`, `AD-09`).
- Reuse `public-discovery-repository.js` visibility rules (`BR-56`, `BR-106`), `packages/shared/formatters` (`Asia/Ho_Chi_Minh`), and strict `z.strictObject` DTO allowlists (`SEC-04`, `SEC-08`).
- Provide route-specific Open Graph tags, canonical URLs, XSS-safe escaping, strict CSP (`script-src 'none'`), stateless execution (never reading cookies/JWTs), and safe public caching (`200`) / `no-store` (`404`).
- Add accessible movie and showtime share buttons to `SCR-PUB-02` (`apps/web`) while preserving existing CSR behavior and keeping initial JS bundle `≤ 250 KB` gzip (`PERF-03`).
- Establish a reproducible CSR vs. SSR benchmark (`§10.2`) and document concrete `/share/movies/:id` and `/share/showtimes/:id` URL formats consistent with `AD-09`.

**Non-Goals:**
- Introducing Next.js, React Router SSR framework mode, or a fourth Express service (prohibited by `ARC-01`, `ARC-02`, `AD-09`).
- Adding interactive booking, authentication, or client-side hydration on `/share/*`.
- Creating new database tables or migrations (`core_db` already has all required catalog and showtime tables).
- Registering `/share/*` HTML routes in `/api/v1` OpenAPI 3.1 JSON contracts (OpenAPI documents REST/JSON endpoints; `/share/*` URL formats are documented in `doc/system-architecture.md` `AD-09` & `§3.3`).

## Decisions

### D-01: Shared MVC + EJS Renderer inside `services/core` (`AD-07`, `AD-09`)
- **Decision:** Add `ejs` (and `@types/ejs`) to `services/core`, configure a shared EJS layout (`src/views/share/layout.ejs`) with focused body partials (`partials/movie-body.ejs`, `partials/showtime-body.ejs`, `partials/not-found-body.ejs`), and structure the backend cleanly along the uniform MVC pipeline (`routes/public-share.js` → `controllers/public-share-controller.js` → `services/public-share-service.js` → `repositories/public-discovery-repository.js`).
- **Rationale:** Satisfies `AD-09` without adding a fourth service, shares all HTML head/OG/canonical/styling boilerplate across both page types, and keeps business logic testable in pure unit tests without DB or HTTP.
- **Alternatives considered:**
  - *Hand-built template literal HTML strings:* Harder to audit for accidental unescaped interpolation and less idiomatic than EJS required by Issue #62.
  - *Separate SSR microservice:* Violates `ARC-02` and `AD-09`.

### D-02: Strict Public DTO Allowlist & Shared URL Builders (`packages/shared`, `AD-10`, `SEC-04`, `SEC-08`)
- **Decision:** Define `shareIdParamSchema`, `publicMovieShareDtoSchema`, `publicShowtimeShareDtoSchema` (all `z.strictObject`), URL path builders (`buildMovieSharePath`, `buildShowtimeSharePath`, `buildMovieDetailPath`, `buildShowtimeSeatsPath`), and `sanitizePublicHttpsUrl` in `packages/shared`. `public-share-service.js` explicitly parses mapped rows through the strict DTO schemas before constructing the EJS view model.
- **Rationale:** Guarantees at runtime that no unallowlisted field (`email`, `password_hash`, `booking_code`, `seat_hold`, `is_active`, etc.) can ever reach the template, and ensures FE (`SCR-PUB-02`) and BE (`Core`) never drift on `/share/movies/:id`, `/share/showtimes/:id`, `/movies/:id`, or `/showtimes/:id/seats` paths.
- **Alternatives considered:** Duplicating path strings and ad-hoc object picking in `apps/web` and `services/core`. Rejected per `AD-10`.

### D-03: Dedicated `shareHelmet` CSP, Escaping, and Caching Policy (`SEC-04`, `SEC-08`, `§3.3`)
- **Decision:**
  - Mount a dedicated `shareHelmet` middleware in `services/core/src/app.js` for `req.path.startsWith("/share")` with CSP: `default-src 'none'`, `style-src 'unsafe-inline'`, `img-src 'self' https: data:`, `script-src 'none'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`, `frame-ancestors 'none'`.
  - Enforce `<%= ... %>` for every dynamic field in EJS templates (never `<%- ... %>` for data; `<%- include(bodyPartial) %>` only for static allowlisted partial paths).
  - Validate `posterUrl` via `sanitizePublicHttpsUrl` (`https:` only) so `javascript:` or `data:` URLs cannot be emitted in `<img src>` or `og:image`.
  - Never read `req.cookies`, `req.headers.authorization`, or user sessions in `/share/*`.
  - Return `Cache-Control: public, max-age=60, stale-while-revalidate=300` on `200 OK` and `Cache-Control: no-store` on `404` / error responses.
- **Rationale:** Defense-in-depth against XSS (`SEC-04`), safe external Cloudinary poster loading, zero PII leakage into public caches (`SEC-08`), and improved warm-load SSR performance for crawlers and repeat visitors.

### D-04: Uniform HTML `404` for Invalid, Missing, or Non-Public Share Targets (`BR-56`, `BR-106`, `SEC-08`)
- **Decision:** Validate `:id` with `shareIdParamSchema.safeParse`; on invalid UUID, missing record, archived movie, `draft` showtime, inactive room/cluster, or unknown `/share/*` subpath, render `not-found-body.ejs` with HTTP `404` (`Content-Type: text/html; charset=utf-8`, `Cache-Control: no-store`).
- **Rationale:** Browsers and social crawlers expect HTML `404` on web share routes rather than JSON `422` envelopes, and unifying all non-public/missing cases avoids leaking whether an ID exists as archived or draft.

### D-05: Eligibility-Aware Showtime Deep Links (`SCR-PUB-02`, `BR-56`)
- **Decision:** On `/share/showtimes/:id`, when `bookable === true`, render primary CTA "Chọn ghế & Đặt vé" → `/showtimes/:id/seats` and secondary link "Xem chi tiết phim" → `/movies/:movieId`. When `bookable === false`, render an unavailable badge ("Suất chiếu đã ngừng mở bán") and only link to `/movies/:movieId`.
- **Rationale:** Preserves `SCR-PUB-02` rule that unavailable showtimes cannot be used to bypass the booking eligibility guard while still giving recipients a direct path to other showtimes of the movie.

### D-06: Reusable `ShareButton` on `SCR-PUB-02` with Clipboard Fallback (`apps/web`)
- **Decision:** Extract a lightweight `apps/web/src/components/discovery/share-button.jsx` component (using `Share2` from `lucide-react`, `min-h-11 min-w-11` touch target, descriptive `aria-label`) integrated into `movie-detail-page.jsx` for both the movie header and each visible showtime item. On click, copy `${window.location.origin}${sharePath}` via `navigator.clipboard.writeText` and show `Toast`. If clipboard access fails or is unsupported, display an accessible fallback notice/copyable link state without throwing.
- **Rationale:** Minimal footprint on the existing CSR page, zero changes to existing discovery/filter/booking state, and accessible for keyboard/screen-reader users.

### D-07: Reproducible CSR vs. SSR Evaluation Methodology (`§10.2`)
- **Decision:** Run automated measurements against the production-like Docker Compose stack (`http://localhost:3000` via Nginx) using the seeded catalog/showtime dataset (`02_catalog.js`, `03_venue_and_showtimes.js`), comparing:
  - Movie pair: CSR `/movies/:movieId` vs. SSR `/share/movies/:movieId`
  - Showtime pair: CSR `/movies/:movieId` (and `/showtimes/:showtimeId/seats` context) vs. SSR `/share/showtimes/:showtimeId`
  Record hardware/runtime environment, exact seeded IDs, Cold (fresh uncached context) and Warm (primed cache) runs across `N = 5` repeated iterations (median + min/max) for TTFB/response timing, FCP, LCP, transferred JS bytes, and Lighthouse scores (Performance, Accessibility, Best Practices, SEO) in `doc/csr-ssr-evaluation.md`, and update `doc/system-architecture.md` (`AD-09`, `§3.3`, `§10.2`).

## Test Layer & QA Gate Mapping (`§10.3`)

| Scenario Group | Required Test Layer | Location & Isolation | QA Gate |
| --- | --- | --- | --- |
| Share UUID validation, strict DTO allowlist, URL builders, HTTPS poster sanitizer | Unit (Vitest, zero DB/network) | `packages/shared/tests/share-schemas.test.js` | `QA-01` (`≥ 8` cases), `lint`, `typecheck` |
| OG metadata generation, description truncation, `Asia/Ho_Chi_Minh` formatting, bookable vs. non-bookable deep links, DTO filtering | Unit (Vitest, zero DB/network) | `services/core/tests/unit/public-share.test.js` | `QA-01` (`≥ 8` cases), `QA-06` |
| `GET /share/movies/:id`, `GET /share/showtimes/:id`, `404` visibility/lifecycle rules, XSS escaping in HTML & OG attrs, statelessness (ignoring cookies/Bearer), CSP `script-src 'none'`, cache headers | Integration & Security (Vitest + Supertest on isolated `core_db` test DB) | `services/core/tests/integration/public-share.test.js` | `QA-02`, `SEC-04`, `SEC-08`, `QA-06` (`≥ 60%` lines/branches/functions/statements) |
| `SCR-PUB-02` movie share & showtime share buttons, `Toast` confirmation, clipboard failure fallback, no regression on filters/booking links | Component (Vitest + React Testing Library) | `apps/web/tests/component/public-movie-detail.test.jsx` | `QA-03`, `PERF-03` (`≤ 250 KB` gzip bundle check) |
| Share flow from `SCR-PUB-02`, opening `/share/movies/:id` & `/share/showtimes/:id` with `javaScriptEnabled: false`, OG tags, CSR deep-link navigation, `404` HTML | End-to-End (Playwright on Docker Compose stack via Nginx `/share`) | `e2e/tests/public-share.spec.js` | `QA-04` |
| CSR vs. SSR comparison (Cold/Warm, repeated runs, TTFB, FCP, LCP, JS size, Lighthouse) | Benchmark / Performance Evidence | `scripts/benchmark-csr-ssr.js` + `doc/csr-ssr-evaluation.md` | `ARC-01`, `§10.2` |

*Omitted layers:* Payment and Notification service test suites are unaffected because `/share/*` is strictly read-only inside `Core` with zero S2S calls (`AD-09`).

## Risks / Trade-offs

- **[Risk] Cached SSR showtime page (`max-age=60`) briefly showing `bookable` right after `scheduled_start`** → Mitigation: Short `60s` public TTL balances crawler/warm performance with freshness, and the CSR destination (`/showtimes/:id/seats`) plus Core seat-hold API enforce authoritative `clock_timestamp()` guards (`BR-56`, `AD-02`) so no expired showtime can ever be booked.
- **[Risk] Inline CSS in `layout.ejs` drifting from `apps/web/src/styles/globals.css`** → Mitigation: Mirror the exact CSS custom properties (`--background`, `--foreground`, `--primary`, `--card`, `--muted-foreground`, `--border-subtle`) from `globals.css` and keep the SSR layout minimal and token-driven.
- **[Risk] External Cloudinary poster URLs failing or timing out during headless Lighthouse/E2E runs in offline/dev environments** → Mitigation: Use `loading="eager"` with explicit `width`/`height` or `aspect-ratio: 2 / 3` container to prevent CLS, render clean CSS fallback when `posterUrl` is null, and document exact network/asset conditions in `doc/csr-ssr-evaluation.md`.
- **[Risk] Adding `ejs` to `services/core` affecting `pnpm audit` or Docker production install** → Mitigation: Install latest pinned `ejs` in `services/core/package.json`, verify `pnpm run audit:ci`, and verify Docker image build in Compose E2E.
