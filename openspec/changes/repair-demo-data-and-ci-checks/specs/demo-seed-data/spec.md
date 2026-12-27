## ADDED Requirements

### Requirement: Upcoming demo showtimes have complete seat inventory
Core demo seeds SHALL create one `showtime_seats` row for each active seat of every upcoming draft or on-sale demo showtime's pinned layout, on fresh and existing databases, without changing existing rows (OPS-04).

#### Scenario: Fresh database
- **WHEN** the demo seeds run on a migrated empty database
- **THEN** each public bookable demo showtime exposes exactly the active seats of its pinned layout, and a Guest or Customer can hold and price them.

#### Scenario: Existing database with owned seats
- **WHEN** the seeds run on a database with missing inventory and held or booked seats
- **THEN** the missing seats become available and the owned seats are unchanged.

#### Scenario: Past showtimes
- **WHEN** a demo showtime has started or completed
- **THEN** no inventory is added, so reported occupancy is unchanged (BR-97).

#### Scenario: Demo seed disabled
- **WHEN** `DEMO_SEED_ENABLED` is not `true` or the environment is production
- **THEN** no inventory is added.

### Requirement: Seeds preserve administrator edits
Core seeds SHALL NOT overwrite edits to existing demo cinemas and rooms, and SHALL restore system role names.

#### Scenario: Restart after edits
- **WHEN** an administrator renames or archives a seeded cinema or room and the seeds run again
- **THEN** the edits, seat ownership and fixture relationships are unchanged and no duplicate rows exist.
