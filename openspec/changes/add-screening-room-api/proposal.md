## Why

Admin needs to manage rooms within a fixed cluster and see layout readiness. This covers #32 (T-032-02) under #27, doc/requirement.md FR-11 and doc/use-cases.md UC-16.

## What Changes

- Read rooms in the correct cluster.
- Enforce name uniqueness and fixed parentage.
- Preserve room status and history when archiving.
- Implement Core operations and generate OpenAPI for ADM-05–08 for SCR-ADM-03/04 under doc/api-design.md §5.1 and doc/business-rules.md BR-106/107.

## Capabilities

### New Capabilities

- `screening-room-api`: Manage screening rooms.

### Modified Capabilities

## Impact

Own the screening_rooms migration and fixtures. Use existing cluster IDs. Coordinate readiness reads with T-032-03 and provide room IDs to T-032-04/05. Reuse #20 authorization and #21 CI. Scope ends at venue configuration. Scheduling, customer reservations, pricing and payment belong to separate issues.
