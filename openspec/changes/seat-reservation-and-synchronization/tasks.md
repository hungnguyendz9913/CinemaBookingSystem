For each RED → GREEN → REFACTOR sequence, record test names, exact commands and the observed RED assertion failures before production edits. Record the matching passing reruns and affected regression results beside the tasks. A setup failure does not count as RED. Leave blocked and unverified checkboxes open and record the blocker. Use the scenario names in the delta spec and the test layers in `design.md`.

## 1. Branch and contract prerequisites

- [x] 1.1 Create the DEV-04-01 implementation branch from `feat/showtime-scheduling` at `956a058` and verify that its history includes the approved PR #52 revision and the existing booking/seat migrations. If the booking PR opens before #52 merges, target `feat/showtime-scheduling`.
- [x] 1.2 Confirm the public eligibility, pricing, and `BKG-04` boundaries with DEV-02-01, DEV-01-03 and DEV-04-02. Record the contract fixtures, the approved quota settings or review needed for defaults, and the #53 geometry dependency. Verify against `doc/api-design.md` §§2, 4.1, 6, 9 and 11 before implementing a missing or changed contract.

Branch check passed locally at `956a0583d94b00c95e5fd26ce0646c657220a126`. The owning issues #35, #34 and #41 are open. Use seeded public/private shows for `PUB-05`, injected `resolved`/`no_match`/`ambiguous` pricing outcomes and contract-shaped `BKG-04` fixtures for eligible, expired and inaccessible bookings. The real peers remain tracked in 7.2. The approved documents define which limits apply and the implementation defines configurable defaults. Issue #53 remains open for the venue geometry and layout integration checks.

## 2. T-040-01 Seat availability and pinned layout

- [x] 2.1 **RED** — Add Vitest unit/contract tests for logical unit assembly, Couple geometry, status and version serialization, and Core Supertest tests on isolated PostgreSQL for a consistent `BKG-01` snapshot after room republish, invalid/private showtimes, cutoff and pricing status. Run the tests and record the intended failures.
- [x] 2.2 **GREEN** — Implement `BKG-01` using DEV-02-02's pinned inventory and approved public visibility. Seed a mixed layout and on-sale showtime, use a pricing fixture for tests, and return the approved pricing status and server time. Rerun 2.1 to passing.
- [x] 2.3 **REFACTOR** — Reuse the existing query and DTO conventions, verify that the read produces no hold and does not leak ownership, then rerun the snapshot, layout publication and OPS-02/04 integration regressions.

RED on isolated PostgreSQL 17: `CORE_DATABASE_URL=postgresql://seat_test:seat_test@127.0.0.1:53113/seat_test pnpm --filter ./services/core exec vitest run tests/unit/public-seat-units.test.js tests/integration/public-seat-snapshot.test.js`. The eight public unit assertions received no assembled units. The pinned layout, cutoff and two pricing tests received 404 instead of 200. Malformed parameters received 404 instead of 422. The missing/private target case passed via the existing not-found handler. Fixtures and migrations completed successfully.

GREEN: The same command passed all 14 tests. This task delivers the snapshot read. Guest checkout bootstrap is tracked in 4.1–4.3, and real pricing integration is tracked in 7.2.

REFACTOR: `CORE_DATABASE_URL=postgresql://seat_test:seat_test@127.0.0.1:53113/seat_test pnpm --filter ./services/core exec vitest run tests/unit/public-seat-units.test.js tests/unit/showtime-lifecycle.test.js tests/integration/public-seat-snapshot.test.js tests/integration/showtime-reads.test.js tests/integration/showtime-migration.test.js tests/integration/seat-map.test.js tests/integration/seat-map-migration.test.js` passed 83 tests. Core lint and typecheck passed. The snapshot assertions cover pinning after republish, no booking creation and no ownership fields in unit responses.

## 3. T-040-02 Transactional holds and selection validity

- [x] 3.1 **RED** — Add Vitest policy cases for final-set and segment isolation, including pre-existing isolation, gaps and Couple units. Add isolated PostgreSQL/Supertest cases for two contenders, protected Couple rows, invalid units, `201` creation, `200` replacement, stale versions and rollback preserving the original eligible hold and deadline. Run and record the failures before changing production code.
- [x] 3.2 **GREEN** — Implement the `BKG-02` transaction with existing constraints, canonical lock order and post-lock time, persisting the active selection and booking/seat versions. Add any missing version persistence in a new migration. Rerun 3.1 to passing.
- [x] 3.3 **REFACTOR** — Share unit rules and reduce duplicated selection logic. Rerun the unit, integration and showtime lifecycle suites, and verify both clean migration and upgrade from the #52 schema with existing seat history.

