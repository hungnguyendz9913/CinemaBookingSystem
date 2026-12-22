# seat-map-publication Specification

## Purpose
Enable Admin users to read, validate and publish versioned room layouts through Core ADM-09 and ADM-10 while preserving the layouts pinned to existing showtimes under FR-11, UC-16 and BR-107.

## Requirements

### Requirement: Read the current room layout

Core SHALL expose ADM-09 to Admin under doc/api-design.md §§2, 5.1 and 11.3 for SCR-ADM-05.

#### Scenario: Unpublished room
- **WHEN** an Admin reads an existing room before its first publication
- **THEN** Core returns 200 with its roomId, null currentVersion and an empty seats array

#### Scenario: Published room
- **WHEN** an Admin reads a room with several published versions
- **THEN** Core returns 200 with the current version and only the corresponding seat fields in a consistent snapshot

#### Scenario: Missing room
- **WHEN** an Admin calls ADM-09 or ADM-10 with a valid request for an unknown room
- **THEN** Core returns 404 RESOURCE_NOT_FOUND

#### Scenario: Restricted access
- **WHEN** either operation is called without valid credentials or by an authenticated non-Admin
- **THEN** Core returns 401 or 403 respectively without disclosing room existence or making changes

### Requirement: Validate a complete layout before publishing

Core SHALL enforce BR-01/07/15/87/88 and the SeatSlot and PublishLayout contracts in doc/api-design.md §5.1.

#### Scenario: Invalid request shape
- **WHEN** ADM-10 omits expectedVersion, submits an invalid version or submits an empty layout or invalid seat fields
- **THEN** Core returns 422 VALIDATION_ERROR before mutating any layout

#### Scenario: Invalid geometry or segment
- **WHEN** slots have duplicate labels or coordinates, duplicate row/gridX positions, negative coordinates or segment indices, a segment spanning multiple physical rows, gaps inside a segment or an order inconsistent with physical placement
- **THEN** Core returns 422 VALIDATION_ERROR and keeps the prior layout

#### Scenario: Invalid Couple group
- **WHEN** a Couple group has the wrong number of seats, crosses rows or segments, or lacks physical adjacency, or a Regular/VIP slot carries a group
- **THEN** Core returns 422 VALIDATION_ERROR and preserves the previous version

### Requirement: Publish immutable room layout versions

ADM-10 SHALL preserve layout history under BR-107, UC-16 and doc/api-design.md §5.1.

#### Scenario: Publish first layout
- **WHEN** an Admin submits a valid layout with null expectedVersion and a valid unused key for an unpublished room
- **THEN** Core returns 201 with version 1 and the complete layout visible through ADM-09

#### Scenario: Publish replacement
- **WHEN** an Admin publishes against the current version number
- **THEN** Core returns 201 with the next version, ADM-09 reads that version and all prior version IDs and seat contents are preserved

#### Scenario: Competing publication
- **WHEN** two valid requests with different keys compete for the same expectedVersion
- **THEN** one returns 201 and the other returns 409 LAYOUT_VERSION_CONFLICT, with exactly one new current version

#### Scenario: Publication fails during persistence
- **WHEN** publication fails partway through saving the next version
- **THEN** Core leaves the prior layout readable and exposes no partial version or successful replay outcome

#### Scenario: Existing showtime pin
- **WHEN** a room layout changes after a showtime was created under SH-01
- **THEN** the showtime retains its prior version ID and seat contents

### Requirement: Replay a publication request within its scope

ADM-10 SHALL apply the nonfinancial idempotency contract in doc/api-design.md §2.1 and the Key header profile in §11.

#### Scenario: Invalid key
- **WHEN** the Idempotency-Key is absent or invalid
- **THEN** Core returns 400 BAD_REQUEST without creating a version

#### Scenario: Identical authorized replay
- **WHEN** an authorized Admin retries with the same key, room and equivalent input within 24 hours after completion, including after another publication
- **THEN** Core returns the original outcome before checking expectedVersion, ignores JSON object field ordering and creates no additional version

#### Scenario: Changed request under a live key
- **WHEN** an Admin reuses an unexpired key in the same scope with different input
- **THEN** Core returns 409 IDEMPOTENCY_CONFLICT without changing the original outcome or layout

#### Scenario: In-flight duplicate
- **WHEN** an identical request overlaps the original publication
- **THEN** Core waits for the original result or returns 409 OPERATION_PENDING with Retry-After as allowed by §2.1, and creates at most one version

#### Scenario: Independent scope or expired key
- **WHEN** a key is used under another principal or room, or its 24-hour replay window has ended
- **THEN** Core evaluates the request against its own target and current state and does not replay an outcome from the prior scope or window

### Requirement: Expose current layout readiness in the room API

Core SHALL reflect publication in ADM-05/07/08 using doc/api-design.md §5.1 and BR-106/107.

#### Scenario: Current version and active venue
- **WHEN** an active room under an active cluster has a usable published layout
- **THEN** list, detail and successful rename return its currentLayoutVersion and true schedulable, without duplicating the room in a page

#### Scenario: Archived venue
- **WHEN** a published room or its parent cluster is archived
- **THEN** the room's own status and current version are retained and its schedulable flag is false
