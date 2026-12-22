# venue-admin-screens Specification

## Purpose
Enable Admin users to find, create, edit, archive and restore cinema clusters and rooms in SCR-ADM-01 through SCR-ADM-04 and open the seat-map editor from a saved room under FR-11 and UC-16.

## Requirements

### Requirement: Protect venue navigation

Under doc/actor-analysis.md and doc/sitemap.md SCR-ADM-01–04, the web client SHALL restrict all six venue routes to authenticated Admin users in OpsAdminShell (FR-11, UC-16, UF-08). All operation IDs below refer to doc/api-design.md §§2, 5.1 and 11.3.

#### Scenario: Restricted deep link
- **WHEN** a visitor, Customer, Staff or Manager enters a list, new or edit URL
- **THEN** the shared guard requests sign-in for visitors or shows forbidden for another role before venue requests or data display

#### Scenario: Access changes during use
- **WHEN** authentication expires or Core denies access
- **THEN** the shared session flow handles 401, forbidden feedback handles 403 and protected results from a previous session stay hidden

### Requirement: Browse clusters and rooms

SCR-ADM-01 and SCR-ADM-03 SHALL use ADM-01 and ADM-03/05 respectively for server-paged results per doc/screen-specification.md and doc/ui-states.md OPERATIONS-01.

#### Scenario: Find a venue
- **WHEN** Admin searches by cluster name or location, or by room name within a selected cluster, and changes the status filter
- **THEN** the list starts at page one, shows the applied search and status, and renders only the latest matching response with the server range and total
- **AND** choosing all statuses omits the status parameter and clearing search omits q

#### Scenario: Invalid search or page
- **WHEN** search exceeds 100 characters or a deep link contains an invalid page or filter
- **THEN** Admin can correct or reset the query without submitting invalid parameters

#### Scenario: Empty and failed reads
- **WHEN** the list is loading, has no records, has no matches or fails to load
- **THEN** respectively show progress, offer creation, offer filter reset or offer retry with the same query

#### Scenario: Return through both lists
- **WHEN** Admin pages clusters, opens rooms, filters rooms, edits a room and returns through both lists
- **THEN** each list restores its own search, status and valid page, with fresh data after a change and a safe default on direct entry

### Requirement: Maintain cinema clusters

SCR-ADM-02 SHALL create with ADM-02 and load and edit with ADM-03/04 under doc/use-cases.md UC-16 and doc/domain-model.md Cinema Cluster.

#### Scenario: Create or edit a cluster
- **WHEN** Admin saves a valid trimmed name and location
- **THEN** creation sends both fields and editing sends only changed fields, followed by confirmation and a refreshed SCR-ADM-01 after success
- **AND** only a persisted cluster offers navigation to its rooms

#### Scenario: Invalid cluster
- **WHEN** either field is blank after trimming, name exceeds 150 characters or location exceeds 255
- **THEN** the editor retains both values and identifies invalid fields before submission

### Requirement: Maintain rooms within their parent

SCR-ADM-03/04 SHALL preserve cluster ownership using ADM-03/05/06/07/08 per doc/business-rules.md BR-107 and doc/screen-specification.md SCR-ADM-04.

#### Scenario: Create and rename
- **WHEN** Admin creates or renames a room under a verified cluster
- **THEN** the editor displays a locked parent and submits only the trimmed room name of 1–100 characters for that save
- **AND** a confirmed save returns to the refreshed room list for that cluster

#### Scenario: Invalid parent or missing resource
- **WHEN** an ID is malformed, Core returns 404 or ADM-07 returns a different cinemaClusterId
- **THEN** the screen explains the unavailable resource, offers a safe return and prevents editing or opening the mismatched layout

#### Scenario: Duplicate room name
- **WHEN** ADM-06 or ADM-08 returns 409 CONFLICT
- **THEN** the editor retains the input and identifies the name conflict within this cluster for correction

#### Scenario: Layout and scheduling eligibility
- **WHEN** ADM-05 or ADM-07 returns a room
- **THEN** a null currentLayoutVersion shows “Chưa có sơ đồ” and a published version shows “Đã cấu hình” independently of schedulable
- **AND** the view explains an archived parent's scheduling restriction even for an active room with a published layout

#### Scenario: Seat-map handoff
- **WHEN** Admin opens the layout from a saved room row or verified editor
- **THEN** navigation targets /admin/rooms/:roomId/seat-map for that room, while an unsaved room offers no layout action

### Requirement: Archive and restore saved venues

Under doc/business-rules.md BR-106 and doc/ui-states.md COMMON-09, Admin SHALL manage saved cluster and room status through ADM-04/08 with explicit confirmation and no hard delete.

#### Scenario: Confirm or cancel status change
- **WHEN** Admin selects archive or restore
- **THEN** the confirmation names the record and impact, cancellation sends no request and confirmation sends only the requested status after resolving pending edits
- **AND** confirmed success refreshes detail and list state, preserving individual room statuses across cluster changes

#### Scenario: Live showtime blocks archive
- **WHEN** Core returns 409 CATALOG_IN_USE for an on_sale or started reference
- **THEN** explain the blocked archive, refresh current status and keep the record active without losing input

### Requirement: Recover safely and support keyboard operation

All four screens SHALL follow doc/ui-states.md COMMON-09/13 and OPERATIONS-02/03/04 and doc/design-system.md §9.

#### Scenario: Leave a dirty editor
- **WHEN** Admin cancels or navigates away with unsaved edits
- **THEN** staying preserves values and discarding follows the intended destination, while a clean exit needs no warning

#### Scenario: Pending or rejected save
- **WHEN** a save is pending or returns 422
- **THEN** prevent duplicate submission while pending and retain edits with adjacent field errors, first-error focus and visible general errors on rejection

#### Scenario: Uncertain write
- **WHEN** the response is lost after submission
- **THEN** show an unknown outcome, retain attempt details and re-read the record or list before another attempt without automatic replay or inferring creation from a matching name

#### Scenario: Recoverable server failure
- **WHEN** an archive check fails with 500
- **THEN** show a recoverable error and keep the last confirmed status without claiming success or a live-showtime conflict

#### Scenario: Tablet and desktop
- **WHEN** Admin uses only the keyboard at 768 or 1280 px
- **THEN** Vietnamese labels, visible focus, reachable table actions, announced feedback and dialog focus return support the full journey without page-wide horizontal scrolling
