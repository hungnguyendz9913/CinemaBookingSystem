# Proposal

## Why

Following Public Movie Discovery (`#35` / PR `#56`), `PUB-05` (`GET /api/v1/showtimes`) and filtered `PUB-01`/`PUB-02` movie checks (`applyPublicShowtimeExistsFilter`) have no lower calendar-date bound when the `date` query parameter is omitted. As a result, completed, started, or past `on_sale` showtimes from prior calendar days appear at the top of `SCR-PUB-02` schedules and still match discovery filters (`cinemaClusterId`, `format`, `timeSlot`) on `SCR-PUB-01`, while `MovieDiscoveryCard` references an undefined `--border-strong` CSS variable and `DiscoveryFilterBar` lacks an `Asia/Ho_Chi_Minh` `min` today date on its date picker.

## What Changes

- **Shared cinema-local calendar date helper (`packages/shared`):**
  - Add a pure formatter helper (`formatCinemaIsoDate`) returning `YYYY-MM-DD` in `Asia/Ho_Chi_Minh` (`ARC-07`) so frontend date inputs enforce today's cinema-local minimum date independently of client OS timezone.
- **Core discovery lower-date-bound filtering & ICT-safe demo/test fixtures (`services/core`):**
  - Restrict default `listPublicShowtimes` (`PUB-05`, when `date` is omitted) and `applyPublicShowtimeExistsFilter` (`PUB-01` and `PUB-02` movie filter checks, when `date` is omitted) to `s.scheduled_start >= <00:00 today in Asia/Ho_Chi_Minh>` derived from PostgreSQL `clock_timestamp()` (`AD-02`), while preserving same-day `bookable: false` showtimes (`BR-56`, `CHECKOUT-07`), explicit `date` query semantics, and unfiltered `PUB-01` movie listing (`M-01`).
  - Evaluate the database-derived ICT midnight boundary once per query (`fetchStartOfTodayIct`) and pass it via `{ startOfTodayIct }` to `buildShowtimeFilterClause` / `buildActiveShowtimeBaseQuery` (`s.scheduled_start >= ?`) so PostgreSQL performs `Index Cond` range pruning while single-showtime lookups or explicit `date` queries remain unaffected; update `services/core/src/openapi/spec.js` / `services/core/openapi.yaml` descriptions, and harden `03_venue_and_showtimes.js` (`.onConflict().ignore()` + ICT-safe anchors) plus discovery integration fixtures against `Asia/Ho_Chi_Minh` midnight rollover.
- **Storefront UI polish & date-picker guard (`apps/web`, `e2e`):**
  - Replace undefined `border-[var(--border-strong)]` in `apps/web/src/components/discovery/movie-discovery-card.jsx` with design-system token `border-[var(--border)]` (`doc/design-system.md §3.1`, `globals.css`).
  - Enforce `min` set to today's `Asia/Ho_Chi_Minh` calendar date (`YYYY-MM-DD`) on `<Input type="date">` in `apps/web/src/components/discovery/discovery-filter-bar.jsx` (shared across `SCR-PUB-01` and `SCR-PUB-02`, desktop inline bar and Mobile Filter Sheet `Dialog`), preserving `422` validation feedback (`COMMON-06`) for manual invalid URL query parameters.
  - Extend unit, RTL component, Core integration, and Playwright Compose E2E tests covering ICT midnight boundaries, today's `CHECKOUT-07` (`Ngừng mở bán`) showtimes, and yesterday showtime exclusion.
- **Out of scope:**
  - Any DDL schema migrations, changes to `cinemaDateQuerySchema` URL `422` validation rules, changes to `BR-56` / `BR-106` business policies, or SSR `/share/*` route changes.

## Capabilities

### New Capabilities
- `public-discovery-today-boundary`: Enforces the `Asia/Ho_Chi_Minh` today-onwards lower date bound for default `PUB-05` and filtered `PUB-01`/`PUB-02` public discovery queries while keeping same-day `bookable: false` showtimes (`CHECKOUT-07`), enforcing `min` today on the `SCR-PUB-01`/`SCR-PUB-02` date picker, and aligning `MovieDiscoveryCard` border tokens with the design system (`FR-01`, `FR-02`, `UC-06`, `BR-55`, `BR-56`, `BR-106`).

### Modified Capabilities
- None in `openspec/specs/` (`public-movie-discovery-api` and `public-storefront-screens` remain unarchived in `openspec/changes/public-movie-discovery/`).

## Impact

- **Workspaces & files:** Updates `packages/shared`, `services/core`, `apps/web`, `e2e`, and `openspec/changes/hide-past-showtimes/`.
- **Database (`core_db`):** No schema migrations; updates demo seed timing invariants in `services/core/src/db/seeds/03_venue_and_showtimes.js` and keeps existing PostgreSQL indexes (`idx_showtimes_status_start`, `idx_showtimes_movie_start`) utilized.
- **Upstream & OpenSpec consistency (`AGENTS.md`):** Preserves `doc/api-design.md` (`PUB-01`, `PUB-02`, `PUB-05`, `DB-REV-01`), `doc/business-rules.md` (`BR-55`, `BR-56`, `BR-106`), `doc/design-system.md` (`--border`), and `doc/screen-specification.md` (`SCR-PUB-01`, `SCR-PUB-02`), clarifying `M-01` (`openspec/changes/public-movie-discovery/`) with the today-onwards default lower date bound without altering upstream `doc/` files.
