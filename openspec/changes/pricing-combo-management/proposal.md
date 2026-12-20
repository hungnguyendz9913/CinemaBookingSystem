# Proposal

## Why

Issue #34 (`[DEV-01-03] Implement Pricing and Combo Management`, parent epic #27) requires administrative ticket price-table and concession combo configuration (`FR-13`, `UC-01`, `UC-18`, `BR-18`–`BR-24`, `BR-81`–`BR-84`, `BR-106`, `BR-108`) on top of the merged #20 Auth/RBAC baseline (PR #25) and #22 approved API contracts (PR #26). Without persisted `price_tables`, `holiday_dates`, `concession_combos`, deterministic server-side pricing resolution, equal-priority conflict detection, and the Admin management screens (`SCR-ADM-09`–`SCR-ADM-12`), downstream showtime seat pricing (`BKG-01`) and checkout quote locking (`BKG-03`–`BKG-06`, `#41`) cannot compute authoritative VND totals or enforce `BR-81`–`BR-84` / `BR-108`.

## What Changes

- Extend `packages/shared` (`AD-10`, pure ESM with `zod` only) with canonical catalog/pricing enums (`CatalogStatus`, `Format`, `DayType`, `TimeSlot`, `SeatType`, `PriceResolutionStatus`), pricing/combo error codes (`PRICE_TABLE_UNAVAILABLE`, `PRICE_TABLE_CONFLICT`, `COMBO_UNAVAILABLE`), shared `Intl` Vietnamese VND/date/time formatters (`UI-05`, `ARC-07`, `design-system.md §10`), and strict Zod 4 schemas matching `doc/api-design.md §§2, 5.3`.
- Add Core PostgreSQL 17 Knex migration `202612190007_create_pricing_and_combos.js` creating `price_tables`, `holiday_dates`, and `concession_combos` and attaching the deferred `seat_selections.price_table_id` foreign key after #52, strictly matching `doc/database-design.md §§1.4, 2.4, 2.5, 5.1, 6.1`, plus idempotent demo seed `03_pricing_and_combos.js` gated by `DEMO_SEED_ENABLED=true` outside production (`OPS-04`).
- Implement reusable server-side pricing resolution, `Asia/Ho_Chi_Minh` `dayType`/`timeSlot` evaluation (`DB-REV-01`), pairwise equal-priority overlap detection (`conflictingTableIds`), and `BR-23`/`BR-24`/`BR-81`–`BR-84`/`BR-108` booking quote helpers in `services/core/src/services/pricing-engine.js` and `pricing-service.js` so `#41` Checkout can reuse them directly without modifying historical locked snapshots.
- Implement the 8 Admin-only REST endpoints in `services/core` under `/api/v1` (`doc/api-design.md §5.3`, `Cache-Control: no-store`, `authenticate` + `authorize('admin')`):
  - `ADM-17` `GET /admin/price-tables` (filters, pagination, `priority DESC, name ASC, id ASC`, conflict warnings, optional `previewShowtimeId` resolution)
  - `ADM-18` `POST /admin/price-tables`
  - `ADM-19` `GET /admin/price-tables/{priceTableId}`
  - `ADM-20` `PATCH /admin/price-tables/{priceTableId}`
  - `ADM-21` `GET /admin/concession-combos` (search, `status`, pagination, `name ASC, id ASC`)
  - `ADM-22` `POST /admin/concession-combos`
  - `ADM-23` `GET /admin/concession-combos/{comboId}`
  - `ADM-24` `PATCH /admin/concession-combos/{comboId}` (including archive/restore via `status`)