RED: `pnpm --filter ./packages/shared exec vitest run tests/isolated-seats.test.js` failed all nine expected policy assertions because there was no isolation result. `CORE_DATABASE_URL=postgresql://seat_test:seat_test@127.0.0.1:53113/seat_test pnpm --filter ./services/core exec vitest run tests/integration/public-seat-snapshot.test.js` passed the six snapshot cases and failed both hold scenarios. Contending requests received 404 instead of 201/409, and a split Couple received 404 instead of 422.

GREEN: The same commands passed 9 Shared cases and 8 Core cases. The write now uses Customer authentication and repository-backed intent replay. Guest authorization and quotas are tracked in section 4.

REFACTOR: The shared-policy suite passed all 9 cases. `CORE_DATABASE_URL=postgresql://seat_test:seat_test@127.0.0.1:53113/seat_test pnpm --filter ./services/core exec vitest run tests/integration/public-seat-snapshot.test.js tests/integration/showtime-migration.test.js` passed the 31 scheduling/migration cases, including a downgrade to #52, insertion of a pre-change booking, and forward migration that preserved the booking and assigned a version. Only the three newly introduced section 4 cases failed.

## 4. T-040-03 Credentials, idempotency, abuse controls and expiry

- [x] 4.1 **RED** — Add Vitest and isolated Core Supertest tests for pre-hold Guest bootstrap and cookie attributes, lost-response replay, independent grant lifetimes, foreign/invalid/operational credentials, bad Origin, concurrent retries and changed input under one key. Cover request and active-hold limits, including concurrent writes across showtimes. Run and record the failures.
- [x] 4.2 **GREEN** — Implement Guest bootstrap, scoped grants, transactional replay and approved quota behavior with #20 middleware and configurable limits. Add forward migrations for missing persistence and indexes. Rerun 4.1 to passing.
- [x] 4.3 **REFACTOR** — Consolidate shared ownership and idempotency checks for DEV-04-02. Rerun credential, request-limit and hold transaction suites, including clean and upgrade migrations.
- [x] 4.4 **RED** — Add isolated Core integration tests for exact expiry and sale cutoff, including a lock wait crossing the deadline, background and inline expiry, and a race with OPS-06 start. Assert that expiry releases only the owning hold's seats and leaves confirmed bookings and newer holds intact. Run and record the intended failures.
- [x] 4.5 **GREEN** — Implement bounded expiry and inline reclaim using the existing lock order and database time. Share the applicable release behavior with the scheduling lifecycle. Rerun 4.4 to passing.
- [x] 4.6 **REFACTOR** — Rerun lifecycle, hold, quota and expiry regressions on isolated PostgreSQL. Confirm state and version consistency across committed release, replacement and rollbacks.

RED evidence for the first section 4 cases: `CORE_DATABASE_URL=postgresql://seat_test:seat_test@127.0.0.1:53113/seat_test pnpm --filter ./services/core exec vitest run tests/integration/public-seat-snapshot.test.js tests/integration/showtime-migration.test.js`. Guest bootstrap sent no cookie, an untrusted write returned 401 before the Origin check, and the second active hold exceeded the configured principal cap but returned 201. The other 39 assertions passed.

The same command passed all 42 cases after Guest bootstrap, scope, replay and quota changes. The initial replay fixture was corrected to request all units so it would not leave the Couple unit isolated. Core lint and typecheck passed.

Expiry RED: `CORE_DATABASE_URL=postgresql://seat_test:seat_test@127.0.0.1:53113/seat_test pnpm --filter ./services/core exec vitest run tests/integration/public-seat-snapshot.test.js` passed 11 cases. A new caller received 409 for expired seats instead of reclaiming them, and the worker scenario still read the due Couple as held.

Expiry GREEN: `CORE_DATABASE_URL=postgresql://seat_test:seat_test@127.0.0.1:53113/seat_test pnpm --filter ./services/core exec vitest run tests/integration/public-seat-snapshot.test.js tests/integration/showtime-migration.test.js` passed all 44 cases. The tests verify inline reclaim and the worker pass, and preserve the existing OPS-06 regression coverage. Core lint and typecheck passed.

