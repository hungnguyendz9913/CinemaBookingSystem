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
- Migration `202612190007_create_pricing_and_combos.js` creates `price_tables`, `holiday_dates`, and `concession_combos` with exact column names, types, `ON DELETE RESTRICT` FKs, `CHECK` constraints (`regular/vip/couple/unit_price >= 0`, enum checks, `valid_from <= valid_to`), and filter/sort indexes (`PERF-01`).
- After #52 creates the booking tables, the pricing migration adds the nullable FK from `seat_selections.price_table_id` to `price_tables.id` with `ON DELETE RESTRICT` (database design §§1.4 and 2.5). Rollback locks seat selections within the migration transaction and rejects any non-null price reference with SQLSTATE 23503 before dropping the constraint or tables. The operator must preserve historical references. The migration never clears them. When no references remain, rollback preserves booking rows and snapshot amounts.
- ADM-18 and ADM-20 validate references, write the row, read conflicts and construct the response DTO in one Knex transaction. A warning read failure rolls back the write. A response lost after commit still requires COMMON-13 reconciliation.
- SCR-ADM-10 and SCR-ADM-12 validate successful mutation responses against the shared PriceTable and Combo schemas. Missing or truncated bodies, network errors, timeouts and HTTP 5xx keep the attempt unresolved under COMMON-13. Each editor saves its validated create form in per-Admin browser local storage when available. It falls back to in-memory protection when storage is unavailable. A fresh ADM-17 or ADM-21 scan can identify a candidate for inspection, but cannot attribute it to this request. Zero matches can precede a late commit. Zero or multiple matches, inconsistent pages and failed reads keep submission blocked and allow another check. Neither ADM-18 nor ADM-22 has an approved idempotency key. This guard cannot enforce exactly-once execution across independent clients.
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

### Integration verification with #52 and #55

The E2E container shares the Web network namespace and reaches Nginx at `http://localhost:3000`. Chromium can use the Secure guest checkout cookie specified in API design §6. Mailpit keeps its Compose service URL. The application environment matrix and the existing #52 rate limits stay unchanged. This test setup introduces no client-accessible credentials. The older root README used `web` while Compose used `cinema-web`. The current E2E instructions use the actual loopback URL.

### Recovery in the Admin editors (`COMMON-08`, `COMMON-13`, `SEC-01`, `SEC-02`, `AD-06`)

A matching list row can predate a create request. An empty scan can race a commit. Neither result proves delivery. Before POST, both editors save the validated form in browser local storage by Admin (`user.id`) and resource. An unavailable storage backend falls back to memory for this page lifetime. Each editor validates legacy tab forms and browser-local attempts independently. The merge prefers the latest browser-local values and deduplicates equivalent submissions with the same comparison used before POST. After the combined list is persisted, the editor removes the legacy tab copy. Failed writes retain that copy and switch reads for that key to the in-memory fallback so definitive removals cannot be resurrected by stale storage entries. Only a definitive response removes the corresponding attempt. A fresh form permits a distinct submission and checks all unresolved submissions using the same normalized comparison as reconciliation. No credentials, tokens, or customer PII are written to browser storage (`SEC-01`, `SEC-02`, `AD-06`), and keying by `user.id` ensures one account never reads another user's cached attempts (`doc/ui-states.md §3`). Trade-off: because `ADM-18` and `ADM-22` define no server `Idempotency-Key` (`doc/api-design.md §5.3`), pending non-PII admin draft entries are intentionally retained across sign-out in the same browser profile until resolved rather than cleared with TanStack Query cache (`doc/sitemap.md §2`). Cleared or blocked storage, another device and another profile cannot share this protection.

The web API adapter validates detail GET and PATCH results against the shared DTO and requested UUID before returning data to the cache or editor. A malformed or unrelated response cannot authorize a form reset. A valid refresh synchronizes the current record without attributing a concurrent change to the original request.

### Preview results beyond the current page (`#57`, `doc/api-design.md §5.3`, `BR-81`–`BR-83`, `SCR-ADM-09`/`10`)

The preview uses a separate `ADM-17` request from the filtered list. Resolution considers all active rules (`DB-REV-01`). Only items in that same preview response supply names, priorities and amounts. When a resolved or ambiguous ID is outside the returned page, the editor link uses the ID without borrowing fields from the list. This preserves the approved `doc/api-design.md §§2, 5.3` contract and the existing 100-item `pageSize` limit.

### Concurrent editing and recovery (`#57`, `COMMON-08`–`COMMON-10`, `COMMON-13`, `OPERATIONS-01`–`04`, `AD-02`, `doc/database-design.md §5.1`)

