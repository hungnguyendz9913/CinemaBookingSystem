## Why

Admins need to publish a valid seating layout for each screening room in UC-16. Issue #32 T-032-03 supplies the Core contract for SCR-ADM-05 and preserves the layout versions on which existing showtimes depend (doc/requirement.md FR-11/03 and doc/business-rules.md BR-107).

## What Changes

- Implement ADM-09 to read the current layout, including the empty state before first publication.
- Implement ADM-10 to validate physical positions, segments and Couple pairs, publish a new immutable version and resolve concurrent updates and retries.
- Provide the actual version and readiness to ADM-05/07/08 and generate OpenAPI for ADM-09/10 under doc/api-design.md §§2, 5.1 and 11.3.

## Capabilities

### New Capabilities

- `seat-map-publication`: Read and publish immutable room layouts with Admin access, version checks and idempotent replay.

### Modified Capabilities

## Impact

- Core extends the T-032-02 room schema with seat-map persistence. T-032-02 group 10 owns the room readiness acceptance checks and consumes the version published by this change.
- T-032-05 consumes the new APIs in the seat-map editor. Issue #36 consumes immutable version IDs for scheduling under SH-01. Its actual showtime pin verification follows the showtime migration.
- The work covers room configuration APIs, their persistence and tests. The editor, seat reservation and scheduling each have separate owners.
