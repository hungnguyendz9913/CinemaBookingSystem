## Why

Admin needs a searchable catalog of cinemas and a safe way to retire a venue. This covers #32 (T-032-01) under #27, doc/requirement.md FR-11 and doc/use-cases.md UC-16.

## What Changes

- List clusters and read details.
- Create and update validated clusters.
- Archive and restore with live-showtime protection.
- Implement Core operations and generate OpenAPI for ADM-01–04 for SCR-ADM-01/02 under doc/api-design.md §5.1 and doc/business-rules.md BR-106.

## Capabilities

### New Capabilities

- `cinema-cluster-api`: Manage cinema clusters.

### Modified Capabilities

## Impact

Reuse cinema_clusters from migration 202612170001 and preserve user assignments. Provide cluster IDs to T-032-02 and T-032-04. Reuse #20 authorization and #21 CI. Scope ends at venue configuration. Scheduling, customer reservations, pricing and payment belong to separate issues.