The focused snapshot/hold/feed integration suite subsequently passed all 19 cases. Added checks cover independent Guest grants, foreign and operational callers, request throttling, concurrent cross-showtime hold caps, cutoff after a row-lock wait, and concurrent expiry and OPS-06 preserving a booked seat and advancing the version once. Shared Guest grant authorization is available for the later booking read. The full Core coverage run passed 317 tests after migration regressions were updated to roll back dependent migrations in order. Configurable defaults and their tuning scope are recorded in `design.md`.

## 5. T-040-04 WebSocket synchronization and REST fallback

- [x] 5.1 **RED** — Add Core WebSocket integration and SPA Vitest tests for Origin, public scope, throttling, subscription acknowledgement, committed `seatAvailabilityChanged`, OPS layout invalidation, and gap/duplicate/reconnect behavior. Run and record the failures.
- [x] 5.2 **GREEN** — Wire Core `/ws` to committed seat changes and invalidation. Implement SPA snapshot buffering, monotonic version handling, re-subscription and bounded, non-overlapping polling with focus refresh. Rerun the focused integration and client tests to passing.
- [x] 5.3 **REFACTOR** — Verify subscription cleanup, visibility changes, rollback silence, polling bounds and push targets. Rerun client and Core WebSocket suites. Verify the transport through the actual screen in section 6.

Transport RED: `CORE_DATABASE_URL=postgresql://seat_test:seat_test@127.0.0.1:53113/seat_test pnpm --filter ./services/core exec vitest run tests/integration/public-seat-snapshot.test.js` passed 13 HTTP/expiry cases and failed both upgrade cases with HTTP 404 before `/ws` existed. `pnpm --filter ./apps/web exec vitest run tests/unit/live-seats.test.js` failed all eight delta assertions because the SPA did not apply or classify updates.

Transport GREEN/REFACTOR: The focused Core command passed all 19 cases, including commit-only delivery, visibility denial, layout invalidation and the connection limit. `pnpm --filter ./apps/web exec vitest run --maxWorkers=1 tests/unit/live-seats.test.js tests/component/shells-and-guards.test.jsx` passed 43 tests, including acknowledgement before snapshot, buffering and non-overlapping fallback. Host Playwright against the isolated Compose services passed both reservation journeys, including live delivery and forced REST fallback.

## 6. T-040-05 Seat-selection screen and handoff

- [x] 6.1 **RED** — Add Vitest unit and RTL coverage for the seat map and action summary, including keyboard/non-color cues, draft versus accepted state, pending and conflict feedback, timer and stale availability. Add Compose Playwright Guest and Customer journeys for seat selection, conflict/expiry recovery and authorized continuation, including two clients observing a hold and REST fallback with WebSocket disabled. Use approved `BKG-04` fixtures for direct entry, reload and Back when needed. Run the tests and record their intended failures. Accepted with the browser evidence exception below.
- [x] 6.2 **GREEN** — Add lazy `SCR-BKG-01`, connect real snapshot/hold/sync, use server-time countdown and integrate authorized `BKG-04` recovery and the `SCR-BKG-02` route boundary. Rerun the same tests to passing.
- [x] 6.3 **REFACTOR** — Reuse SPA feedback components, verify at 360/768/1280 px, then rerun seat map, summary, auth/shell and browser regressions. Keep unresolved peer integration checks open.

Screen RED: `pnpm --filter ./apps/web exec vitest run tests/component/shells-and-guards.test.jsx -t SCR-BKG-01` failed both component cases on the missing selectable A1 control. `pnpm run test:e2e` against the pre-screen build stopped at Core's Compose health check during runtime pnpm dependency installation, before reaching the browser assertions.

The two booking browser cases were replayed retrospectively against a detached build of `956a058`, with its Core migrations and demo seed applied to a fresh PostgreSQL 17 database. `BASE_URL=http://localhost:4410 pnpm --filter ./e2e exec playwright test --config /tmp/cinema-dev0401-playwright.config.mjs --output=/tmp/cinema-dev0401-baseline-verified-artifacts seat-reservation.spec.js` reached a scheduled showtime in both cases. The Guest case failed at `Đang đồng bộ trực tiếp` and the Customer case failed at `Đang cập nhật định kỳ`. Both rendered the missing-route screen. The project user accepted this retrospective browser evidence on 2026-12-20 as an exception for task 6.1. The original Compose run stopped during setup, and the baseline browser failures were observed after implementation.

