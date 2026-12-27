## 1. Contract & OpenSpec design (T-047-01)

- [x] 1.1 Document `OPS-12` (`GET /api/v1/operations/reports`) and `OPS-13` (`GET /api/v1/operations/reports/options`) in `doc/api-design.md` (§§1, 3, 5.8, 8, 11.12) and complete OpenSpec artifacts (`proposal.md`, `design.md`, `specs/business-reports-and-statistics/spec.md`, `tasks.md`). Verify consistency against `doc/system-architecture.md §6.5`, `doc/database-design.md §5.3`, and `BR-89`–`BR-90`, `BR-92`, `BR-94`–`BR-97`, `BR-106`.
- [ ] 1.2 Obtain team/reviewer approval of the `OPS-12` and `OPS-13` API contract changes in `doc/api-design.md` and OpenSpec (`hungnguyendz9913` / PR review) before implementation, as required by issue #47. Approval evidence is outstanding.

## 2. Shared schemas, pure reporting formulas, DB indexes & demo seed (T-047-01, T-047-02, T-047-03)

- [x] 2.1 RED — Add `packages/shared/tests/reporting.test.js` (`>= 8` unit cases covering `OPS-12`/`OPS-13` query/response schemas, invalid calendar dates, reversed ranges, unknown keys, `pageSize > 100`, weighted occupancy rounding, Couple 1-ticket/2-seat math, zero-capacity `null`, and `Asia/Ho_Chi_Minh` date helpers) and confirm failing test output before implementing `packages/shared/src/schemas/reporting.js` and `packages/shared/src/domain/reporting.js`.
- [x] 2.2 GREEN — Implement reporting schemas, contracts, and pure helpers in `packages/shared` and rerun `packages/shared/tests/reporting.test.js` to passing.
- [x] 2.3 REFACTOR — Verify exports, JSDoc types, and zero browser-unsafe imports in `packages/shared`; rerun `packages/shared` unit tests and `typecheck`.
- [x] 2.4 RED — Add migration, index, and seed idempotency assertions in `services/core/tests/integration/reporting-migration-and-seed.test.js` targeting `202612260003_add_reporting_indexes.js` and `05_demo_reporting_data.js`; confirm RED failure on isolated PostgreSQL 17 before adding the migration and seed.
- [x] 2.5 GREEN — Implement `202612260003_add_reporting_indexes.js` (with clean rollback) and idempotent `05_demo_reporting_data.js` (`DEMO_SEED_ENABLED` gated); verify migration collision check (`check-migrations.cjs`), fresh migrate, rollback, reapply, and double-seed pass on PostgreSQL 17.
- [x] 2.6 REFACTOR — Confirm demo seed preserves unrelated records and does not overwrite edited demo rows; rerun Core migration/seed integration tests.

## 3. Core reporting API, aggregation accuracy & OpenAPI 3.1 (T-047-02, T-047-03)

- [x] 3.1 RED — Add `services/core/tests/unit/reporting-service.test.js` (`>= 8` unit cases for scope enforcement, DTO normalization, weighted occupancy, refund attribution, pagination bounds, and OpenAPI schema parity) and `services/core/tests/integration/operations-reports.test.js` (role/401/403, Manager foreign `cinemaId` 404, 422 validation, `Asia/Ho_Chi_Minh` midnight boundaries, draft exclusion, gross/net/completed/pending refunds, reversal exclusion, Couple 1-ticket/2-seat occupancy, zero capacity `null` vs positive capacity `0`, archived references, grouping/pagination, and `EXPLAIN ANALYZE`). Confirm intended RED failures before implementing Core reporting modules.
- [x] 3.2 GREEN — Implement `reporting-repository.js`, `reporting-service.js`, `reporting-controller.js`, `routes/operations-reports.js`, mount in `app.js`, and register `OPS-12`/`OPS-13` in `services/core/src/openapi/spec.js` + regenerate `services/core/openapi.yaml`. Rerun unit, integration, and `redocly lint` checks to passing.
- [x] 3.3 REFACTOR — Review query plans (`EXPLAIN ANALYZE`), latency (`< 200 ms`), `Cache-Control: no-store`, log hygiene, and `services/core/README.md`; verify full Core unit + integration + `>= 60%` coverage gate across all four metrics.

## 4. Reporting UI (`SCR-OPS-07`) with lazy Recharts & Figma alignment (T-047-04)

