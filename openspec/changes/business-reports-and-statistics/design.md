# Design

## Context

This design implements [Issue #47](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/47) on base revision `8923470` (including #20, #21, #22, #36, #37, #38, #39, #42, #43, #44, #45, #46, #75 (PR #92), and #83 merged into `main`). Governing sources:

- `doc/requirement.md`: `FR-18`, `ARC-04`/`05`/`07`, `SEC-03`/`04`/`06`/`08`, `PERF-01`/`03`/`06`, `UI-01`–`06`, `QA-01`–`07`, `OPS-03`/`04`.
- `doc/business-rules.md`: `BR-89`–`BR-90`, `BR-92`, `BR-94`–`BR-97`, `BR-106`.
- `doc/actor-analysis.md`: Statistics and reporting matrix and cinema-level server enforcement (`Manager` assigned cluster only, `Admin` system-wide, `Staff`/`Customer` denied).
- `doc/system-architecture.md`: `§1.5 AVS-07`, `§4.2`–`§4.3`, `§5.2`, `§6.5`, `§7.1`–`§7.3`, `§8.4`, `§9.4`, `§10.3`, `§11` (`AD-01`, `AD-03`, `AD-07`, `AD-08`, `AD-10`).
- `doc/database-design.md`: `§2.4`–`§2.5`, `§5.1`, `§5.3` (Reporting sources & verification example), `§7 DB-REV-05`.
- `doc/screen-specification.md` (`SCR-OPS-07`), `doc/ui-states.md` (`REPORT-01`–`04`, `COMMON-*`, `AUTH-*`), `doc/ui-prototype.md` (`DEC-08`, Figma `10-19746`, `10-22308`, `10-19908`, `10-19992`), `doc/wireframes/ops-07-reports.svg`, `doc/design-system.md`.

## Goals / Non-Goals

- **Goals:** Accurate, auditable, fast Core-only report aggregations matching `BR-94`–`BR-97`; strict server-side role/cluster isolation without aggregate leaks; accessible Recharts + tabular presentation faithful to Figma visual tokens and `DEC-08` metric definitions; full OpenAPI 3.1 parity and TDD coverage.
- **Non-Goals:** Export (CSV/Excel/PDF), forecasting, cross-cluster Manager comparisons, or reads from `payment_db` / `notification_db`.

## Decisions

### 1. Reporting API Contracts (`OPS-12`, `OPS-13` — `doc/api-design.md §5.8`)

`OPS-10` and `OPS-11` are used by the merged #45 check-in contract on `main` (`§5.7`). Reporting uses `OPS-12` and `OPS-13` (`§5.8`) pending contract approval.

| ID | Method & Path (under `/api/v1`) | Access & Request | Success Response |
| --- | --- | --- | --- |
| `OPS-12` | `GET /operations/reports` | Manager or Admin. Query: required `dateFrom: Date`, `dateTo: Date`; optional `movieId: Id`, `cinemaId: Id`, `groupBy: enum(movie, cinema, date, cinema_movie)` (default `movie`), `page: integer` (default `1`), `pageSize: integer` (default `20`, max `100`). | `200 ReportResponse` with `Cache-Control: no-store` |
| `OPS-13` | `GET /operations/reports/options` | Manager or Admin. Query: optional `cinemaId: Id`, `q: string` (1–100 chars), `page: integer` (default `1`), `pageSize: integer` (default `20`, max `100`). | `200 ReportFilterOptions` (`cinemas` and `movies` paginated under `PERF-01`) with `Cache-Control: no-store` |

- **Exact `cinemaId` parameter & `404` out-of-scope policy (`system-architecture.md §6.5`, `AVS-07`, `BR-92`):** `cinemaId` identifies a `Cinema Cluster` via `screening_rooms.cinema_cluster_id`. For Manager, if `cinemaId` is omitted or equals `req.scope.cinemaClusterId`, Core scopes all queries to `req.scope.cinemaClusterId`; if `cinemaId` is any other valid UUID, Core returns `404 RESOURCE_NOT_FOUND` before querying source tables so existence of foreign clusters is never disclosed. For Admin, omitting `cinemaId` queries all clusters and supplying `cinemaId` filters to that cluster.
- **Validation (`SEC-04`, `SEC-06`, `api-design.md §2`):** Both endpoints use strict Zod schemas rejecting unknown query keys, invalid calendar dates (e.g., `2026-02-30`), reversed ranges (`dateTo < dateFrom`), non-UUID IDs, unsupported `groupBy` values, and out-of-range pagination (`page < 1` or `pageSize > 100`) with `422 VALIDATION_ERROR`.
- **Archived records & `OPS-13` movie scoping (`BR-106`, `BR-92`, `system-architecture.md §4.3`):** Historical showtimes belonging to archived clusters, rooms, or movies remain included in `OPS-12` aggregates and surfaced in `OPS-13` filter options (with `status: "active" | "archived"`) without weakening Manager scope. For Manager, `OPS-13` restricts `movies` strictly to movies with at least one qualifying (`on_sale`, `started`, `completed`) showtime in the Manager's assigned cluster (and returns `404 RESOURCE_NOT_FOUND` on a foreign `cinemaId`); for Admin, `OPS-13` returns all movies or restricts to movies with qualifying showtimes in `cinemaId` when supplied.

### 2. Consistent Snapshot Aggregation Strategy (`BR-94`–`BR-97`, `database-design.md §5.3`)

Core executes `OPS-12` inside a PostgreSQL `REPEATABLE READ READ ONLY` transaction so `totals` and paginated `breakdown` reflect one consistent MVCC snapshot even under concurrent bookings or refund completions.

1. **Scoped showtimes CTE (`scoped_showtimes`):**
   - Joins `showtimes s` → `screening_rooms sr` → `cinema_clusters cc` and `movies m`.
   - Filters `s.status IN ('on_sale', 'started', 'completed')` (excluding `draft`), inclusive local showtime date half-open interval `s.scheduled_start >= ((:dateFrom::date)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh') AND s.scheduled_start < (((:dateTo::date + INTERVAL '1 day'))::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')`, cluster scope (`sr.cinema_cluster_id = :effectiveCinemaId` when scoped/filtered), and optional `s.movie_id = :movieId`.
   - Keeping `s.scheduled_start` bare on the left-hand side lets PostgreSQL use `idx_showtimes_status_start` / reporting indexes cleanly.
2. **Three independent per-showtime CTEs (no cross-join row multiplication):**
   - `showtime_financials`: aggregates `bookings b` where `b.showtime_id IN (scoped_showtimes)` and `b.confirmed_at IS NOT NULL` (ever-confirmed bookings, keeping later cancellations in gross revenue and excluding `pending`/`expired` bookings). Left-joins the single confirming attempt `booking_payments bp ON bp.booking_id = b.id AND bp.payment_id = b.confirming_payment_id` (excluding unused-payment reversals `late_payment`, `duplicate_payment`, `amount_mismatch`).
     - `gross_revenue_vnd = SUM(b.total_amount_vnd)`
     - `completed_refunds_vnd = SUM(CASE WHEN b.status = 'cancelled' AND b.refund_status = 'completed' THEN COALESCE(bp.collected_amount_vnd, 0) ELSE 0 END)`
     - `pending_refunds_vnd = SUM(CASE WHEN b.status = 'cancelled' AND b.refund_status = 'required' THEN COALESCE(bp.collected_amount_vnd, 0) ELSE 0 END)`
     - `net_revenue_vnd = gross_revenue_vnd - completed_refunds_vnd`
   - `showtime_tickets`: counts `tickets t` where `t.showtime_id IN (scoped_showtimes)` and `t.status IN ('valid', 'checked_in')`. Because `uq_tickets_selection` enforces 1 ticket per `SeatSelection`, each Couple sale counts as 1 ticket and cancelled tickets count as 0 (`BR-96`).
   - `showtime_seat_counts`: counts `showtime_seats ss` where `ss.showtime_id IN (scoped_showtimes)` into `sellable_physical_seats = COUNT(*)` and `booked_physical_seats = COUNT(*) FILTER (WHERE ss.status = 'booked')`. Held seats count only toward capacity; a booked Couple pair has 2 `booked` rows; cancelled bookings release rows back to `available` (`BR-97`).
3. **Weighted occupancy & deterministic grouping:**
   - Combine the three per-showtime CTEs via `LEFT JOIN` on `scoped_showtimes.id`, then aggregate by `totals` and by the requested `groupBy` (`movie`, `cinema`, `date` via `to_char(s.scheduled_start AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD')`, or `cinema_movie`).
   - Compute `occupancyPercent` **after** summing `bookedPhysicalSeats` and `sellablePhysicalSeats`: return `null` when `sellablePhysicalSeats === 0`; otherwise `Math.round((bookedPhysicalSeats * 10000) / sellablePhysicalSeats) / 100` (at most 2 decimal places; `0` when `booked === 0 && sellable > 0`).
   - Deterministic sorting with stable tie-breakers (`date ASC` for `date`; `net_revenue_vnd DESC, gross_revenue_vnd DESC, sort_label ASC, sort_key ASC` for `movie`, `cinema`, `cinema_movie`).

### 3. Database Indexes & Demo Seed (`DB-REV-05`, `PERF-01`, `OPS-04`)

- **Migration `202612260003_add_reporting_indexes.js`:** Adds targeted reporting indexes:
  - `idx_bookings_confirmed_showtime_refund` on `bookings (showtime_id, status, refund_status) WHERE confirmed_at IS NOT NULL`
  - `idx_tickets_showtime_net_sales` on `tickets (showtime_id) WHERE status IN ('valid', 'checked_in')`
  - `idx_showtime_seats_showtime_booked` on `showtime_seats (showtime_id) WHERE status = 'booked'`
  - Clean reversible `down()` dropping only these three indexes without touching any domain data.
- **Existing history seed `04_demo_customer_bookings.js`:** Backfill missing confirming attempts for unchanged demo payment IDs, amounts, statuses and refund states. This preserves the verified refund amount in §5.3 of `doc/database-design.md` when customer history and reporting fixtures coexist. Preserve existing attempts on rerun.
- **Seed `05_demo_reporting_data.js`:** Gated by `DEMO_SEED_ENABLED === "true" && NODE_ENV !== "production"`, fully idempotent without overwriting edited records, anchored relative to current `Asia/Ho_Chi_Minh` dates (matching `03_venue_and_showtimes.js`). Resolves the canonical demo Admin strictly by fixed UUID `aaaa4444-4444-4444-8444-444444444444` (fallback `email = 'admin@cinema.local'`, `role_code = 'admin'`) and seeds all 6 demo reporting bookings as Guest bookings (`user_id: null`) so earlier/unrelated user rows and `customer@cinema.local`'s booking history (`#37`/PR `#85`) are never modified. Seed valid or cancelled tickets only. Check-in audit data belongs to #45. Seed deterministic multi-cluster showtime seat layouts (Regular, VIP, Couple) and bookings across `Cinema Quận 1` and `Cinema Thủ Đức` covering confirmed Regular/VIP/Couple + concessions, cancelled + completed refund, cancelled + pending refund, expired + reversed unused payment, zero-booking positive-capacity showtime, and excluded `draft` showtime.

### 4. Frontend `SCR-OPS-07` & Figma + `DEC-08` Alignment

- **Route & Chunk Isolation (`system-architecture.md §7.3`, `PERF-03`):** Replace `OpsReportsRoute` placeholder in `apps/web/src/routes/router.jsx` with a lazy-loaded `BusinessReportsPage`, which dynamically imports `ReportsChartSection` (`recharts`) in its own split chunk so the initial SPA entry bundle stays well under 250 KB gzip.
- **Visual Alignment with Figma (`10-19746`, `10-22308`, `10-19908`, `10-19992`) + `DEC-08` Deltas (`ui-prototype.md §7`):**
  - Manager header: `"Báo cáo thống kê — <Tên cụm rạp>"`, single-row desktop filter card (`Từ ngày`, `Đến ngày`, `Phim`, locked `Cụm rạp` with lock icon `"<Tên cụm rạp> (Phạm vi Manager)"`, red `Áp dụng` + outlined `Đặt lại`).
  - Admin header: `"Báo cáo thống kê — Toàn hệ thống"`, 2-row desktop filter card (`Từ ngày`, `Đến ngày`, enabled `Cụm rạp`, `Phim`; right-aligned `Đặt lại` and red `Áp dụng` with icons).
  - Light-blue scope & metric-definition info banner displaying applied cluster scope, inclusive `DD/MM/YYYY – DD/MM/YYYY` (`Asia/Ho_Chi_Minh`) period, included showtime statuses, `BR-95` revenue/refund formula, `BR-96` 1 Couple = 1 ticket, and `BR-97` 1 Couple = 2 physical seats / `—` at zero capacity.
  - KPI cards matching Figma white card + top-right muted icon styling: primary row (`Doanh thu thuần` in red `#B91C1C`, `Số vé đã bán`, `Tỷ lệ lấp đầy` showing `—` at zero capacity or `0%` at zero bookings with positive capacity) + approved `BR-95` breakdown row (`Doanh thu gộp`, `Hoàn tiền đã hoàn tất`, `Hoàn tiền chờ xử lý`).
  - Dimension tabs: Manager (`Theo phim`, `Theo ngày chiếu` — no cross-cluster comparison per Issue #47 Out of Scope); Admin (`Cụm rạp & phim` matching Figma `10-22308`, `Theo phim`, `Theo cụm rạp`, `Theo ngày chiếu`).
  - Lazy Recharts vertical bar chart (Cinema Red `#B91C1C` rounded bars, dashed horizontal grid, formatted VND Y-axis + unit label, accessible tooltips and sr-only/visible textual summary) paired with an equivalent accessible paginated `<table>` (`UI-04`) showing all approved metrics (net tickets, gross VND, completed refunds, pending refunds, net VND, booked/sellable physical seats, occupancy).
  - `REPORT-01`–`REPORT-04` and `COMMON-03`/`05`/`11` states: stale-labelled busy overlay retaining previous cluster, movie, and period labels during filter recalculation (`REPORT-01`), ready view (`REPORT-02`), distinct zero-capacity empty card (`REPORT-03`, Figma `10-19908` layout with `—` occupancy) vs. zero-sales positive-capacity `0%` view, inline date-range validation errors, `OPS-13` paginated on-demand filter loading with refreshing cue (`COMMON-03`) and persistent stale-options warning whenever refreshing any cached page (`1..k`) fails even if subsequent uncached pages load, tied to the first page of the committed list. Appending pages and cancelling a partial refresh preserve that list and its warning. Only a committed full refresh or a fresh load after eviction replaces it (`COMMON-05`), lowercase UUID normalization with visible fallback `<option>` for active URL selections when options fail or are not yet paged, automatic out-of-range page reconciliation without inverted pagination counts, red `OPS-12` service-error card with `Thử lại` (`REPORT-04`, Figma `10-19992`, never substituting `0` for failures), session-scoped `429 Retry-After` deadlines across filters, tabs and pages with fresh guidance at expiry (`COMMON-11`), and Browser Back/Forward URL-to-form draft synchronization.
  - Responsive layouts verified at `1280px` (persistent sidebar, full grid), `768px` (collapsible drawer via `OpsAdminShell`, 2-column KPIs, contained horizontal scroll for wide tables per `ops-07-reports.svg` — noting Figma Page 02 lacks a Tablet `SCR-OPS-07` frame), and supplemental `360px` compact stacked view.

## Risks / Trade-offs

- **Recharts bundle weight:** Mitigated by keeping `recharts` exclusively inside the lazy-loaded `reports-chart.jsx` chunk and verifying `apps/web` `check:bundle` (`<= 250 KB` gzip initial JS).
- **Large date ranges:** Mitigated by bare indexed `scheduled_start` range predicates, partial reporting indexes, server-side pagination (`pageSize <= 100`), and PostgreSQL `statement_timeout = 5s`.
- **Recharts rendering in jsdom (RTL):** Wrap chart container with deterministic sizing fallback in test/non-layout environments while still verifying real Recharts SVG / accessible summary & table equivalence in RTL and full browser rendering in Playwright.

## Migration Plan

1. Apply `202612260003_add_reporting_indexes.js` after `202612260002_create_oauth_tables.js` from merged PR #92 on `main`.
2. Verify clean `migrate:down` of `202612260003`, re-apply via `migrate:latest`, and run `05_demo_reporting_data.js` twice consecutively in isolated PostgreSQL 17.
3. Verify `EXPLAIN ANALYZE` on `OPS-12` queries against seeded multi-cluster data.

## Verification

| Layer | Scope & Evidence |
| --- | --- |
| Unit (`Vitest`) | `>= 8` cases each for `packages/shared` reporting schemas & occupancy/date helpers, `services/core` report calculation/DTO/OpenAPI contract parity, and `apps/web` report filter/URL/display helpers (`QA-01`). |
| Component (`RTL`) | `SCR-OPS-07` Manager & Admin views, locked vs enabled cinema filter, `REPORT-01` (retaining old filter labels while recalculating), `REPORT-02` (BR-94–97 metrics, Couple note, dimension tabs, pagination), `REPORT-03` (`—` at zero capacity vs `0%` at positive capacity), `REPORT-04` (invalid date range, 404 out-of-scope, 500 error without fabricating 0), keyboard accessibility, and logout cache clear (`QA-03`). |
| Integration (`Vitest` + `Supertest` + PostgreSQL 17) | `OPS-12` and `OPS-13` success/error paths (`401`, `403`, `404` Manager foreign `cinemaId`, `422` reversed/invalid dates/unknown keys/`pageSize > 100`), exact `BR-94`–`BR-97` fixtures (Asia/Ho_Chi_Minh midnight boundaries, draft excluded, gross/net/completed/pending refunds, reversals excluded, Couple = 1 ticket & 2 physical seats, zero capacity `null`, positive capacity 0 bookings `0`, archived references retained), migration rollback/reapply, seed idempotency, `EXPLAIN ANALYZE`, and Core coverage `>= 60%` across all 4 metrics (`QA-02`, `QA-06`). |
| Contract & Build | `openapi:generate`, `redocly lint`, `eslint`, `tsc`, `vite build`, `check:bundle` (`<= 250 KB` gzip, 0 secrets), `audit:ci` (`QA-05`, `QA-07`, `PERF-03`). |
| E2E & Visual (`Playwright` on Docker Compose) | Manager & Admin reporting journeys on Compose (filters, grouping, pagination, Staff 403 block, responsive `1280px` / `768px` / `360px` screenshots compared side-by-side against Figma `10-19746`, `10-22308`, `10-19908`, `10-19992`) (`QA-04`, `UI-03`, `UI-04`). |