Screen GREEN: The component rerun passed the same cases and an added reload case that verifies ownership through a contract fixture. Host Playwright against isolated Compose passed the Guest and Customer hold journeys. The `BKG-04` and concessions handoff checks use contract fixtures while DEV-04-02 is pending.

Screen REFACTOR: The Web suite passed 211 tests serially. The Guest Playwright case checked overflow at 360, 768 and 1280 px, and the Customer case confirmed bounded REST updates with WebSocket blocked. The browser suite used host Chromium against the isolated Compose application with the recorded startup workaround.

## 7. Acceptance and integration verification

- [x] 7.1 Verify `BKG-01`, `BKG-02` and `/ws` against the approved API examples and privacy/error rules. Generate Core OpenAPI with `pnpm --filter ./services/core run openapi:generate`, run the repo's Redocly check, and verify deterministic regeneration.
- [ ] 7.2 Once their implementations are available, verify real DEV-01-03 prices, DEV-02-01 discovery entry, and the DEV-04-02 booking read and concessions handoff. Re-run the pinned-layout and geometry integration relevant to #53. A test-only peer fixture does not close a real integration check.
- [ ] 7.3 When #52 merges, rebase onto `main` and retarget any stacked PR. Run `pnpm run test:unit`, `pnpm run test:integration core`, `node scripts/isolated.js coverage core`, `pnpm run test:e2e`, lint, typecheck, build, bundle and audit checks. Capture applicable security and seat-read performance evidence per QA-01–07 and PERF-07. Verify CI evidence for the changed revision. If required PR checks are unavailable under the current push-only workflow, report the gap and leave that verification open.
- [x] 7.4 Run strict OpenSpec validation and verify each DEV-04-01 acceptance item against the recorded evidence. Report any remaining blockers and leave their tasks open.

Local acceptance evidence: `pnpm --filter ./services/core run openapi:generate` produced the same checksum on repeat and `pnpm --filter ./services/core run check:openapi` passed without warnings. The streaming protocol is documented in the generated `x-websocket` extension. Workspace lint, typecheck, tooling, build, bundle and audit passed. `pnpm --filter ./apps/web exec vitest run --maxWorkers=1` passed 211 tests. The higher-concurrency workspace run timed out in two existing catalog component cases, which passed in the serial run. Core combined coverage was 89.60% statements, 84.26% branches, 94.00% functions and 91.61% lines using an isolated PostgreSQL 17 database and a temporary coverage directory. A local `BKG-01` benchmark against Compose measured p95 65.30 ms for 100 reads at concurrency 4 over 96 physical seats and 88 units. Production performance and CI verification remain open. PR #52 still targets `main` and remains open.

The full Playwright suite passed all 21 journeys against the isolated Compose application. The verification command was `BASE_URL=http://localhost:3000 MAILPIT_URL=http://127.0.0.1:32785 CLOUDINARY_CLOUD_NAME=cinema-test VITE_CLOUDINARY_CLOUD_NAME=cinema-test pnpm --filter ./e2e exec playwright test --config /tmp/cinema-dev0401-playwright-alias.config.mjs --output=/tmp/cinema-dev0401-final-browser-clean-artifacts`. The temporary configuration used host Chromium and mapped the Compose mail-link hostname to the local test proxy. The final run used matching Cloudinary configuration and a restarted test Core to clear login throttling counters from repeated test runs. The parallel containerized runner was stopped while downloading its browser once the host run passed. The remaining acceptance items require the real discovery, pricing, and checkout peers, the #53 follow-up, and post-merge CI.

### Partial peer verification

