# Proposal

## Why

Issue #99 reports that most future on-sale demo showtimes have an empty seat map (A-04), that a restart overwrites administrator edits to seeded cinemas and rooms (F02), that a public movie page can disagree with its total during a concurrent edit (F03), and that CI skips the benchmark tooling tests and stale Core OpenAPI YAML (F05, A-19).

## What Changes

- Add a final demo seed that fills missing `showtime_seats` from the active seats of each upcoming demo showtime's pinned layout. Held and booked seats are never changed.
- Insert demo cinemas and rooms only when they are missing. System role names are still restored.
- Read the `PUB-01` count, page, genres and upcoming showtimes in one repeatable-read transaction.
- Run `tests/performance` in PR verification and compare generated Core OpenAPI with the committed YAML before the Redocly lint.

## Capabilities

### New Capabilities
- `demo-seed-data`: Bookable demo inventory and persistence of administrator edits.
- `public-movie-page-consistency`: One database snapshot per `PUB-01` response.
- `ci-regression-checks`: Benchmark tooling tests and Core OpenAPI drift detection.

### Modified Capabilities

None.

## Impact

- Core seeds, public discovery repository, OpenAPI generator, root scripts and CI. No migration, API contract or production data change. Demo seeds stay disabled in production.
- Out of scope: genre and movie seeds still restore their seeded values on startup, and `PUB-03` and `PUB-05` still read their count and page separately. Issue #99 does not include them.
- Based on PR #101.
