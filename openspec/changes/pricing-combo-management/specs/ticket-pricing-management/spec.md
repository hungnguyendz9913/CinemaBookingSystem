# ticket-pricing-management Specification

## Purpose

Provides Admin-only ticket price-table management (`ADM-17`–`ADM-20`, `SCR-ADM-09`, `SCR-ADM-10`), `DB-REV-01` `Asia/Ho_Chi_Minh` criteria evaluation, equal-priority conflict detection, server-authoritative pricing resolution preview, and reusable server-side booking pricing logic (`FR-13`, `UC-01`, `UC-18`, `BR-18`–`BR-20`, `BR-23`–`BR-24`, `BR-81`–`BR-84`).

## ADDED Requirements

### Requirement: Admin-only authorization and strict contract validation for ticket price tables
Per `FR-13`, `SEC-01`, `SEC-03`, `SEC-04`, `SEC-08`, and `doc/api-design.md §§2, 5.3`, `ADM-17`–`ADM-20` (`/api/v1/admin/price-tables`) SHALL require an authenticated, active `admin` Bearer JWT, emit `Cache-Control: no-store`, enforce JSON write contracts, reject unknown fields or empty PATCH payloads, and validate int32 VND prices, priorities, dates, and cluster references.

#### Scenario: Non-admin or unauthenticated callers are rejected
- **WHEN** an unauthenticated caller or an authenticated `customer`, `staff`, or `manager` requests any `ADM-17`–`ADM-20` route
- **THEN** Core rejects unauthenticated requests with `401 AUTH_UNAUTHORIZED` and non-admin roles with `403 AUTH_FORBIDDEN` without reading or mutating pricing data

#### Scenario: Valid price table is created and retrieved with allowlisted DTO fields
- **WHEN** an Admin submits a valid `PriceTableWrite` payload to `ADM-18` (`POST /api/v1/admin/price-tables`) and fetches it via `ADM-19` (`GET /api/v1/admin/price-tables/{priceTableId}`)
- **THEN** Core persists the row in `price_tables`, returns `201 Created` (then `200 OK`) with `Cache-Control: no-store` and exact `PriceTable` fields (`id`, `name`, `criteria`, `priority`, `regularPriceVnd`, `vipPriceVnd`, `couplePriceVnd`, `active`, `conflictingTableIds`)

#### Scenario: Invalid criteria, reversed dates, unknown cluster, overflow VND, or empty PATCH fail with 422
- **WHEN** an Admin submits a reversed `validFrom > validTo`, nonexistent `criteria.cinemaClusterId`, negative or `> 2147483647` VND price, float price, unknown body field, unsupported list filter (`sort`), or empty `{}` PATCH body
- **THEN** Core returns `422 VALIDATION_ERROR` with field-level `details` and leaves stored data unchanged

#### Scenario: Updating price table via PATCH preserves omitted fields and replaces criteria atomically
- **WHEN** an Admin sends a partial update such as `{ priority: 20 }` or a full `criteria` replacement to `ADM-20` (`PATCH /api/v1/admin/price-tables/{priceTableId}`)
- **THEN** Core updates only supplied top-level fields (replacing `criteria` as a whole when provided), returns `200 OK` with recomputed `conflictingTableIds`, and leaves any historical locked/confirmed booking snapshots untouched (`BR-24`, `BR-84`)

#### Scenario: Missing price table returns 404 RESOURCE_NOT_FOUND
- **WHEN** an Admin requests `ADM-19` or `ADM-20` with an unknown UUID
- **THEN** Core returns `404 RESOURCE_NOT_FOUND`

### Requirement: Deterministic pricing resolution and equal-priority conflict detection
Per `BR-20`, `BR-81`–`BR-83`, `DB-REV-01`, and `doc/api-design.md §5.3`, Core SHALL evaluate showtimes in `Asia/Ho_Chi_Minh` (`holiday > weekend > weekday`, standard time slots), resolve highest-priority active tables independently of list filters into `resolved`, `no_match`, or `ambiguous`, and report pairwise equal-priority overlapping tables in `conflictingTableIds`.

#### Scenario: Unique highest-priority active table resolves showtime pricing
- **WHEN** multiple active price tables match a showtime with different priorities (e.g., global default priority `0` and holiday evening priority `30`)
- **THEN** the pricing engine and `ADM-17?previewShowtimeId={id}` return `resolution: { status: "resolved", tableIds: [<highest-id>] }` and the reusable booking pricing interface supplies the winning integer VND Regular, VIP, and Couple (per pair) unit prices

#### Scenario: Zero matching active price tables yields no_match
- **WHEN** no persisted active price table matches a showtime's cluster, format, day type, time slot, and inclusive validity dates
- **THEN** `ADM-17?previewShowtimeId={id}` returns `resolution: { status: "no_match", tableIds: [] }` and the reusable booking pricing interface rejects checkout with `PRICE_TABLE_UNAVAILABLE` (`BR-82`)

#### Scenario: Multiple highest-priority active matches yield ambiguous without silent tie-breaking
- **WHEN** two or more persisted active price tables match a showtime with the same highest priority
- **THEN** `ADM-17?previewShowtimeId={id}` returns `resolution: { status: "ambiguous", tableIds: [<id1>, <id2>] }` in stable order (`priority DESC, name ASC, id ASC`), both tables list each other in `conflictingTableIds`, and the reusable booking pricing interface rejects checkout with `PRICE_TABLE_CONFLICT` (`BR-83`)

