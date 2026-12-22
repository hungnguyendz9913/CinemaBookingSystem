# Design

## Context

See [proposal.md](proposal.md) for problem statement, upstream traceability (`FR-01`, `FR-02`, `UC-06`, `BR-55`, `BR-56`, `BR-106`, `PUB-01`, `PUB-02`, `PUB-05`, `SCR-PUB-01`, `SCR-PUB-02`, `CHECKOUT-07`), and affected workspaces.

Currently on `main` (post PR `#56` `public-movie-discovery`):
- `services/core/src/repositories/public-discovery-repository.js` defines `buildShowtimeFilterClause`, `applyPublicShowtimeExistsFilter`, `buildActiveShowtimeBaseQuery`, `loadUpcomingShowtimesByMovieIds`, `listPublicMovies`, `listSuggestions`, and `listPublicShowtimes`.
- `loadUpcomingShowtimesByMovieIds` (`PUB-01`) and `listSuggestions`'s `showtimesQuery` (`PUB-02`) already require `s.scheduled_start > clock_timestamp()`, which excludes all past-day showtimes. However, `listPublicShowtimes` (`PUB-05`) and `applyPublicShowtimeExistsFilter` (`PUB-01`/`PUB-02` when showtime filters are active) omit any lower bound on `s.scheduled_start` when `date` is undefined.
- `services/core/src/db/seeds/03_venue_and_showtimes.js` and `services/core/tests/integration/public-discovery.test.js` use relative offsets (`now - 3h`, `now - 6h`, `now - 30m`, `now - 500ms`) for same-day `bookable: false` test fixtures, which cross `Asia/Ho_Chi_Minh` midnight when executed between `00:00` and `06:00` ICT.
- `apps/web/src/components/discovery/movie-discovery-card.jsx` uses undefined CSS token `border-[var(--border-strong)]` instead of `--border` defined in `apps/web/src/styles/globals.css` (`doc/design-system.md §3.1`).
- `apps/web/src/components/discovery/discovery-filter-bar.jsx` renders `<Input type="date" />` inside `DiscoveryFilterFields` (shared by desktop/tablet inline bar and Mobile Filter Sheet `Dialog`, across both `SCR-PUB-01` and `SCR-PUB-02`) without a `min` attribute.

## Goals / Non-Goals

**Goals:**
- Exclude showtimes prior to `00:00:00` today (`Asia/Ho_Chi_Minh`) from default `PUB-05` and filtered `PUB-01`/`PUB-02` movie existence checks when `date` is omitted, while preserving same-day `bookable: false` (`CHECKOUT-07`, `BR-56`), explicit `date` query behavior, and `M-01` unfiltered movie listing.
- Preserve SARGable PostgreSQL index usage (`PERF-01`/`PERF-06` via `idx_showtimes_status_start` and `idx_showtimes_movie_start`), single-source pure helpers (`AD-10`, `ARC-07`), and server-time authority (`AD-02`).
- Fix `MovieDiscoveryCard` (`--border`) and `DiscoveryFilterBar` (`min` today in `Asia/Ho_Chi_Minh`) without breaking URL `422` validation (`COMMON-06`) or SPA bundle budget (`<= 250 KB` gzip, `PERF-03`).
- Stabilize seed and integration fixtures across `Asia/Ho_Chi_Minh` midnight boundaries.

**Non-Goals:**
- Modifying `core_db` schema, adding migrations, or changing `cinemaDateQuerySchema` in `packages/shared` (which intentionally keeps `date` as a pure calendar-date validator so manual URL queries return `422` only on malformed/impossible dates).
- Modifying upstream `doc/` documents outside OpenSpec (`AGENTS.md`).

## Decisions

