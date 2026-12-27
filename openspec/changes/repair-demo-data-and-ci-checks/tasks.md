# Tasks

## 1. Demo inventory and seed persistence

- [x] 1.1 **RED** — Test pinned-layout inventory, Guest and Customer holds with prices, administrator edits, fixture ownership and repair of an existing database.
- [x] 1.2 **GREEN** — Add `06_demo_showtime_inventory.js` and insert demo cinemas and rooms only when missing.
- [x] 1.3 **RED/GREEN** — Skip past showtimes. The first version filled them and changed reported occupancy.
- [x] 1.4 **REFACTOR** — Confirm that running the inventory seed before the booking fixtures fails the tests.

RED: `vitest run tests/integration/demo-seed-data.test.js` failed 4 of 5 with 250 missing seats and overwritten edits. Fixture ownership passed as a characterization test. For 1.3, `operations-reports.spec.js` showed 18.75% instead of 27.27%, and the new integration test found 21 extra seats.

## 2. Movie page snapshot

- [x] 2.1 **RED** — Archive a movie, or rename a genre, on a second connection between reads.
- [x] 2.2 **GREEN** — Read the page in one repeatable-read transaction.

RED: `vitest run tests/integration/public-movie-snapshot.test.js` failed 4/4.

## 3. CI and OpenAPI

- [x] 3.1 **RED** — Test the CI step, the `check:openapi` command and stale, CRLF and missing YAML.
- [x] 3.2 **GREEN** — Add `test:performance`, `generate.js --check` and the CI step. The committed YAML was already current.

RED: `scripts/workspaces.test.js` failed 2 new tests and `tests/unit/openapi-drift.test.js` failed 3/3.

## 4. Final verification (27 December 2026)

- [x] 4.1 Core unit: 496 passed. Tooling: 91 passed, 1 opt-in test skipped. Benchmark tooling: 39 passed.
- [x] 4.2 `node scripts/isolated.js integration core`: 444 passed, including reporting and check-in. An earlier run alongside the E2E suite failed 33 tests, mostly with timeouts. It passed when run alone.
- [x] 4.3 `node scripts/isolated.js e2e`: 69 passed.
- [x] 4.4 Lint, typecheck, Core `check:openapi` and strict OpenSpec validation passed.
