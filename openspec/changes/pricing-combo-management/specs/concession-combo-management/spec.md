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

#### Scenario: An Admin cannot verify combo creation (COMMON-13)
- **WHEN** ADM-22 completes without a valid Combo response or its outcome is unknown
- **THEN** SCR-ADM-12 keeps the submitted values and prevents another POST, including after reopening the same browser profile when local storage is available
- **AND** an empty, ambiguous or incomplete ADM-21 scan leaves verification available without unlocking save
- **AND** one match links to the existing combo for inspection

#### Scenario: Keep unresolved creates separate from new work
- **WHEN** ADM-22 has an unknown outcome and a fresh ADM-21 scan finds one matching record
- **THEN** the Admin can inspect it, but reloading the tab still prevents a repeat submission
- **AND** even after empty scans the Admin can start a distinct create without clearing any unresolved submission, including when the distinct create succeeds

#### Scenario: Reject unverified detail responses
- **WHEN** ADM-24 has an unknown outcome and ADM-23 returns an incomplete record or a different UUID
- **THEN** the editor retains the entered values and blocks repeat writes until a valid detail response confirms the current state

#### Scenario: Preserve editor identity and protect pending values
- **WHEN** an Admin opens an editor through a mixed-case UUID
- **THEN** loading, editing and checking the saved record use the same canonical UUID
- **WHEN** a mutation is pending or the result remains unknown
- **THEN** the submitted values remain visible but cannot be edited until a definitive response or successful reconciliation
- **AND** starting a separate create unlocks a blank form without changing any unresolved submission

#### Scenario: Archive or restore while editing a combo (SCR-ADM-12)
- **WHEN** an Admin has unsaved edits and submits only a status change through ADM-24
- **THEN** the status request excludes the draft name, price and description
- **AND** a confirmed response or later valid ADM-23 reconciliation refreshes the status and untouched fields while retaining local edits that differ from the fresh record
- **AND** a failed check preserves the draft and blocks further writes until verified
- **AND** leaving with unsaved differences still requires confirmation and only explicit Save submits the edited fields

### Requirement: Unique booking combo selections

The reusable Core quote calculation SHALL follow BKG-05 (API design §6, ComboQuantity and CheckoutPatch) and BR-23/108. Each UUID denotes one combo regardless of letter case. The booking owner remains responsible for the checkout route, ownership and lock transaction.

#### Scenario: Mixed-case UUIDs identify the same active combo
- **WHEN** an active combo is requested once with a positive integer quantity using any UUID letter case
- **THEN** the quote returns one line with its canonical UUID and the server price multiplied by the requested quantity

#### Scenario: Repeated IDs are invalid even when removing a selection
- **WHEN** the same combo appears twice, including case variants or a zero quantity
- **THEN** Core rejects the input with 422 VALIDATION_ERROR before fetching combo rows or calculating a total

#### Scenario: Zero quantity removes a single valid selection
- **WHEN** a unique valid combo ID has quantity zero
- **THEN** that combo is omitted from the lookup and the quote
- **AND** a positive quantity for a missing or archived combo still results in 409 COMBO_UNAVAILABLE

### Requirement: Consistent Admin combo edits
Per `FR-13`, `UC-18`, `BR-106`, `BR-108`, `COMMON-08`–`10`, `COMMON-13`, `OPERATIONS-01`–`04`, and `doc/api-design.md §§2, 5.3`, `SCR-ADM-11`/`12` SHALL preserve unrelated edits, guard unresolved writes and dirty exits, and retain filters when recovering an invalid page.

#### Scenario: Concurrent edits and unresolved writes (#57)
- **WHEN** another Admin changes an unrelated field while the editor is dirty
- **THEN** the editor submits only intended changes after checking fresh details
- **AND** a competing change to the same field requires review before resubmission
- **WHEN** the editor reopens with a pending write in the same browser profile
- **THEN** missing or mismatched evidence keeps the action locked and a late response cannot retire a newer attempt

#### Scenario: Navigation and pagination after editing (#57)
- **WHEN** a dirty editor navigates back or forward to a previously saved entry
- **THEN** the Admin can cancel navigation or explicitly discard the draft
- **AND** opening the list for verification or following an uncertain create match also requires confirmation when dirty
- **WHEN** another tab has a pending write and the current editor verifies its result
- **THEN** the editor refreshes untouched fields and keeps unsaved local changes
- **AND** later saves still detect conflicting edits against the original values
- **WHEN** a filtered page no longer exists
- **THEN** the list moves to the last valid page while retaining search and filters

#### Scenario: Recover earlier tab attempts alongside browser-local creates (#57)
- **WHEN** the same Admin has pending creates in both legacy tab storage and local storage for this resource
- **THEN** the editor validates both sources, retains distinct attempts and blocks equivalent submissions after reopening
- **AND** the editor removes the legacy copy only after the merged attempts are persisted
- **AND** resolving one create leaves unrelated pending creates protected