#### Scenario: Equal-priority overlapping criteria produce warnings and priority adjustment clears them
- **WHEN** an Admin creates a second active price table with equal priority and intersecting criteria (`ADM-18`) and then raises its priority or deactivates it (`ADM-20`)
- **THEN** `ADM-18` returns `201 Created` containing the overlapping table ID in `conflictingTableIds`, and `ADM-20` returns `200 OK` with `conflictingTableIds: []` once no equal-priority overlap remains

#### Scenario: Missing preview showtime returns 404 RESOURCE_NOT_FOUND
- **WHEN** an Admin calls `ADM-17` with a `previewShowtimeId` that does not exist
- **THEN** Core returns `404 RESOURCE_NOT_FOUND`

### Requirement: Admin price-table list and editor screens (`SCR-ADM-09`, `SCR-ADM-10`)
Per `FR-13`, `UC-18`, `SCR-ADM-09`, `SCR-ADM-10`, `OPERATIONS-01`–`04`, `COMMON-01`–`12`, `UI-01`–`06`, and `ARC-07`, `apps/web` SHALL provide `/admin/prices`, `/admin/prices/new`, and `/admin/prices/:priceTableId/edit` inside `OpsAdminShell` for authenticated Admins only, reusing `ADM-01` and `OPS-01` without duplicate endpoints.

#### Scenario: SCR-ADM-09 lists, searches, filters, paginates, warns on conflicts, and previews resolution
- **WHEN** an Admin visits `/admin/prices`
- **THEN** the screen loads `ADM-17` via TanStack Query, formats VND prices with `Intl.NumberFormat("vi-VN")`, preserves search/filter/pagination controls, distinguishes loading, empty, filtered-empty, and error states, highlights `OPERATIONS-03` conflict warnings for tables with non-empty `conflictingTableIds`, and allows selecting a showtime via `OPS-01` (with manual UUID fallback) to preview `resolved` / `no_match` / `ambiguous` status

#### Scenario: SCR-ADM-10 creates and edits price tables with validation, snapshot notice, and preview
- **WHEN** an Admin opens `/admin/prices/new` or `/admin/prices/:priceTableId/edit`
- **THEN** the form displays labelled Vietnamese inputs, `BR-24`/`BR-84` snapshot-preservation notice, live VND formatting, adjacent client and server validation errors preserving input, unsaved-change cancel guard, post-save `OPERATIONS-03` conflict warnings, and server resolution preview

#### Scenario: An Admin cannot verify creation immediately (COMMON-13)
- **WHEN** ADM-18 times out, loses its response, returns an incomplete 201 body or returns a server error
- **THEN** SCR-ADM-10 retains the attempted values, blocks another submission and offers a fresh ADM-17 check
- **AND** an empty result, incomplete scans, failed reads and multiple matching records keep submission blocked and allow a fresh check after reload
- **AND** a single matching record can be inspected without claiming the attempt created it

#### Scenario: Conflict warnings cannot be computed
- **WHEN** the warning query fails after an ADM-18 insert or ADM-20 update
- **THEN** Core rolls back the write and a later successful create persists only one new row

#### Scenario: Keep unresolved creates separate from new work
- **WHEN** ADM-18 has an unknown outcome and a fresh ADM-17 scan finds one matching record
- **THEN** the Admin can inspect it, but reloading the tab still prevents a repeat submission
- **AND** even after empty scans the Admin can start a distinct create without clearing any unresolved submission, including when the distinct create succeeds

#### Scenario: Reject unverified detail responses
- **WHEN** ADM-20 has an unknown outcome and ADM-19 returns an incomplete record or a different UUID
- **THEN** the editor retains the entered values and blocks repeat writes until a valid detail response confirms the current state

#### Scenario: Preserve editor identity and protect pending values
- **WHEN** an Admin opens an editor through a mixed-case UUID
- **THEN** loading, editing and checking the saved record use the same canonical UUID
- **AND** a cluster UUID entered with different casing still matches the same unresolved create and stored row
- **WHEN** a mutation is pending or the result remains unknown
- **THEN** the submitted values remain visible but cannot be edited until a definitive response or successful reconciliation
- **AND** starting a separate create unlocks a blank form without changing any unresolved submission

### Requirement: Consistent Admin price table edits
Per `FR-13`, `UC-18`, `BR-81`–`BR-83`, `DB-REV-01`, `COMMON-08`–`10`, `COMMON-13`, `OPERATIONS-01`–`04`, `doc/api-design.md §§2, 5.3`, and `doc/database-design.md §5.1`, `SCR-ADM-09`/`10` SHALL preserve unrelated edits, guard unresolved writes and dirty exits, and retain filters on page recovery, while Core SHALL serialize overlapping `ADM-18`/`20` writes and evaluate `ADM-17` in one snapshot.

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

#### Scenario: Atomic criteria and consistent pricing reads (#57)
- **WHEN** an Admin changes any criterion
- **THEN** ADM-20 replaces the complete criteria object and unrelated edits omit it
- **WHEN** overlapping writes run concurrently
- **THEN** the later writer sees the conflict and a highest-priority tie remains ambiguous
- **AND** ADM-17 reads prices and preview resolution from the same snapshot

#### Scenario: Recover earlier tab attempts alongside browser-local creates (#57)
- **WHEN** the same Admin has pending creates in both legacy tab storage and local storage for this resource
- **THEN** the editor validates both sources, retains distinct attempts and blocks equivalent submissions after reopening
- **AND** the editor removes the legacy copy only after the merged attempts are persisted
- **AND** resolving one create leaves unrelated pending creates protected

#### Scenario: Display a preview match outside the returned page (#57)
- **WHEN** a resolved or ambiguous table ID is absent from the preview items but appears in the filtered list
- **THEN** the preview links to the ID without displaying a name, priority or amount from that other response
- **AND** matches returned in the preview page use their own data
