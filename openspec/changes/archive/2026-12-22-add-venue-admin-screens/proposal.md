## Why

The Admin landing route currently stops at a placeholder. Issue #32 (T-032-04 under #27) needs a path from finding a cinema to configuring its rooms and opening a saved room's seat map. This delivers the venue portion of doc/requirement.md FR-11, doc/use-cases.md UC-01/16 and doc/business-processes.md BP-01.

## What Changes

- Replace the placeholder with SCR-ADM-01–04 in the existing Admin shell. Support direct links, Vietnamese search, status filters, pagination and returning to the same list context (doc/user-flows.md UF-08).
- Create and edit clusters and rooms, validate the stored parent and guard unsaved changes. Provide confirmed archive and restore for saved records under doc/business-rules.md BR-106/107.
- Show published layout readiness and scheduling eligibility separately. Hand off saved rooms to SCR-ADM-05 (T-032-05).
- Use the four desktop references with the adjustments recorded in design.md for DEC-06 and available API fields. Verify tablet and keyboard operation.

## Capabilities

### New Capabilities

- `venue-admin-screens`: Admin management of cinema clusters and their screening rooms.

### Modified Capabilities

None. Reuse the existing authorization and navigation requirements.

## Impact

Changes affect apps/web routes, venue components, API consumers and web/Compose tests. Core supplies ADM-01–08 through T-032-01/02 (doc/api-design.md §§2, 5.1, 11.3) and T-032-03 supplies layout data. Retain the existing API, storage and event contracts. #36 supplies real showtime references for archive verification. Seat editing, showtime management, pricing and checkout belong to their own changes.
