# Design

## Context

This change implements Issue #34 (`[DEV-01-03] Implement Pricing and Combo Management`, parent epic #27) on top of the merged #20 Auth/RBAC baseline (PR #25) and #22 approved API contracts (PR #26). Upstream `doc/` files (`doc/api-design.md §5.3`, `doc/database-design.md §§2.4, 5.1, 6.1`, `doc/business-rules.md §§4, 11`, `doc/screen-specification.md §8`, `doc/ui-states.md §§4, 11, 14`, `doc/design-system.md`) remain unchanged sources of truth.

Upstream dependencies `#32` (`ADM-01` cinema clusters, `screening_rooms`, `seat_maps`) and `#36` (`OPS-01` showtimes, `showtimes`) are being developed in parallel. Per Issue #34 §§7 & 10, this change develops strictly against approved contracts and seed data without duplicating `ADM-01`/`OPS-01` or creating database tables owned by `#32`/`#36`.

## Goals / Non-Goals

**Goals:**
- Deliver all 8 approved Core Admin endpoints (`ADM-17`–`ADM-24`) with exact `camelCase` DTOs, `Cache-Control: no-store`, strict Zod 4 validation, and Admin-only RBAC (`authenticate` + `authorize('admin')`).
- Deliver pure, reusable pricing resolution, conflict detection, and booking quote calculation (`DB-REV-01`, `BR-18`–`BR-24`, `BR-81`–`BR-84`, `BR-108`) ready for `#41` Checkout integration.
- Deliver Knex migrations (`price_tables`, `holiday_dates`, `concession_combos`) and idempotent demo seeds (`03_pricing_and_combos.js`) strictly matching `doc/database-design.md §2.4`.
- Deliver all 4 Admin screens (`SCR-ADM-09`–`SCR-ADM-12`) reusing shared `components/ui/*` primitives (`DataTable`, `Pagination`, `Button`, `Select`, `Textarea`) verbatim from `main` plus pricing-scoped wrappers (`features/pricing/pricing-table.jsx`, `features/pricing/confirm-dialog.jsx`) keeping initial SPA JS bundle `<= 250 KB` gzip (`PERF-03`).
- Maintain `>= 60%` Core coverage (`QA-06`), `>= 8` unit cases per module (`QA-01`), valid Redocly OpenAPI 3.1 (`OPS-03`), and clean lint/typecheck/audit gates.

**Non-Goals:**
- Implementing `ADM-01` (`#32`), `OPS-01` (`#36`), Customer concession selection (`BKG-03`), or checkout locking (`BKG-05`/`06`).
- Creating tables owned by `#32` or `#36` (`screening_rooms`, `movies`, `showtimes`) in Core migrations (avoiding migration collision when branches merge).
- Hard-delete endpoints or inventory/stock tracking (`BR-106`, `wireframes/adm-09-10-11-12-pricing-combos.svg`).

## Decisions

### 1. Shared Contracts, Formatters & Strict Zod 4 Schemas (`packages/shared`, `AD-10`, `UI-05`, `ARC-07`)
- Keep `packages/shared` dependency-free beyond `zod@4.6.7`.
- Add frozen constants (`CATALOG_STATUSES`, `SCREENING_FORMATS`, `DAY_TYPES`, `TIME_SLOTS`, `SEAT_TYPES`, `PRICE_RESOLUTION_STATUSES`, `INT32_BOUNDS`) and extend `ERROR_CODES` with `PRICE_TABLE_UNAVAILABLE`, `PRICE_TABLE_CONFLICT`, `COMBO_UNAVAILABLE` (`doc/api-design.md §2`).
- Add `Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 })` (`formatVnd`), `Asia/Ho_Chi_Minh` date/time formatters (`formatDateVn`, `formatTimeVn`, `formatDateTimeVn`), and strict calendar date validator (`isValidCalendarDate`) rejecting impossible dates (`2026-02-30`).
- Use `z.strictObject(...)` on every write and query schema so unknown write fields and unsupported query params (`sort`, unknown filters) deterministically return `422 VALIDATION_ERROR`.
- Express 5 safety: store parsed query/params on `req.validatedQuery` / `req.validatedParams` in `validateQuery` / `validateParams` middlewares rather than mutating Express 5's getter-only `req.query`.

