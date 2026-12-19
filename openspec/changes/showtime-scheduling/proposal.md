## Why

Cinema operators need to schedule screenings and manage their lifecycle under FR-14 and UC-19. Issue #36 implements this capability under epic #28 so public discovery and booking can use the same authoritative Core showtime records.

## What Changes

- Implement Core operations OPS-01 through OPS-06 for scoped reads, scheduling, option lookup and lifecycle commands.
- Enforce room availability, layout pinning, booking protections and lifecycle guards from BR-51–BR-60, BR-72 and BR-106–BR-107.
- Implement SCR-OPS-01 through SCR-OPS-03 in the existing operations workspace, using the permissions and state returned by Core.
- Add the applicable database migrations, seed data, OpenAPI operations and regression coverage.

## Capabilities

### New Capabilities

- `showtime-scheduling` — Scoped operator access to showtime lists, scheduling forms, details and lifecycle actions.

### Modified Capabilities

None.

## Impact

- Core owns scheduling, seat-layout references and lifecycle transitions. The React operations workspace consumes the six approved Core contracts in `doc/api-design.md` §5.4.
- Foundation work from #20, #21 and #22 is merged. Cinema configuration (#32) and the movie catalog (#33) remain integration dependencies. Use test seed data shaped by the approved contracts and coordinate shared migrations.
- Seat invalidation and pending-booking expiry must be coordinated with #30. Public discovery, checkout, check-in and reports are covered by their own issues.