- [x] 4.1 RED — Add `apps/web/tests/unit/reporting-helpers.test.js` (`>= 8` unit cases for URL filter parsing, date-range validation, default `Asia/Ho_Chi_Minh` period, occupancy/VND chart formatting, and stale-label handling) and `apps/web/tests/component/operations-reports.test.jsx` (Manager locked scope vs Admin enabled cluster filter, `REPORT-01` stale-label busy state, `REPORT-02` all `BR-94`–`BR-97` metrics + Couple note + tabs + pagination + accessible chart/table equivalence, `REPORT-03` `—` vs `0%`, `REPORT-04` inline reversed-date error + retryable server error without fabricating 0, foreign `cinemaId` 404 recovery, and logout cache clear). Confirm intended RED failures before implementing the UI.
- [x] 4.2 GREEN — Implement `apps/web/src/features/reports/` (API queries, helpers, filter bar, KPI summary cards, lazy `reports-chart.jsx` using `recharts`, accessible breakdown table, `REPORT-01`–`04` states) and wire `/operations/reports` in `apps/web/src/routes/router.jsx` (removing the placeholder). Rerun unit and component suites to passing.
- [x] 4.3 REFACTOR — Polish keyboard traversal, ARIA labels/live regions, responsive layouts (`1280px` / `768px` / `360px`), and `apps/web/README.md`; verify `eslint`, `typecheck`, `vite build`, and `check:bundle` (`<= 250 KB` gzip initial JS, separate lazy chart chunk, 0 secrets).

## 5. End-to-end verification, Figma comparison & release readiness

- [x] 5.1 Add `e2e/tests/operations-reports.spec.js` covering Manager scoped reporting, Admin system-wide reporting & cluster/movie/date filtering, invalid date range & empty states, Staff `403`/forbidden guard, and responsive `1280px` / `768px` / `360px` verification against Docker Compose.
- [x] 5.2 Run full workspace verification (`lint`, `typecheck`, `test:unit`, `test:integration`, per-service coverage gates, `check:openapi`, `build`, `check:bundle`, `audit:ci`, Playwright E2E on Compose) and capture live screenshots for side-by-side comparison against Figma `10-19746`, `10-22308`, `10-19908`, and `10-19992`.
- [x] 5.3 Record final requirement mapping, per-file `doc/` inventory, Figma comparison notes (including the missing Tablet `768px` frame on Figma Page 02), cross-PR merge impact (main including #84 and #85, plus #79, #88 and #89), and verification results.
- [ ] 5.4 Publish branch PR targeting `main`, pass all GitHub Actions CI workflows (`QA-07`), and address PR review from `hungnguyendz9913`.

## 6. Integration with the operational booking and check-in contracts

- [x] 6.1 RED — Reproduce early report retries, expired guidance, keyboard navigation, missing private headers, and inconsistent demo data in RTL, Core unit and migration tests.
- [x] 6.2 GREEN — Preserve the check-in identifiers, align the reporting contract and migration, enforce retry deadlines, and keep demo tickets valid without fabricated admissions. Verify that the history seed backfills the confirming payment and the completed refund is counted exactly once.
- [x] 6.3 REFACTOR — Check shared behavior, run the affected suites and verify the current main and check-in integration separately.

## 7. Report filter recovery and list performance

- [x] 7.1 RED — Reproduce missing or mismatched filter labels, stale refresh feedback, out-of-range pages and missing OPS-13 pagination. Assert both HTTP budgets on sample data.
- [x] 7.2 GREEN — Page both scoped option lists, retain active selections and reconcile report pages. Enforce PERF-01 and PERF-06.
- [x] 7.3 REFACTOR — Rebase onto `main` (`b20dbe2`), simplify duplicated helpers/KPIs/navigation, retain `COMMON-05` stale option warnings across any cached page (`1..k`) when subsequent pages load while keeping the stale notice strictly bound to the options cache GC lifecycle (clearing on fresh reload after eviction), stabilize the Admin component test, and verify the full suites (all local unit/component `1,515/1,515`, lint, typecheck, OpenAPI, OpenSpec strict, build, bundle `147.41/250 KB`, audit; isolated PostgreSQL 17 Core coverage `864/864` with live `PERF-06 < 200 ms`, Payment `44/44` & Notification `25/25` integration; full-system Playwright E2E `52/52` on Docker Compose; and refreshed UI screenshot comparison).

## 8. Interrupted option refresh (COMMON-05)

- [x] 8.1 RED — Extend the main component suite to interrupt a retry on page 3 after receiving an updated page 2. Returning from showtimes retained the original film but lost the stale warning. The uninterrupted control passed.
- [x] 8.2 GREEN — Bind the warning to the committed list. Both retry cases and the eviction regression pass in the 38 focused web tests.
- [x] 8.3 REFACTOR — Remove per-page notice bookkeeping. Verify 1,516 unit/component tests, 87 Linux tooling tests plus Azure Compose, infrastructure isolation, Core/Payment/Notification coverage (864/82/89 including integration), 52 Playwright journeys and the refund ledger check. Validate OpenSpec and compare the seven refreshed screenshots.
