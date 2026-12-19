## Why

Admin needs to publish valid room layouts without overwriting concurrent edits or historical maps. This covers #32 (T-032-03) under #27, doc/requirement.md FR-11 and doc/use-cases.md UC-16.

## What Changes

- Read the current layout and handle first publication.
- Validate geometry and Couple groups.
- Publish atomically with version and replay checks.
- Implement Core operations and generate OpenAPI for ADM-09/10 for SCR-ADM-05 under doc/api-design.md §5.1 and doc/business-rules.md BR-01/07/15/87/88/107.

## Capabilities

### New Capabilities

- `seat-map-publication`: Publish immutable seat maps.

### Modified Capabilities

## Impact

Integrate after the T-032-02 room migration. Own seat_maps, seat_map_versions and seats. Supply layout and readiness data to T-032-02/05. Reuse #20 authorization and #21 CI. Scope ends at venue configuration. Scheduling, customer reservations, pricing and payment belong to separate issues.
