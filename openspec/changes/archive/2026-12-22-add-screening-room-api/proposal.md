## Why

Admin needs a persistent room ID under a fixed cinema cluster before configuring seats in BP-01. Issue #32, T-032-02 supplies the Core part of doc/requirement.md FR-11 and doc/use-cases.md UC-16 for doc/screen-specification.md SCR-ADM-03/04.

## What Changes

- **ADM-05/06** List and create rooms in an existing cluster. Support scoped search, pagination and status filtering. Enforce unique room names within each cluster, including concurrent writes.
- **ADM-07/08** Inspect, rename, archive and restore a room by ID. Preserve its parent and history and reject archive against live showtimes under doc/business-rules.md BR-106/107.
- Return the room's own status, current layout version and effective scheduling readiness consistently. Follow doc/api-design.md §§2, 5.1 and 11.3 and publish the four operations in Core OpenAPI.

## Capabilities

### New Capabilities

- `screening-room-api`: Admin management of rooms and visibility of layout readiness across clusters.

### Modified Capabilities

## Impact

- Core owns the `screening_rooms` migration and isolated fixtures under doc/database-design.md §2.3. Reuse T-032-01 clusters, #20 authorization and shared schema conventions.
- T-032-03 owns seat-map persistence and publication. Scheduling (#36) owns showtimes and opening sales. Verify each integration separately when its real schema and write path exist.
- T-032-04 consumes the room list and editor contracts. T-032-05 uses saved room IDs for SCR-ADM-05. UI, seat editing, scheduling operations, public discovery and booking remain outside this change.
