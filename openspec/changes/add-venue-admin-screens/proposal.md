## Why

Admin needs one journey from cinema discovery to room setup. This covers #32 (T-032-04) under #27, doc/requirement.md FR-11 and doc/use-cases.md UC-16.

## What Changes

- Browse and maintain clusters.
- Browse and maintain rooms.
- Handle archive conflicts and navigation safely.
- Connect the Admin UI to ADM-01–08 for SCR-ADM-01–04 under doc/api-design.md §5.1 and doc/business-rules.md BR-106/107.

## Capabilities

### New Capabilities

- `venue-admin-screens`: Manage venues in the Admin UI.

### Modified Capabilities

## Impact

Develop against §5.1 fixtures alongside T-032-01/02. Integrate their Core routes before acceptance and link persisted rooms to T-032-05. Reuse #20 authorization and #21 CI. Scope ends at venue configuration. Scheduling, customer reservations, pricing and payment belong to separate issues.
