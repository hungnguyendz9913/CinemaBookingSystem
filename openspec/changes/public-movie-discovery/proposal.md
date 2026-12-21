# Proposal

## Why

Issue #35 (Parent epic #28) requires implementing the public movie and showtime discovery storefront (`FR-01`, `FR-02`, `UC-06`, `UF-03`, `BR-55`, `BR-56`, `BR-99`, `BR-106`, `PUB-01`–`PUB-05`, `SCR-PUB-01`, `SCR-PUB-02`) on top of the merged authentication/RBAC/shell foundation (#20), approved API contracts (#22), venue schema/seed (#32), and movie catalog schema/search infrastructure (#33). Currently, `services/core` exposes no public discovery endpoints (`GET /movies`, `GET /movies/suggestions`, `GET /cinema-clusters`, `GET /movies/{movieId}`, `GET /showtimes`), and `apps/web` only renders a placeholder landing page at `/` without movie cards, autocomplete, combined showtime filters, `/movies/:movieId`, or the `/showtimes/:showtimeId/seats` booking entry route.

## What Changes

- **Shared discovery contracts, Zod schemas, and time-slot helpers (`packages/shared`):**
  - Add canonical `SHOWTIME_STATUSES`, `SHOWTIME_FORMATS`, `TIME_SLOTS`, and `DISCOVERY_SORT_OPTIONS` contracts.
  - Add strict Zod 4 DTO and query/param validation schemas (`cinemaOptionSchema`, `movieCardSchema`, `showtimeCardSchema`, `discoveryMovieSchema`, `movieDetailSchema`, `suggestionSchema`, plus `PUB-01`–`PUB-05` request schemas enforcing `pageSize <= 100`, `q` `1–100` chars or `2–100` chars for autocomplete, `limit` `1–10` default `8`, valid calendar `YYYY-MM-DD`, and unknown-key rejection).
  - Add pure `isShowtimeBookable` (`status === "on_sale"` and `now < scheduledStart` per `BR-56`), `resolveTimeSlotWindow` (`DB-REV-01` in `Asia/Ho_Chi_Minh`, including split midnight window for `late`), and cinema-local date/time formatters.
- **Core configuration, shared search helper, seed, and `PUB-01`–`PUB-05` APIs (`services/core`):**
  - Extract `escapeLikePattern` and `buildCatalogSearchParams` from `genre-service.js` into a shared `catalog-search.js` helper reused by catalog and public discovery.
  - Add `RATE_LIMIT_SUGGESTIONS_MAX` (default `30` req/min/IP) and a dedicated `suggestionsIpLimiter` returning `429 RATE_LIMIT_EXCEEDED` with `Retry-After` for `PUB-02`.
  - Add idempotent demo seed `03_venue_and_showtimes.js` (gated by `DEMO_SEED_ENABLED=true && NODE_ENV !== "production"`) covering active/archived rooms, seat-map versions, and `on_sale`/`started`/`completed`/`draft`/archived showtime scenarios so #35 develops and verifies independently of #36.
  - Implement MVC layers (`routes/public-discovery.js`, `public-discovery-controller.js`, `public-discovery-service.js`, `public-discovery-repository.js`) mounted under `/api/v1` with `Cache-Control: no-store`, strict DTO allowlists (`SEC-08`), zero-N+1 batched genres and `<= 3` `upcomingShowtimes` via window functions (`PERF-01`), `clock_timestamp()` cutoff evaluation, and OpenAPI 3.1 registration/lint parity.
- **Public discovery storefront (`apps/web`):**
  - Add a public HTTP client helper (`public-http.js`) without Bearer injection or `401` auto-refresh, plus `features/discovery/` API functions, TanStack Query hooks, URL search-param synchronization, and Vietnamese validation/rate-limit messages.
  - Extract reusable `PosterImage` (`aspect-[2/3]`, `loading="lazy"`, fallback) and build `DiscoverySearchAutocomplete` (ARIA combobox, debounce, `COMMON-11`), `DiscoveryFilterBar` (inline at `768`/`1280px`, Mobile Filter Sheet `Dialog` at `360px`), and `MovieDiscoveryCard`.
  - Replace the placeholder `/` homepage with `SCR-PUB-01` and add lazy routes for `SCR-PUB-02` (`/movies/:movieId`) and the `SCR-BKG-01` seat-selection entry placeholder (`/showtimes/:showtimeId/seats`, Guest/Customer only), preserving `SCR-PUB-01` filters on Back navigation, `COMMON-01..06`/`11`/`12`, `CHECKOUT-07`, and operational-role view-only boundaries.
- **End-to-end verification (`e2e`):**
  - Add Playwright user journey tests (`e2e/tests/public-discovery.spec.js`) on Compose covering Guest, Customer, and Staff/Admin discovery flows across `360px`, `768px`, and `1280px` viewports.
- **Out of scope for this change:**
  - Seat reservation/hold engine, `showtime_seats`, concession selection, checkout, and payment (`EPIC-04` / `SCR-BKG-01`–`07`), administrative showtime scheduling (`#36` / `OPS-01`–`06`), and optional LLM assistant (`EXT-03`).

## Capabilities

### New Capabilities
- `public-movie-discovery-api`: Public unauthenticated read APIs (`PUB-01`–`PUB-05`) under `/api/v1` for movie discovery, Vietnamese accent-insensitive search & rate-limited autocomplete, active cinema cluster options, movie details, and publicly visible showtime listings enforcing `BR-56` and `BR-106`.
- `public-storefront-screens`: Public responsive storefront screens `SCR-PUB-01` (`/`) and `SCR-PUB-02` (`/movies/:movieId`) with search autocomplete, URL-synced filters/sorting/pagination, `CHECKOUT-07` / `COMMON-*` UI states, role boundaries, and `SCR-BKG-01` seat-selection entry routing.

### Modified Capabilities
- None (existing finalized specs cover authentication, navigation shells, verification email delivery, and seat-map editor).

## Impact

- **Workspaces & files:** Updates `packages/shared`, `services/core`, `apps/web`, `e2e`, and `.env.example`.
- **Database (`core_db`):** No new migrations required (reads existing `movies`, `genres`, `movie_genres`, `cinema_clusters`, `screening_rooms`, `showtimes` from `#20`, `#32`, and `#33`); adds idempotent demo seed `services/core/src/db/seeds/03_venue_and_showtimes.js`.
- **Dependencies & upstream sync (`AGENTS.md`):** Develops independently of `#36` against approved contracts (`doc/api-design.md §4.1`, `§5.3`, `§11.1`) and seeded PostgreSQL data; upstream `doc/` files are not modified by this change, and team-approved clarifications (`M-01`–`M-08`) are documented in `design.md`. OpenSpec `docker-ci` (`#21`) still tracks PR required-checks enforcement (`4.3`–`4.5`).
