## Why

The Admin room list and editor already link to SCR-ADM-05. Completing that destination lets Admin configure an empty room or publish a revision of its physical seating plan in the same setup journey (#32/T-032-05, FR-11, supporting FR-03, UC-16, BP-01 and UF-08).

## What Changes

- Add the protected room seat-map route in apps/web, with room context, a Vietnamese map legend and a keyboard-accessible property panel based on the supplied desktop reference.
- Build and revise rows, physical slots, labels, segments, aisles and complete Couple pairs in a local draft. Provide an explicit path from an empty room to its first valid layout.
- Preview the version impact, confirm publication and recover from validation failures, concurrent saves or a lost response using ADM-09/10 (doc/api-design.md §§2.1, 5.1, 11.3).
- Replace the reference image’s active-showtime warning with BR-107 version semantics. A revision applies to new showtimes. All existing showtimes, including drafts, keep their layout.

## Capabilities

### New Capabilities

- `seat-map-editor`: Author, validate and publish room seat layouts in the Admin web application.

### Modified Capabilities

None.

## Impact

T-032-04 supplies room navigation. T-032-03 supplies the Core contracts and shared validation. The web authorized request helper needs to forward the publication key. Acceptance covers a real Admin journey on Compose. Booking, pricing, seat availability, service events and the #36 scheduling implementation remain outside this change.