- Update Core OpenAPI 3.1 (`services/core/src/openapi/spec.js`, regenerated `services/core/openapi.yaml` passing `@redocly/cli lint`) and `services/core/README.md` (`OPS-03`).
- Reuse the shared `components/ui/*` primitives (`DataTable`, `Pagination`, `Button`, `Select`, `Textarea`) verbatim from `main` alongside pricing-scoped responsive wrappers (`features/pricing/pricing-table.jsx`, `features/pricing/confirm-dialog.jsx`) and implement all 4 lazy-loaded Admin screens in `apps/web` (`sitemap.md §4`, `screen-specification.md §8`, `ui-states.md §§4, 11, 14`, `design-system.md`):
  - `SCR-ADM-09` (`/admin/prices`) — Pricing list, filters, pagination, `OPERATIONS-03` conflict warnings, and `previewShowtimeId` resolution preview reusing `ADM-01` and `OPS-01`
  - `SCR-ADM-10` (`/admin/prices/new`, `/admin/prices/:priceTableId/edit`) — Create/edit price table, criteria, integer VND inputs, conflict warnings, `BR-24`/`BR-84` snapshot notice, and post-save preview
  - `SCR-ADM-11` (`/admin/combos`) — Combo list, search, active/archived filter, pagination, preserved list context, and create/edit navigation (`Sửa` only; no inline archive/restore or hard delete)
  - `SCR-ADM-12` (`/admin/combos/new`, `/admin/combos/:comboId/edit`) — Create/edit combo, VND validation, archive confirmation dialog (`UI-02`, `BR-108`), restore action on saved combos, unknown-outcome protection (`COMMON-08`, `COMMON-13`), and snapshot-preservation notice
- Add multi-layer automated tests (`QA-01`–`QA-06`): Vitest unit tests (`>= 8` cases per module), Supertest + PostgreSQL integration & authorization tests for all 8 endpoints, React Testing Library component tests for forms, lists, `DataTable`, conflict/preview states, and Playwright E2E journeys for Admin pricing & combo flows.
- **Out of scope:** Customer concession selection (`SCR-BKG-02`, `BKG-03`), booking checkout/locking (`SCR-BKG-03`, `BKG-05`/`06`), payment processing (`SCR-BKG-04`), and implementing upstream dependency endpoints `ADM-01` (#32) or `OPS-01` (#36).

## Capabilities

### New Capabilities
- `ticket-pricing-management`: Admin CRUD (`ADM-17`–`ADM-20`), `DB-REV-01` `Asia/Ho_Chi_Minh` showtime criteria evaluation, deterministic highest-priority pricing resolution (`resolved`, `no_match`, `ambiguous`), pairwise equal-priority overlap detection (`conflictingTableIds`), reusable booking quote pricing logic, and `SCR-ADM-09`/`SCR-ADM-10` UI.
- `concession-combo-management`: Admin CRUD plus archive/restore lifecycle (`ADM-21`–`ADM-24`, `BR-106`, `BR-108`), integer VND validation, snapshot-preserving immutability guarantees (`BR-24`, `BR-84`), and `SCR-ADM-11`/`SCR-ADM-12` UI.

### Modified Capabilities
<!-- None: existing openspec/specs/ cover authentication, session, RBAC/shells, and verification emails; this change reuses those contracts without altering them. -->

## Impact

- **Workspaces & code:** `packages/shared`, `services/core`, `apps/web`, `e2e`. No changes to `services/notification`, `services/payment`, or upstream `doc/` files.
- **Database (`core_db`):** Adds `price_tables`, `holiday_dates`, and `concession_combos` tables (matching `database-design.md §§2.4, 6.1`) and idempotent demo seed `03_pricing_and_combos.js`. Does not create tables owned by `#32` (`screening_rooms`, `seat_maps`, `seat_map_versions`, `seats`) or `#36` (`showtimes`, `showtime_seats`).
- **Integration with `#32` & `#36`:** Backend `ADM-17` preview queries `showtimes JOIN screening_rooms` when those tables exist (and degrades cleanly to `404 RESOURCE_NOT_FOUND` on `42P01` if `#32`/`#36` migrations are not yet applied). Frontend `SCR-ADM-09`/`10` call approved `ADM-01` (`GET /api/v1/admin/cinema-clusters`) and `OPS-01` (`GET /api/v1/operations/showtimes`) with graceful non-blocking fallback if those routes return `404` prior to dependency merge.
- **Dependencies:** Zero new npm packages added; lockfile remains unchanged.
