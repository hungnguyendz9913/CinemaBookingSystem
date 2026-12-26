# Proposal

## Why

Managers and Admins need accurate, role-scoped business reports for revenue, ticket sales, and physical-seat occupancy under `FR-18`, `UC-23`, and [Issue #47](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/47) (parent epic #31). Approved rules `BR-89`–`BR-90`, `BR-94`–`BR-97`, `BR-106`, and `DEC-08` define inclusive `Asia/Ho_Chi_Minh` local showtime date filtering, gross versus net VND revenue, completed versus pending cancellation refunds, net ticket sales (1 Couple unit = 1 ticket), and weighted physical-seat occupancy (1 Couple unit = 2 physical seats; zero capacity returns `null` and renders `—`, never `0%` or `NaN`).

## What Changes

- Extend `doc/api-design.md` with Core reporting operations `OPS-12` (`GET /api/v1/operations/reports`) and `OPS-13` (`GET /api/v1/operations/reports/options`) aligned with `doc/system-architecture.md §6.5` (`T-047-01`).
- Add shared Zod 4 query/response schemas and pure reporting helpers (weighted occupancy, metric formatting, `Asia/Ho_Chi_Minh` date-range helpers) in `packages/shared`.
- Add Core reporting indexes (`202612260003_add_reporting_indexes.js`, `DB-REV-05`, `PERF-01`) and an idempotent local/test demo reporting seed (`05_demo_reporting_data.js`, `OPS-04`).
- Implement Core reporting repository, service, controller, routes, and OpenAPI 3.1 registration reading strictly from `core_db` (`showtimes`, `screening_rooms`, `cinema_clusters`, `movies`, `bookings`, `booking_payments`, `tickets`, `showtime_seats`) in a single consistent snapshot (`T-047-02`, `T-047-03`).
- Replace the placeholder `/operations/reports` route with `SCR-OPS-07` in `apps/web` featuring lazy-loaded Recharts visualizations (`PERF-03`, `system-architecture.md §7.3`), accessible equivalent data tables (`UI-04`), Manager/Admin scope separation, `DEC-08` metric definitions over the Figma `SCR-OPS-07` design baseline, and all `REPORT-01`–`REPORT-04` states (`T-047-04`).

## Capabilities

### New Capabilities

- `business-reports-and-statistics` covers Core scoped report aggregation (`OPS-12`), authorized report filter options (`OPS-13`), reporting database indexes/seeds, and the responsive `SCR-OPS-07` reporting screen.

### Modified Capabilities

- None. Existing showtime, booking, checkout, payment, ticket, and authentication contracts remain unchanged.

## Impact

- **Core (`services/core`)** owns browser authorization, Manager single-cluster enforcement (`404` on foreign `cinemaId`), consistent multi-branch SQL aggregation over `core_db`, OpenAPI 3.1 generation, reporting indexes, and demo seed data. No cross-service DB queries (`ARC-04`, `AD-01`, `AD-03`).
- **Shared (`packages/shared`)** exports browser-safe reporting schemas, group-by contracts, and pure occupancy/date helpers (`AD-10`).
- **Web (`apps/web`)** adds `recharts` isolated into a dedicated dynamic route/chart chunk so the initial JS bundle stays within the 250 KB gzip limit (`PERF-03`, `QAS-04`), and updates `SCR-OPS-07` inside `OpsAdminShell`.
- **Out of Scope:** Report export (CSV/PDF/Excel), forecasting, cross-cluster Manager comparisons, and analytics outside `BR-94`–`BR-97`.
