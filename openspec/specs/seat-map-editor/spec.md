# seat-map-editor Specification

## Purpose
Enable Admin users to configure and validate screening-room seat layouts in SCR-ADM-05 and publish versions for new showtimes while preserving the layouts assigned to existing showtimes (FR-11, UC-16, BR-107).

## Requirements

### Requirement: Open the room editor in its verified context

Under doc/sitemap.md and doc/screen-specification.md SCR-ADM-05, the client SHALL restrict /admin/rooms/:roomId/seat-map to authenticated Admin and resolve the displayed room and cinema through Core (FR-11, UC-16).

#### Scenario: Direct entry and return
- **WHEN** Admin follows the seat-map link from SCR-ADM-03/04 or opens a valid deep link
- **THEN** ADM-07 supplies the room and stored parent, ADM-03 supplies its cinema and ADM-09 supplies the map; the breadcrumb identifies both and the back action returns to that cinema’s room list.

#### Scenario: Denied or missing resource
- **WHEN** a visitor or another role opens the route
- **THEN** the shared guard requests sign-in or displays forbidden before reading map data.
- **WHEN** the ID is malformed, the room is missing or access is revoked during use
- **THEN** show the appropriate unavailable, sign-in or forbidden state without exposing the previous draft.

#### Scenario: First layout or failed read
- **WHEN** ADM-09 returns null currentVersion and no seats
- **THEN** offer to add the first row and slots, with publication disabled until the draft is valid.
- **WHEN** a required read fails transiently
- **THEN** show retry and retain the room context without treating the failure as an empty room.

### Requirement: Author a physical seating plan

The editor SHALL allow Admin to arrange physical slots, label them and change types and segments under doc/domain-model.md, BR-01/07/15/87/88 and ADM-10 validation.

#### Scenario: Add, move and remove
- **WHEN** Admin adds a row with seats, inserts or removes a slot, changes labels or repositions a slot
- **THEN** the preview and inspector reflect local edits, preserve unrelated slots and allow correction before save. Removing the final seat leaves publication disabled.

#### Scenario: Change seating segments
- **WHEN** Admin inserts an aisle at a selected boundary or removes the selected aisle
- **THEN** the row preview splits or joins the adjacent segments, keeps their physical ordering and preserves seat labels. An operation that would split a Couple pair explains how to unpair it first.

#### Scenario: Pair and split
- **WHEN** Admin selects two adjacent physical slots in one row and segment and chooses Ghép cặp ghế đôi
- **THEN** show a single grouped control with both labels while retaining both physical slots and their shared group in the draft.
- **WHEN** Admin splits the pair
- **THEN** both slots remain individually editable with their original labels and positions and a non-Couple type; an incomplete, cross-row or cross-aisle pairing cannot be published.

#### Scenario: Invalid geometry
- **WHEN** labels or positions collide, segment ordering is invalid or grouping is incomplete
- **THEN** identify the affected slot or structural issue, retain the draft and prevent publication until corrected.

### Requirement: Operate the editor by keyboard and at tablet width

SCR-ADM-05 SHALL expose orientation, rows, segment boundaries, the current selection and seat types visually and accessibly per UI-04 and doc/design-system.md §§8.1 and 9.

#### Scenario: Navigate and edit without a pointer
- **WHEN** Admin enters the grid, presses arrows, then Enter or Space
- **THEN** focus moves between available seat controls, activation selects the focused seat or pair, and the inspector identifies the selection. Tab reaches all structural, save and discard actions. After an edit, focus remains on a meaningful control.

#### Scenario: Responsive preview
- **WHEN** viewed at 1280 or 768 px
- **THEN** the screen marker, Vietnamese legend, selected state, inspector and feedback remain accessible. A wide map scrolls within its labelled region and the surrounding page fits the viewport.

### Requirement: Discard or publish a versioned snapshot

Under BR-107 and doc/api-design.md §§2.1 and 5.1 the client SHALL submit the full draft through ADM-10 only after confirmation.

#### Scenario: Discard and navigation
- **WHEN** Admin discards or leaves a dirty layout
- **THEN** staying preserves edits, confirmed discard restores the last accepted snapshot, and confirmed exit follows the intended destination. Local inspection alone does not make the layout dirty.

#### Scenario: Publish a first layout or revision
- **WHEN** Admin confirms a valid changed layout after reviewing the effect on new and existing showtimes
- **THEN** send one full ordered seat array, expectedVersion equal to the loaded version (null for first publication), and a fresh Idempotency-Key. Disable duplicate submission. A confirmed 201 identifies the published version and resets dirty state.

#### Scenario: Lost response or pending operation
- **WHEN** the publication outcome is unknown or Core reports OPERATION_PENDING
- **THEN** retain the submitted snapshot and key, indicate the unknown or pending result and honor Retry-After. An authorized replay within the key window sends identical input for the same room and Admin. After expiry read the current map before a new confirmed intent.

#### Scenario: Stale version or key mismatch
- **WHEN** Core returns 409 LAYOUT_VERSION_CONFLICT
- **THEN** preserve local work and require explicit confirmation to replace it with ADM-09’s latest snapshot. Further publication requires a reviewed edit against that version.
- **WHEN** Core returns 409 IDEMPOTENCY_CONFLICT
- **THEN** report the key conflict and reconcile current state before allowing a newly confirmed intent.

#### Scenario: Rejected input
- **WHEN** Core returns 422 VALIDATION_ERROR
- **THEN** preserve local work, associate indexed field errors with the submitted slots and show structural errors in a summary. A corrected publication receives a new key.