1. **D-01 — PostgreSQL `clock_timestamp()` ICT midnight lower bound evaluated once (`AD-02`, `PERF-01`):**
   - Evaluate `SELECT ((date_trunc('day', clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')) AT TIME ZONE 'Asia/Ho_Chi_Minh') AS start_of_today` (`START_OF_TODAY_ICT_SQL`) **once** via `fetchStartOfTodayIct()` in `createPublicDiscoveryRepository(db)` when a default today-onwards lower bound is needed (`!date`).
   - Bind that fixed `timestamptz` value as a standard parameter (`${showtimeAlias}.scheduled_start >= ?`) instead of inlining volatile `clock_timestamp()` directly into the `WHERE` predicate. Because PostgreSQL treats bound parameters as fixed constants for index range scans (`Index Cond`), `idx_showtimes_status_start` and `idx_showtimes_movie_start` (`202612190004_create_showtimes.js`) prune historical rows directly at index level, and `PUB-01`'s `countQuery` and `listQuery` share one consistent midnight boundary.
   - *Alternatives rejected:* Computing `startOfToday` in Node.js `new Date()` (violates `AD-02` server-time authority); inlining `clock_timestamp()` in `WHERE` (blocks `Index Cond` range pruning because `clock_timestamp()` is `VOLATILE`); using `CURRENT_TIMESTAMP` (`STABLE` freezes at transaction start and still evaluates separately across `countQuery` and `listQuery`).

2. **D-02 — Scoped `startOfTodayIct` option on repository query builders (`M-01`, `PUB-05`):**
   - Extend `buildShowtimeFilterClause(filters, showtimeAlias, clusterAlias, { startOfTodayIct })` and `buildActiveShowtimeBaseQuery(filters, { startOfTodayIct })` to accept an optional fixed `startOfTodayIct` boundary.
   - Pass `startOfTodayIct` (evaluated once when `!date`) ONLY in:
     - `listPublicShowtimes` (`PUB-05`), and
     - `existsShowtimeClause` passed to `applyPublicShowtimeExistsFilter` in `listPublicMovies` (`PUB-01`) and `listSuggestions` (`PUB-02`, when `hasShowtimeFilters && !date`).
   - Omit `startOfTodayIct` by default on `buildActiveShowtimeBaseQuery` so single-showtime public lookups (such as `/share/showtimes/:id` from `#62`) and explicit `date=YYYY-MM-DD` queries (`doc/api-design.md §11.1`) remain completely unaffected with zero extra DB round-trip.
   - *Alternative rejected:* Unconditionally adding `>= startOfTodayIct` inside `buildActiveShowtimeBaseQuery` — rejected because it would break single-showtime lookup reuse (`findPublicShowtimeById`) for past-day showtimes.

3. **D-03 — Pure `Asia/Ho_Chi_Minh` ISO date formatter in `packages/shared` (`AD-10`, `ARC-07`):**
   - Add `formatCinemaIsoDate(instant = new Date())` in `packages/shared/src/formatters/index.js` using `Intl.DateTimeFormat("en-GB", { timeZone: CINEMA_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" })` (reusing `parseCinemaInstant` and returning `YYYY-MM-DD`).
   - Use `formatCinemaIsoDate(new Date())` inside `DiscoveryFilterFields` in `apps/web/src/components/discovery/discovery-filter-bar.jsx` so `<Input type="date" min={minDate} />` applies uniformly across `SCR-PUB-01`, `SCR-PUB-02`, desktop inline bar, and mobile Filter Sheet `Dialog`, independent of client OS timezone.
   - *Alternative rejected:* `new Date().toISOString().slice(0, 10)` (UTC, wrong by 1 day between `00:00` and `07:00` ICT) or local `Date.getDate()` (breaks on non-ICT client/CI machines).

4. **D-04 — Design-system token alignment on `MovieDiscoveryCard` (`doc/design-system.md §3.1`):**
   - Replace `border-[var(--border-strong)]` with `border-[var(--border)]` in `apps/web/src/components/discovery/movie-discovery-card.jsx` so bookable showtime chips render `#64748b` consistently instead of falling back to `currentColor`.

