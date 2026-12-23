# screening-room-api Specification

## Purpose
Enable Admin users to manage rooms within their fixed parent cluster and read layout readiness through Core ADM-05 through ADM-08 under FR-11, UC-16 and BR-106/107.

## Requirements

### Requirement: Admin access and room contract

Core SHALL restrict ADM-05–08 to Admin under doc/actor-analysis.md (Admin), doc/requirement.md FR-11 and doc/api-design.md §§2, 5.1 and 11.3. All errors SHALL use ErrorEnvelope.

#### Scenario: Missing or invalid session
- **WHEN** a caller uses any room operation without a valid session, including a revoked session
- **THEN** Core returns 401 with the existing authentication code (AUTH_UNAUTHORIZED for missing credentials, AUTH_SESSION_REVOKED for revocation) without modifying data

#### Scenario: Authenticated non-Admin
- **WHEN** a Customer, Staff member or Manager calls any room route even for an unknown resource
- **THEN** Core returns 403 AUTH_FORBIDDEN without disclosing existence or changing data

#### Scenario: Invalid request
- **WHEN** an Admin supplies a malformed UUID or invalid query or body fields
- **THEN** Core returns 422 VALIDATION_ERROR and leaves data unchanged

#### Scenario: Malformed write
- **WHEN** an Admin sends malformed JSON or an unsupported write content type to ADM-06 or ADM-08
- **THEN** Core returns 400 without persisting changes

#### Scenario: Missing target
- **WHEN** an Admin supplies a valid but unknown cluster ID to ADM-05/06 or room ID to ADM-07/08 with otherwise valid input
- **THEN** Core returns 404 RESOURCE_NOT_FOUND

### Requirement: Browse rooms in a cluster

ADM-05 SHALL return 200 Page<Room> for the selected cluster per doc/api-design.md §§2 and 5.1 and SCR-ADM-03 in doc/screen-specification.md.

#### Scenario: Default page
- **WHEN** an Admin lists rooms without filters
- **THEN** Core returns page 1, pageSize 20 and totalItems for that cluster across both statuses in stable name then ID order

#### Scenario: Combined filters
- **WHEN** an Admin supplies q and status with pageSize up to 100
- **THEN** items and totalItems reflect the same cluster, own room status and trimmed case-insensitive literal name substring, including literal % and _

#### Scenario: Empty results
- **WHEN** an existing cluster has no matches or the requested page is beyond the last match
- **THEN** Core returns 200 with empty items and the filtered total before pagination

#### Scenario: Unsupported query
- **WHEN** q trims to zero or exceeds 100 characters, page or pageSize is invalid, pageSize exceeds 100, status is unknown or a sort or unsupported filter is supplied
- **THEN** Core returns 422 VALIDATION_ERROR

### Requirement: Create and edit rooms with fixed parentage

Core SHALL enforce doc/business-rules.md BR-107 and doc/database-design.md §2.3 through ADM-06/08 for doc/use-cases.md UC-16.

#### Scenario: Create before publication
- **WHEN** an Admin posts only a trimmed nonblank name of 1–100 characters to ADM-06 for an existing cluster
- **THEN** Core returns 201 with a generated ID, path-derived cinemaClusterId, trimmed name, active status, null currentLayoutVersion and false schedulable

#### Scenario: Partial edit
- **WHEN** an Admin supplies a valid new name or status to ADM-08
- **THEN** Core returns 200 with the updated Room and preserves its ID, cluster, omitted fields and published layout

#### Scenario: Invalid mutation
- **WHEN** an Admin sends an empty PATCH, null, blank or oversized name, invalid status, unknown field, client-supplied parent or a status on create
- **THEN** Core returns 422 VALIDATION_ERROR and persists no change

#### Scenario: Duplicate within a cluster
- **WHEN** a create or rename would reuse another room's stored name in that cluster, including an archived room
- **THEN** Core returns 409 CONFLICT and rejects the entire mutation

#### Scenario: Concurrent writes
- **WHEN** two independent writes compete for one unused name in the same cluster on distinct rooms
- **THEN** exactly one succeeds and the other returns 409 CONFLICT with no partial changes

#### Scenario: Same name in separate clusters
- **WHEN** an Admin creates rooms of the same name in two different clusters where that name is available
- **THEN** both return 201 with distinct room IDs

### Requirement: Project current layout readiness

ADM-05–08 SHALL expose only id, cinemaClusterId, name, status, currentLayoutVersion and schedulable for each Room under doc/api-design.md §5.1 and BR-106/107.

#### Scenario: Unpublished room
- **WHEN** an Admin reads a saved room before first publication through ADM-07
- **THEN** Core returns 200 with the stored parent, null currentLayoutVersion and false schedulable

#### Scenario: Current usable version
- **WHEN** ADM-10 publishes a first or replacement usable version for an active room under an active cluster
- **THEN** subsequent ADM-05, ADM-07 and successful rename responses show the current version number and true schedulable

#### Scenario: Archived room or parent
- **WHEN** either the room or its parent is archived
- **THEN** list and detail retain the room's own status and current version while reporting false schedulable

### Requirement: Archive and restore safely

ADM-08 SHALL preserve historical references and enforce doc/business-rules.md BR-106 and doc/state-models.md SH-02.

#### Scenario: Live showtime
- **WHEN** an Admin archives a room referenced by an on_sale or started showtime regardless of start time
- **THEN** Core returns 409 CATALOG_IN_USE and rolls back any simultaneous rename

#### Scenario: Safe archive
- **WHEN** the reference check succeeds with only draft, completed or no showtimes for that room
- **THEN** Core returns 200 archived with false schedulable and retains all existing references and other rooms

#### Scenario: Restore under an archived parent
- **WHEN** an Admin restores a room under an archived cluster
- **THEN** Core returns 200 active with false schedulable and leaves the parent unchanged

#### Scenario: Failed reference lookup
- **WHEN** Core cannot determine archive eligibility
- **THEN** Core returns sanitized 500 INTERNAL_ERROR and persists no part of the edit

#### Scenario: Competing sale opening
- **WHEN** archive and SH-02 compete for a room with a draft showtime
- **THEN** archive first keeps the showtime in draft or sale opening first causes archive to return 409 CATALOG_IN_USE