Compare parsed form values against the clean baseline and a fresh detail GET (`ADM-19`/`ADM-23`) before PATCH (`ADM-20`/`ADM-24`). Only intended changes are sent. Criteria remain a single atomic replacement (`doc/api-design.md §5.3`). If a changed field diverged (`COMMON-10`), keep the draft and offer the latest record for review. This detects changes visible at the read. The approved contract has no conditional write header, so another edit to the same field between GET and PATCH remains possible. History entries grant no lasting permission to leave a dirty form (`COMMON-09`).

Before PATCH, retain the intended fields under the Admin, resource and record ID, ignoring malformed storage entries. A verified matching detail read can unlock that record and refresh list and preview caches without firing an unsolicited detail GET on uncertain errors. A mismatching or failed read leaves the outcome unresolved (`COMMON-13`). Attempt tokens prevent late responses (including archive and restore errors) from clearing a newer attempt, replacing its cache entry or overwriting current UI feedback. These browser tokens are never credentials or API idempotency keys (`SEC-01`, `SEC-02`). Filtered lists replace an invalid page with the last available page without dropping filters (`OPERATIONS-01`, `doc/screen-specification.md §8`).

Admin price writes (`ADM-18`, `ADM-20`) acquire a PostgreSQL `SHARE ROW EXCLUSIVE` lock on `price_tables` before reading or writing (`AD-02`, `doc/database-design.md §5.1`). This serializes rare configuration changes without blocking ordinary pricing reads (`SELECT` / `#41` checkout) and stays acyclic with checkout lock order (`showtimes` -> `price_tables`). `ADM-17` uses one read-only `REPEATABLE READ` transaction for the showtime, page, count, active rules and holiday dates, executing those queries sequentially on the single client connection to avoid concurrent-query warnings on `pg`. The booking resolver and snapshot contracts (`BR-24`, `BR-84`, `BR-108`) are unchanged.

### Editor identity and field interaction

SCR-ADM-10 and SCR-ADM-12 normalize route and response UUIDs before synchronizing the form. Cluster UUID comparison also ignores case for earlier session entries. A different UUID is still a different record. This does not change API validation or PostgreSQL storage.

During a write or an unknown outcome, text and date fields are read-only so focus and inspection remain available. Selects, the checkbox and the manual cluster control are disabled. Recovery controls remain outside this lock. This prevents an unsubmitted edit from being lost when starting another record or refreshing authoritative state (COMMON-08, COMMON-09, COMMON-13 and OPERATIONS-04).

### Draft safety during verification (`#57`, `COMMON-08`, `COMMON-09`, `COMMON-10`, `COMMON-13`, `OPERATIONS-04`)

Only the redirect after a confirmed create can bypass the dirty form guard. Checking the list or inspecting a candidate match follows normal navigation. Cancelling that navigation must not start an editor detail read. When another tab owns an unresolved PATCH, verifying it does not confirm this editor's draft. Reapply dirty values that still differ from the server and refresh clean fields. Keep original values for conflict detection, including the original complete criteria group when any criterion is retained.

### Combo status changes with a draft

The SCR-ADM-12 archive and restore actions submit only status. On a confirmed ADM-24 result or a valid ADM-23 recovery, the editor sets the latest server record as the React Hook Form baseline. It reapplies only dirty fields that still differ. This keeps concurrent updates to untouched fields, clears obsolete dirty flags and preserves the COMMON-09 navigation guard. Content saves continue to use the complete authoritative response (COMMON-08). A failed verification leaves the submitted action locked (COMMON-13). Draft preservation applies to the mounted form.

Figma frame 10-21841 shows the name, VND amount, preview, historical price notice and Cancel/Save actions. The optional description follows the combo DTO, and the saved-record actions follow screen-specification.md SCR-ADM-12. The recovery message explains when edits remain unsaved. No new dialog or page layout is required.

### UUID identity in Core booking quotes

API design lines 42, 506–507 and 583–586 define UUIDs, checkout quantities, uniqueness and removal. The database enforces one selection per booking and combo (database design line 862). Both the service and standalone engine validate selections with the shared UUID schema before using IDs. Lowercase comparison prevents duplicate spellings from becoming separate lines. Uniqueness is checked before removing zero quantities. The service passes only positive canonical IDs to the repository. The engine also protects direct callers. Cluster matching and table conflict checks use UUID value equality and retain null wildcards.

This change adds no endpoint, migration or UI behavior. The pricing helper supplies validated quote lines for #41. It does not mutate booking snapshots or change the #55 reservation flow.