- The [DEV-01-03 pricing PR #54](https://github.com/hungnguyendz9913/CinemaBookingSystem/pull/54) provides a reusable resolver at `3ef18f7`. `CORE_DATABASE_URL=postgresql://baseline_test:baseline_test@127.0.0.1:56174/pricing_probe node /tmp/cinema-dev0401-pricing-probe.mjs` ran from `services/core` against a disposable database. The probe applied both sets of migrations to that database and connected the PR's real resolver to the existing `BKG-01` injection point. All four cases passed: no eligible price, a matching table with integer VND amounts, tied highest-priority tables, and resolution after archiving the tie. The application still needs this wiring once #54 lands. The other peer issues [#35](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/35) and [#41](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/41) are open and have no linked implementation PR in the repository's current PR list.
- `CORE_DATABASE_URL=postgresql://baseline_test:baseline_test@127.0.0.1:56174/current_test pnpm --filter ./services/core exec vitest run tests/integration/showtime-migration.test.js tests/integration/seat-map.test.js tests/integration/public-seat-snapshot.test.js` passed all 62 cases, including a snapshot of the pinned seats after room republication. A separate probe of `publishSeatMapSchema.safeParse` accepted two Regular seats with row label `A` and segment `0` at physical coordinates `(0,0)` and `(1,1)`, confirming the row-geometry issue in [#53 F1](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/53) against BR-15/88. The prior Playwright evidence covers venue archive guards. The complete #53 follow-up, including both archive/open-sales commit orders, remains open.
- [PR #52](https://github.com/hungnguyendz9913/CinemaBookingSystem/pull/52) remains open at `956a058` and targets `main`. Post-merge verification waits for that merge. The current `.github/workflows/ci.yml` triggers on pushes to `main`.

### Acceptance audit

| Issue #40 acceptance item | Recorded evidence and remaining work |
| --- | --- |
| Authoritative seat map and holds | BKG-01/BKG-02 integration cases plus Guest and Customer browser journeys verify pinned inventory, holds and live updates. |
| Concurrent contention, invalid selections and abuse limits | Core verifies one winner, complete Couple units, isolation, stale versions, authorization, replay and quotas. |
| REST fallback | The Customer browser test blocks the WebSocket and verifies the other client's seat update through REST. |
| Assigned API compatibility | BKG-01, BKG-02 and `/ws` have passing local contract cases. The isolated #54 resolver probe passed and actual application wiring remains in 7.2. See API design §§6 and 11.5/11.8. |
| Integrated and responsive screens | `SCR-BKG-01` is covered at 360, 768 and 1280 px. Reload and concessions routing use approved fixtures until the real `BKG-04` and checkout route land. Discovery navigation also remains a peer integration. |
| Migrations and seed data | Clean and upgrade migration cases passed, with mixed-seat and on-sale fixtures in the relevant tests. |
| Tests and CI | Local unit, integration and browser verification passed as documented above. Task 6.1 has an accepted browser evidence exception. Post-merge CI remains open. |
| OpenAPI and OpenSpec | Generated OpenAPI validation and deterministic regeneration passed. Strict OpenSpec validation passed. The acceptance audit is complete, with the remaining implementation and verification checks tracked separately. |

## 8. PR #55 review follow-up

- [x] 8.1 **RED** — Reproduce the Guest hold failure over HTTP with Supertest and verify the cookie in the Compose Playwright Guest journey. Keep a separate assertion for Secure bootstrap, creation, and replay when `COOKIE_SECURE=true`.
- [x] 8.2 **GREEN** — Use the parsed `COOKIE_SECURE` setting for both `BKG-01` bootstrap and `BKG-02` renewal. Rerun the same tests.
- [x] 8.3 **REFACTOR** — Share the cookie setting across both routes and rerun the Core and browser regressions.

Core RED for “retains the Guest cookie across bootstrap and hold creation over HTTP”: `CORE_DATABASE_URL=postgresql://seat_test:seat_test@127.0.0.1:55455/seat_test pnpm --filter ./services/core exec vitest run tests/integration/public-seat-snapshot.test.js --testTimeout=15000`. With `COOKIE_SECURE=false`, the Supertest cookie jar withheld the Secure bootstrap cookie and the hold returned 401 instead of 201. The other 19 cases passed. An initial run at the default five-second timeout also timed out in two existing cases while Compose was building.

The pre-edit `pnpm run test:e2e` attempt stopped during Core container startup. A later host Chromium run against the unchanged pre-fix Core image verified that the Guest journey submitted a hold, got 401, and displayed no countdown. The host run used isolated Compose services and mapped `cinema-web` to the published test port with Chromium's standard HTTP cookie rules. The Customer journey also exposed a sign-in race. Waiting for the post-login redirect and asserting a bearer-authenticated hold restored the Customer case on the pre-fix image.

GREEN: The same Core command passed all 20 tests, including HTTP cookie retention and Secure bootstrap, creation, and replay. The two reservation journeys passed with the corrected Core files deployed to the isolated Compose stack. The browser command was `HOSTALIASES=/tmp/dev0401-cookie-hostaliases BASE_URL=http://cinema-web:4455 MAILPIT_URL=http://127.0.0.1:4457 CLOUDINARY_CLOUD_NAME=cinema-test VITE_CLOUDINARY_CLOUD_NAME=cinema-test pnpm --filter ./e2e exec playwright test --config /tmp/dev0401-cookie-playwright.mjs --output /tmp/dev0401-cookie-browser-green seat-reservation.spec.js`. The baseline browser command used the same config and `--output /tmp/dev0401-cookie-browser-red`, with `NODE_OPTIONS=--require=/tmp/dev0401-cookie-dns.cjs` for the baseline DNS retry.

Core regression: `CORE_DATABASE_URL=postgresql://seat_test:seat_test@127.0.0.1:55455/seat_test pnpm --filter ./services/core exec vitest run tests/unit tests/integration --maxWorkers=1 --testTimeout=15000 --hookTimeout=30000` passed all 318 tests. The first attempt hit the default setup hook timeout in two suites while bringing up Compose. The web regression command `pnpm --filter ./apps/web exec vitest run --maxWorkers=1 tests/unit/live-seats.test.js tests/component/shells-and-guards.test.jsx` passed all 43 tests. Core and E2E lint and typecheck passed.

Browser regression: The same GREEN browser command with `--output /tmp/dev0401-cookie-browser-regression` and no spec filter passed all 21 journeys. The standard containerized runner remains part of the post-merge verification in 7.3.

API design §6.3 and the examples in §11.5 describe the HTTPS cookie attributes without documenting the local HTTP setting. [Ky’s review](https://github.com/hungnguyendz9913/CinemaBookingSystem/pull/55#discussion_r4994174856) applies the existing `COOKIE_SECURE` deployment setting from system architecture §9.3 to Guest cookies. Core requires the setting to be enabled in production.

### Verification after merging main

Merged `main` at `f3ffa95` into the review branch, including #52 and #54. PR #55 already targets `main`. The workflow still runs on pushes to `main`, so the GitHub Actions portion of 7.3 remains open.

The catalog E2E fixture reproduced the missing-image error before the stub was added. The 1280px journey timed out checking the image's intrinsic width, and the page showed the poster fallback. The local image stub and decoded-image assertion passed both catalog journeys on `main` before being included on the review branch.

On the merged branch, `pnpm run test:infra`, `pnpm run test:integration core` (170 tests), `pnpm run test:integration notification` (12 tests), and `node scripts/isolated.js coverage core && node scripts/workspaces.js coverage core` (366 tests, 89.90% statements and 84.50% branches) passed. Tooling (64 tests), Shared unit (102), Core unit (196), Notification unit (31), workspace lint, typecheck, build, bundle, OpenAPI, audit and strict OpenSpec validation also passed.

The first web runs hit pricing UI timeouts during container builds. The Node 22 run using `node node_modules/vitest/vitest.mjs run --maxWorkers=1` from `apps/web` also reproduced a catalog test race in “preserves SCR-ADM-07 search, genre, status, and page context when returning from SCR-ADM-08 via Back/Cancel and confirmed leave”. The old lookup by value could pick up the list's `River` search input before the editor mounted. The test expected `River Edited` and received `River`. After waiting for the editor title textbox by its accessible name, the same command with `tests/component/admin-movies.test.jsx` passed all six cases. Web lint and typecheck passed.

The full Node 22 web rerun passed all 286 tests.

Host Chromium passed all 25 journeys against the merged Compose images over the non-loopback HTTP hostname. The command was `HOSTALIASES=/tmp/dev0401-cookie-hostaliases BASE_URL=http://cinema-web:4475 MAILPIT_URL=http://127.0.0.1:4477 CLOUDINARY_CLOUD_NAME=cinema-test VITE_CLOUDINARY_CLOUD_NAME=cinema-test pnpm --filter ./e2e exec playwright test --config /tmp/dev0401-cookie-playwright.mjs --output /tmp/dev0401-merged-host-artifacts`.

The standard `pnpm run test:e2e` command also passed all 25 journeys using the containerized Playwright runner.
