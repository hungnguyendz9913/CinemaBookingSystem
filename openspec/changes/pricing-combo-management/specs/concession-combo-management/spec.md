# concession-combo-management Specification

## Purpose

Provides Admin-only concession combo configuration (`ADM-21`–`ADM-24`, `SCR-ADM-11`, `SCR-ADM-12`), integer VND pricing validation, archive/restore lifecycle without hard deletion, and snapshot-preserving booking quote helpers (`FR-13`, `UC-01`, `UC-18`, `BR-18`–`BR-19`, `BR-21`–`BR-24`, `BR-84`, `BR-106`, `BR-108`).

## ADDED Requirements

### Requirement: Admin-only CRUD and archive/restore lifecycle for concession combos
Per `FR-13`, `BR-18`–`BR-24`, `BR-84`, `BR-106`, `BR-108`, `SEC-01`, `SEC-03`, `SEC-08`, and `doc/api-design.md §§2, 5.3`, `ADM-21`–`ADM-24` (`/api/v1/admin/concession-combos`) SHALL enforce Admin-only RBAC, `Cache-Control: no-store`, strict DTO allowlists, and archive/restore via `status` with no hard-delete endpoint.

#### Scenario: Non-admin callers are rejected
- **WHEN** an unauthenticated caller or a `customer`, `staff`, or `manager` requests any `ADM-21`–`ADM-24` endpoint
- **THEN** Core returns `401 AUTH_UNAUTHORIZED` or `403 AUTH_FORBIDDEN`

#### Scenario: Admin creates, retrieves, searches, and filters concession combos
- **WHEN** an Admin creates a combo via `ADM-22` (`POST /api/v1/admin/concession-combos`), fetches it via `ADM-23`, and lists via `ADM-21` (`GET /api/v1/admin/concession-combos`) with optional `q`, `status`, `page`, and `pageSize`
- **THEN** Core creates an `active` combo with `description: null` when omitted, returns `201 Created`, sorts list results by `name ASC, id ASC`, returns both active and archived combos when `status` is omitted, and filters strictly by `status` when supplied

#### Scenario: Admin archives and restores a combo without hard deleting or mutating historical snapshots
- **WHEN** an Admin updates a combo with `{ status: "archived" }` and later `{ status: "active" }` via `ADM-24` (`PATCH /api/v1/admin/concession-combos/{comboId}`), or updates `unitPriceVnd` or clears `description` via `{ description: null }`
- **THEN** Core updates `is_active` / fields atomically, returns `200 OK` with updated `Combo` DTO, retains the database row, prevents archived combos from fresh booking quote calculations (`COMBO_UNAVAILABLE`, `BR-108`), and preserves already-locked/confirmed price snapshots (`BR-24`, `BR-84`)

#### Scenario: Invalid combo payload, overflow price, blank description, unknown field, or empty PATCH fails with 422
- **WHEN** an Admin submits a negative or non-integer or `> 2147483647` `unitPriceVnd`, blank `name`, blank string `description` (instead of `null`), unknown field, unsupported list filter, or empty `{}` PATCH body
- **THEN** Core returns `422 VALIDATION_ERROR` with field-level `details`

#### Scenario: Missing combo returns 404 RESOURCE_NOT_FOUND
- **WHEN** an Admin requests `ADM-23` or `ADM-24` with an unknown UUID
- **THEN** Core returns `404 RESOURCE_NOT_FOUND`

### Requirement: Admin concession combo list and editor screens (`SCR-ADM-11`, `SCR-ADM-12`)
Per `FR-13`, `UC-18`, `SCR-ADM-11`, `SCR-ADM-12`, `OPERATIONS-01`–`04`, `COMMON-01`–`13`, `UI-01`–`06`, and `ARC-07`, `apps/web` SHALL provide `/admin/combos`, `/admin/combos/new`, and `/admin/combos/:comboId/edit` inside `OpsAdminShell` for authenticated Admins only.

#### Scenario: SCR-ADM-11 lists, searches, filters by active/archived status, paginates, and navigates to SCR-ADM-12
- **WHEN** an Admin opens `/admin/combos`
- **THEN** the screen fetches `ADM-21` via TanStack Query, displays combo name, optional description, `Intl.NumberFormat("vi-VN")` VND price, and active/archived badge with `Sửa` edit navigation only (no inline Archive, Restore, or Delete controls), distinguishes loading/empty/filtered-empty/error states, and preserves search/filter/page context when returning from `SCR-ADM-12`

#### Scenario: SCR-ADM-12 creates, edits, archives, and restores saved combos with snapshot protection and unknown-outcome guards
- **WHEN** an Admin opens `/admin/combos/new` or `/admin/combos/:comboId/edit`
- **THEN** the form displays labelled Vietnamese fields, live VND formatting, `BR-24`/`BR-84`/`BR-108` snapshot-preservation notice, inline client/server validation errors retaining user input, unsaved-changes leave confirmation (`COMMON-09`), unknown-outcome mutation locking and server reconciliation (`COMMON-08`, `COMMON-13`), and archive confirmation dialog / restore actions on saved combos only (absent on create)