### 2. Database Schema & Timezone-Safe Date Handling (`database-design.md §§2.4, 5.1, 6.1`)
- Migration `202612190005_create_pricing_and_combos.js` creates `price_tables`, `holiday_dates`, and `concession_combos` with exact column names, types, `ON DELETE RESTRICT` FKs, `CHECK` constraints (`regular/vip/couple/unit_price >= 0`, enum checks, `valid_from <= valid_to`), and filter/sort indexes (`PERF-01`).
- SQL queries serialize PostgreSQL `DATE` columns via `to_char(valid_from, 'YYYY-MM-DD')` / `to_char(valid_to, 'YYYY-MM-DD')` and `to_char(holiday_date, 'YYYY-MM-DD')` to eliminate `node-postgres` local-timezone `Date` shift bugs across container/OS timezones.
- Idempotent seed `03_pricing_and_combos.js` runs only when `DEMO_SEED_ENABLED=true && NODE_ENV !== 'production'` (`OPS-04`), inserts conflict-free Vietnamese sample price tables (priorities `0, 10, 15, 20, 30`), Vietnam holiday dates, and active + archived concession combos using `ON CONFLICT ... DO NOTHING` so subsequent seed reruns preserve Admin edits to seeded demo records.

### 3. Pricing Resolution, Conflict Detection & Booking Interface (`services/core`)
- **`Asia/Ho_Chi_Minh` context (`DB-REV-01`):** `deriveShowtimePricingContext(scheduledStart, holidayDateSet)` uses `Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", hourCycle: "h23", ... })` so midnight is strictly `00`, holiday precedence is `holiday > weekend (ISO 6,7) > weekday`, and half-open windows are `morning [05:00,12:00)`, `afternoon [12:00,17:00)`, `evening [17:00,22:00)`, `late [22:00,24:00) ∪ [00:00,05:00)` using actual local calendar date after midnight.
- **Resolution (`BR-81`–`BR-83`):** Evaluates all persisted active tables independently of list filters/pagination. Returns `{ status: "no_match", tableIds: [] }` on 0 matches, `{ status: "resolved", tableIds: [winner.id], prices }` on 1 highest-priority match, and `{ status: "ambiguous", tableIds: [...] }` sorted by `priority DESC, name ASC, id ASC` on ties — never silently choosing lowest/first price.
- **Pairwise conflict detection:** Two distinct active tables conflict iff they have equal `priority` AND non-empty intersection across all 6 dimensions (`cinemaClusterId`, `format`, `dayType`, `timeSlot`, inclusive `[validFrom, validTo]` where `null` is unbounded). Inactive tables have `conflictingTableIds: []` and never conflict with active tables. Computed against all persisted active tables regardless of list pagination/filters.
- **Reusable booking quote interface (`BR-20`, `BR-22`–`BR-24`, `BR-84`, `BR-108`):** `calculateBookingPriceQuote` resolves ticket pricing (throwing `AppError` `409 PRICE_TABLE_UNAVAILABLE` / `PRICE_TABLE_CONFLICT`), validates requested combos are active (identifying `unavailableComboIds` / throwing `409 COMBO_UNAVAILABLE`), calculates integer VND subtotals and totals with safe integer bounds, and returns frozen snapshots so later admin edits never alter locked/confirmed bookings.
- **Showtime lookup boundary with `#32`/`#36`:** `findShowtimeForPricing` queries `showtimes INNER JOIN screening_rooms` in `core_db`, catches PostgreSQL `42P01` (`undefined_table`) safely as `null` (`404 RESOURCE_NOT_FOUND`) when `#32`/`#36` migrations are absent, and accepts an injectable lookup for isolated tests.

### 4. Frontend Screens, Shared Primitives & Graceful Dependency Reuse (`apps/web`)
- Routes `/admin/prices`, `/admin/prices/new`, `/admin/prices/:priceTableId/edit`, `/admin/combos`, `/admin/combos/new`, `/admin/combos/:comboId/edit` are lazy-loaded under `/admin` (`RequireAuth(ADMIN)` + `OpsAdminShell`) to preserve `<= 250 KB` gzip initial bundle (`PERF-03`).
- `SCR-ADM-09` & `SCR-ADM-10` call approved `ADM-01` (`GET /api/v1/admin/cinema-clusters`) and `OPS-01` (`GET /api/v1/operations/showtimes`) via `useAuthSession().authorizedRequest`. If either dependency endpoint returns `404` before `#32`/`#36` merge, the UI displays a clear Vietnamese note and falls back gracefully (global/UUID input for cluster and manual UUID input for preview showtime) without breaking CRUD flows.
- `SCR-ADM-11` focuses on listing, searching, filtering by status, paginating, preserving list context, and navigating to create/edit (`SCR-ADM-12`) with zero inline archive/restore or hard-delete controls (`BR-106`, `doc/screen-specification.md`). `SCR-ADM-12` is the sole UI location for archiving (via accessible `features/pricing/confirm-dialog.jsx` with focus trap, Escape close, and explicit `BR-108` snapshot-preservation explanation) and restoring saved combos, enforcing `COMMON-08`, `COMMON-09`, and `COMMON-13`.