5. **D-05 — ICT-midnight-safe demo seed & integration test fixtures:**
   - In `services/core/src/db/seeds/03_venue_and_showtimes.js`, keep same-day non-bookable demo showtimes (`DEMO_SHOWTIME_IDS[0]`, `[5]`, `[7]`) strictly `>= todayStartIct` (clamping `-3h`/`-30m`/`-6h` to `todayStartIct` when `now` is `00:00–06:00` ICT, with zero room overlap verified at `00:15`, `12:00`, `23:45` ICT in `demo-seeds.test.js`), and add a deterministic yesterday `completed` showtime for `DEMO_MOVIES[0]` (`ictInstant(now, -1, 15, 0)`) so E2E verifies past-day exclusion on Compose at any hour.
   - Similarly, clamp relative same-day `bookable: false` fixtures in `services/core/tests/integration/public-discovery.test.js` (`movies.noShow` and `b6MovieId`) to `>= startOfTodayICT` and add dedicated `23:59` yesterday ICT vs `00:01` today ICT boundary assertions.

## Test Strategy & QA Gate Mapping (`requirement.md §§5–7`, `system-architecture.md §10.3`)

| Layer | Isolation & Tooling | Covered Scenarios & Verification |
| --- | --- | --- |
| **Unit (`Vitest`)** | Zero DB/network (`packages/shared`, `services/core`) | `packages/shared/tests/discovery-schemas.test.js` (`formatCinemaIsoDate` ICT midnight boundary + invalid instant error); `services/core/tests/unit/demo-seeds.test.js` (same-day `>= todayStartIct` & yesterday seed invariants across `00:15`/`12:00`/`23:45` ICT + zero overlaps); `services/core/tests/unit/public-discovery.test.js` & `public-discovery-openapi.test.js`. |
| **Component (`Vitest + RTL`)** | Mocked router/fetch + fake timers in `apps/web` | `apps/web/tests/component/public-discovery.test.jsx` (`MovieDiscoveryCard` `border-[var(--border)]` without `--border-strong`; `DiscoveryFilterBar` `<input type="date" min>` in desktop & Mobile Filter Sheet around ICT midnight; URL `422` `COMMON-06` preserved); `apps/web/tests/component/public-movie-detail.test.jsx` (`SCR-PUB-02` `min` attribute, same-day `CHECKOUT-07` `Ngừng mở bán` + upcoming `Đặt vé`). |
| **Integration (`Vitest + Supertest`)** | `node scripts/isolated.js integration core` against isolated `core_db` | `services/core/tests/integration/public-discovery.test.js` (`PUB-05` default excludes yesterday `completed`/`started`/past `on_sale` while retaining same-day `bookable: false`; ICT `23:59` yesterday vs `00:01` today boundary; `PUB-01`/`PUB-02` filtered checks exclude yesterday-only movies; unfiltered `PUB-01` unchanged; `EXPLAIN ANALYZE` verifies `idx_showtimes_status_start`/`idx_showtimes_movie_start`); `migrations-and-seed.test.js`. |
| **End-to-End (`Playwright`)** | `e2e/tests/public-discovery.spec.js` on Compose | Verifies `<input type="date">` `min` equals today ICT on `/` and `/movies/:movieId`, yesterday showtime date absent on `SCR-PUB-02`, same-day `Ngừng mở bán` disabled button visible, and `bookable: true` navigation to `/showtimes/:id/seats`. |
| **Contract, Bundle & Coverage Gates** | Repo CLI & `isolated.js` | `check:openapi` (`redocly lint`), `node scripts/isolated.js coverage core` (`>= 60%` 4 metrics `QA-06`), `apps/web` `build` + `check:bundle` (`<= 250 KB` gzip, `0` secrets `PERF-03`), `lint`, `typecheck`, `audit:ci`. |
| **Omitted Layers** | `services/payment`, `services/notification` | Unchanged by public discovery; existing repo unit/tooling gates remain green. |

## Risks / Trade-offs

- **Seed count assertions in `migrations-and-seed.test.js` / `demo-seeds.test.js`** → Adding 1 yesterday showtime to `DEMO_SHOWTIME_IDS` preserves `DEMO_SHOWTIME_IDS.length` parity because both suites derive expectations from `DEMO_SHOWTIME_IDS` and `>= 25` public showtimes for `DEMO_MOVIES[0]`.
- **Midnight ICT clock edge during CI/E2E runs** → Clamping same-day `bookable: false` seed/integration fixtures to `[todayStartIct, now]` guarantees at least one same-day `bookable: false` showtime exists even at `00:01` ICT without overlapping future slots.
