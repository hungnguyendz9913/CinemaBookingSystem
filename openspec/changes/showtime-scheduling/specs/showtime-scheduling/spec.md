## Purpose

Enable authorized cinema operators to find, schedule and operate showtimes while preserving booking history and cinema-cluster permissions.

## ADDED Requirements

### Requirement: Operational reads enforce cinema scope

Core SHALL implement OPS-01, OPS-03 and OPS-05 as defined in `doc/api-design.md` §5.4, applying BR-43–BR-45, BR-51–BR-52 and BR-92. Staff and Managers SHALL use their server-assigned cluster. Admins SHALL have system-wide access and may filter by cluster where the contract permits.

#### Scenario: Operator lists showtimes

- **WHEN** an operator queries OPS-01 with date, movie, room or status filters
- **THEN** Core returns the authorized results paginated and ordered by scheduled start then ID, using local start dates for the date filters

#### Scenario: Staff views showtime details

- **WHEN** Staff calls OPS-03 for a showtime in their cluster
- **THEN** Core returns the summary with `canEdit: false` and no allowed lifecycle actions or management-only fields

#### Scenario: Operator requests an out-of-scope showtime

- **WHEN** Staff or a Manager requests a showtime from a different cluster
- **THEN** Core returns `404 RESOURCE_NOT_FOUND`

#### Scenario: Manager searches scheduling options

- **WHEN** a Manager uses OPS-05 to search movies or rooms
- **THEN** Core returns active schedulable movies or scoped rooms with active parent clusters and usable layouts, sorted by label then ID

### Requirement: Schedule changes preserve room and seat integrity

Under FR-14, BR-53, BR-57–BR-59, BR-106–BR-107, SH-01 and OPS-02/04, Core SHALL authorize create and edit for Managers and Admins only, derive the cinema from the room, and enforce schedule and reference integrity in one transaction.

#### Scenario: Manager creates an eligible showtime

- **WHEN** a Manager submits an active movie and an available in-scope room with a usable current layout
- **THEN** Core creates a draft pinned to the published layout and stores the end as the start plus the movie duration

#### Scenario: Competing showtimes overlap

- **WHEN** create or edit would overlap another interval in the same room, including concurrent writes
- **THEN** Core rejects the competing write with `409 SHOWTIME_OVERLAP`, while adjacent half-open intervals are accepted

#### Scenario: A protected booking prevents edits

- **WHEN** a showtime has active holds or confirmed bookings and an operator tries to change its movie, room, start or format
- **THEN** Core rejects the change with `409`

#### Scenario: A room move reassigns the layout

- **WHEN** an authorized room move passes the scope, configuration, schedule and history checks
- **THEN** Core pins the destination layout and advances the seat version atomically, requiring subscribers to discard their layout and fetch a new snapshot as directed by `RESYNC_REQUIRED` in `doc/api-design.md` §6.5

#### Scenario: A room move would break seat history

- **WHEN** a requested room change would invalidate historical references
- **THEN** Core returns `409 SHOWTIME_SEAT_HISTORY` and preserves the stored schedule and seats

#### Scenario: Staff attempts a write

- **WHEN** Staff calls a showtime management write
- **THEN** Core returns `403 AUTH_FORBIDDEN`

### Requirement: Lifecycle commands recheck eligibility and support safe retries

Core SHALL implement the explicit `draft → on_sale → started → completed` lifecycle under BR-54–BR-60, BR-72, BR-80, SH-02–SH-04 and OPS-06, applying the approved API's timing and active-configuration guards on the server. The scheduled-start cutoff for booking and check-in SHALL apply independently of persisted showtime status.

#### Scenario: Manager performs permitted actions in sequence

- **WHEN** a Manager opens sales before scheduled start for an eligible draft, starts the showtime at or after scheduled start, and completes it when the screening ends
- **THEN** Core commits each transition in sequence and returns updated detail

#### Scenario: Operator submits an ineligible action

- **WHEN** a Manager or Admin sends an action that fails the state, timing or configuration guard
- **THEN** Core returns `409 INVALID_SHOWTIME_TRANSITION` with no transition effects

#### Scenario: A start command is replayed

- **WHEN** an authorized operator retries the same command with the same key after it has expired pending bookings and released their holds
- **THEN** Core returns the idempotent result without applying those effects again and rejects changed input with `409 IDEMPOTENCY_CONFLICT`

### Requirement: Operations screens reflect Core permissions and errors

The React workspace SHALL implement SCR-OPS-01 through SCR-OPS-03 using OPS-01 through OPS-06, with controls and feedback defined in `doc/screen-specification.md`, UF-08/09 and the applicable OPERATIONS and COMMON states in `doc/ui-states.md`.

#### Scenario: Manager schedules a showtime and opens its details

- **WHEN** a Manager filters the list, opens the scheduling form and submits a valid schedule
- **THEN** the workspace shows the resulting detail and restores the previous list context on return

#### Scenario: Save conflicts with another schedule

- **WHEN** Core rejects a conflicting schedule or stale action
- **THEN** the workspace explains the conflict, preserves safe unsaved input and refreshes action eligibility where applicable

#### Scenario: Staff navigates through the workspace

- **WHEN** Staff views the showtime list or detail
- **THEN** the workspace exposes the permitted audience entry and omits management controls