## Test Strategy & QA Gate Mapping (`requirement.md §§5–7`, `system-architecture.md §10.3`)

| Layer | Tooling & Isolation | Covered Scenarios & Gates |
| --- | --- | --- |
| **Unit (`Vitest`)** | Zero DB/network in `packages/shared` & `services/core` | `>= 8` cases/module (`QA-01`): shared contracts/formatters/Zod pricing & combo schemas; `pricing-engine` (`Asia/Ho_Chi_Minh` DST/midnight/holiday/weekend/weekday/slot cutoffs, priority resolution, `no_match`, `ambiguous`, pairwise conflict overlap & boundary dates, inactive exclusions, reusable booking quote & snapshot immutability, archived combo rejection, overflow guard). |
| **Component (`Vitest + RTL`)** | Mocked `authorizedRequest` in `apps/web` | `PricingTable` & `ConfirmDialog` (`features/pricing/`) tests (`QA-03`); `SCR-ADM-09` (list/filter/pagination/loading/empty/error, `OPERATIONS-03` conflict badge & alert, `OPS-01` + `ADM-17` preview `resolved`/`no_match`/`ambiguous`); `SCR-ADM-10` (create/edit validation, reversed dates, server `422` details, conflict warnings, snapshot notice, unsaved guard); `SCR-ADM-11` (list/search/active-archived filter/pagination/context preservation, `Sửa` only, no inline Archive/Restore/Delete controls); `SCR-ADM-12` (create/edit validation, archive confirmation/cancel, restore, `COMMON-08`/`09`/`13` guards & server reconciliation, `404` recovery). |
| **Integration & Security (`Vitest + Supertest`)** | `node scripts/isolated.js integration core` against isolated `core_db` | Migration & double-seed idempotency + DB `CHECK`/`FK` constraints (`price_tables`, `holiday_dates`, `concession_combos`); all 8 endpoints `ADM-17`–`ADM-24` success & error paths (`200`/`201`, `400`, `401`, `403`, `404`, `422`), `Cache-Control: no-store`, SQL injection safe search `q`, preview resolution (`resolved`/`no_match`/`ambiguous`/`404`) with real `screening_rooms`/`showtimes` lookup and `42P01` fallback, OpenAPI parity & `>= 60%` coverage (`QA-02`, `QA-06`). |
| **End-to-End (`Playwright`)** | `pnpm run test:e2e` on Docker Compose | Admin signs in (`SCR-AUTH-01`) → creates/edits/filters price tables (`SCR-ADM-09`/`10`), observes equal-priority conflict warning, resolves by updating priority → creates/edits/archives/restores concession combo (`SCR-ADM-11`/`12`) at `1280px` & `768px` with zero horizontal overflow (`UI-03`). |
| **Contract, Bundle & Audit** | Workspace CI gates | `pnpm run lint`, `pnpm run typecheck`, `pnpm --filter ./services/core run check:openapi`, `pnpm --filter ./apps/web run build && check:bundle`, `pnpm run audit:ci`. |
| **Omitted Layer Note** | `services/notification` & `services/payment` | Unchanged by Issue #34; no notification or payment behavior is modified. |

## Risks / Trade-offs

- **Docker daemon availability in local environment:** Isolated PostgreSQL integration, coverage, and Playwright E2E scripts (`scripts/isolated.js`) require a running Docker daemon. If Docker Desktop is stopped during execution, unit/component/lint/typecheck/build/OpenAPI/bundle checks run locally while Docker-dependent gates must be explicitly reported as blocked per `openspec/config.yaml`.
- **Parallel migration coordination (`#32`, `#36`):** Only `price_tables`, `holiday_dates`, and `concession_combos` are created in our migration to avoid schema conflicts with `#32` (`screening_rooms`) and `#36` (`showtimes`).
