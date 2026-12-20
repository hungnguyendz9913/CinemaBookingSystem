For each behavior, record the test names, exact command and observed RED failure before editing production code. Rerun the same tests for GREEN, then run the affected regression suites after REFACTOR. Leave checks open when a dependency or environment blocks verification.

## 1. Core scheduling and reads — T-036-01

- [x] 1.1 RED — Test OPS-01, OPS-03 and OPS-05 for local date boundaries, stable sort, pagination, invalid filters, Staff response shape, Manager cluster isolation, Admin access and eligible movie and room options. Use isolated PostgreSQL fixtures with two clusters and distinct active and archived catalog records.
- [x] 1.2 GREEN — Implement scoped reads and options against the approved catalog schema and rerun the same tests.
- [x] 1.3 REFACTOR — Review shared authorization and query behavior. Rerun Core unit and integration suites.
- [x] 1.4 RED — Test OPS-02 and OPS-04 for create/edit success, Staff write denial, out-of-scope destination rooms, adjacent intervals, a concurrent same-room conflict, layout pinning, protected edits and room-move rollback.
- [x] 1.5 GREEN — Implement transactional create and edit with coordinated migrations, then rerun the same tests. Confirm concurrent overlaps leave one successful write and one `409 SHOWTIME_OVERLAP`.
- [x] 1.6 REFACTOR — Review guard reuse and migration order. Rerun Core unit and integration suites, then verify the schedule and layout scenarios against the merged #32 and #33 schema when available.

## 2. Core lifecycle and permissions — T-036-02

- [x] 2.1 RED — Add Vitest transition and eligibility cases, and isolated PostgreSQL/Supertest cases for OPS-06 state, authorization, archive and timing errors, retry behavior, and atomic expiry and seat release. Record names, commands and intended failures. Follow the upstream timing finding in design.md before coding the affected guards.
- [x] 2.2 GREEN — Implement OPS-06 with rechecked authorization, transaction-scoped eligibility and replay handling. Coordinate expiry and seat invalidation with #30. Run and record the same passing tests.
- [x] 2.3 REFACTOR — Review consistency between response eligibility and write guards. Rerun Core unit and integration suites and record the outcomes.

## 3. Showtimes list and scheduling forms — T-036-03

- [x] 3.1 RED — Add React Testing Library checks for role-specific controls, filters, list restoration, scheduling options, validation and overlap feedback. Write the Compose Playwright Manager scheduling and Staff read-only journeys and record the intended failures for each applicable layer.
- [x] 3.2 GREEN — Implement SCR-OPS-01 and SCR-OPS-02 with approved Figma designs and OPS-01–05, covering loading, empty, error and success states. Rerun the component checks and scheduling journeys and record the results.
- [x] 3.3 REFACTOR — Review keyboard interactions, accessible error feedback and supported viewports. Rerun component and Playwright journeys and record the results.

## 4. Showtime details and lifecycle controls — T-036-04

- [x] 4.1 RED — Add React Testing Library checks for read-only Staff details, eligible actions, confirmation and stale state. Add a Playwright Manager lifecycle journey at the applicable test layer and record the expected failure from running each suite.
- [x] 4.2 GREEN — Implement SCR-OPS-03 with OPS-03 and OPS-06, confirmation, retry and detail refresh behavior. Rerun the same checks and record the results.
- [x] 4.3 REFACTOR — Review keyboard interactions, responsive detail layout and error recovery. Rerun the affected suites and record the results.

## 5. Acceptance verification

- [x] 5.1 Generate Core OpenAPI and compare all six operations with API design §§5.4 and 11. Run OpenAPI lint and confirm a second generation produces no changes.
- [ ] 5.2 On an isolated database upgraded from the merged foundation, run migrations and load the approved test fixture or demo seed. Verify the three screens and six endpoints against the final dependency schema, then run the project checks below and confirm the required CI check passes.

## 6. Unsaved showtime editor changes — PR #52

- [x] 6.1 RED — Reproduce dirty breadcrumb, cancel and browser-back navigation in the Web component suite and reproduce the breadcrumb exit in Chromium. Add breadcrumb discard and Escape coverage to the Compose Manager journey. Follow `doc/ui-states.md` COMMON-09 and `doc/screen-specification.md` SCR-OPS-02.
- [x] 6.2 GREEN — Use the shared confirmation for in-app exits. Rerun the component and local Chromium checks for keeping edits, discarding them to the intended destination and saving directly to detail.
- [x] 6.3 REFACTOR — Rerun Web regressions and the Compose browser journey after reviewing focus, route state and save handling. The guard is UI behavior covered by component and browser tests.

### Unsaved showtime editor evidence

- Component RED — `pnpm --filter ./apps/web exec vitest run tests/component/shells-and-guards.test.jsx -t 'guards dirty showtime navigation'` failed all three cases. Breadcrumb and browser back navigated to the list without a dialog. Cancel called `window.confirm`, and the expected shared dialog was absent.
- Browser RED — `pnpm run test:e2e` stopped before Playwright because the Docker CLI could not reach a Linux engine in WSL. A local Chromium check against Vite with fixture API responses (`CINEMA_PR52_CHROMIUM="$HOME/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell" node /tmp/cinema-pr52-browser.cjs`) reached the dirty create form and reproduced the breadcrumb returning to the list without a dialog.
- GREEN — `pnpm --filter ./apps/web exec vitest run tests/component/shells-and-guards.test.jsx -t 'guards dirty showtime navigation|preserves Manager scheduling input|returns a list-origin edit'` passed all five cases, including save after overlap and clean cancel. The same local Chromium check passed initial safe-button focus, Escape, focus return, retained edits and explicit discard.
- REFACTOR — `VITEST_MAX_WORKERS=2 pnpm run test:unit` passed 198 Web, 148 Core, 81 Shared and 31 Notification tests. Web and E2E lint and typecheck passed. Web build, bundle check and the local Chromium check passed after review. No API behavior changed.
- Compose regression — After Docker Desktop's Linux engine restarted, `pnpm run test:e2e` reached the stack but Core timed out at its healthcheck while runtime pnpm was fetching dependencies. `PATH=/tmp/cinema-pr52-compose-tools:$PATH pnpm run test:e2e` passed all 19 tests on a fresh Compose stack, including the Manager/Staff journey with breadcrumb discard, Escape and focus restoration. The temporary wrapper starts Core and Notification with the installed Knex and Node executables and runs the installed Playwright CLI directly.

### Verification commands

| Scope | Command |
| --- | --- |
| Core unit tests | `pnpm --filter ./services/core run test:unit` |
| Web unit and component tests | `pnpm --filter ./apps/web run test:unit` |
| Core API and migrations | `node scripts/isolated.js integration core` |
| Core coverage gate | `node scripts/isolated.js coverage core` followed by `node scripts/workspaces.js coverage core` |
| Browser journeys | `pnpm run test:e2e` |
| Core OpenAPI | `pnpm --filter ./services/core run openapi:generate` followed by `pnpm --filter ./services/core run check:openapi` |
| Workspace checks | `pnpm run lint`, `pnpm run typecheck`, `pnpm run test:unit`, `pnpm run build`, and `pnpm --filter ./apps/web run check:bundle` |

### Apply evidence

- OPS-01/05 RED — `CORE_DATABASE_URL=postgresql://core_role@127.0.0.1:55447/core_db pnpm --filter ./services/core exec vitest run tests/integration/showtime-reads.test.js`. On isolated PostgreSQL 17 the 13 cases ran, and each received the fallback 404 where the read contracts required 200, 403 or 422. Task 1.1 also covers OPS-03 and remains open.
- OPS-01/05 GREEN — Reran the same command and all 13 cases passed with the router mounted in the integration fixture.
- OPS-01/05 REFACTOR — Core typecheck and lint passed. `pnpm --filter ./services/core run test:unit` passed 46 tests, and `CORE_DATABASE_URL=postgresql://core_role@127.0.0.1:55447/core_db pnpm --filter ./services/core run test:integration` passed 55 tests, including the 13 new cases.
- At this stage, OPS-03 still needed management eligibility and a lifecycle timing decision. The first OPS-01/05 tests ran against a contract-shaped router fixture. See the Core app registration evidence below for the subsequent production wiring. Tasks 1.1–1.3 remain open for OPS-03.

### Showtime migration evidence

- RED — `CORE_DATABASE_URL=postgresql://core_role@127.0.0.1:55447/core_db pnpm --filter ./services/core exec vitest run tests/integration/showtime-migration.test.js`. The Core foundation and reference-key fixtures migrated successfully. All 12 assertions failed before the draft was added, with `showtimes` absent and PostgreSQL returning `42P01` for dependent inserts.
- GREEN/REFACTOR — Retested using the same command after adding the PostgreSQL migration draft. All 12 tests passed, including the concurrent exclusion constraint and rollback/reapply. Core lint, typecheck and the full isolated PostgreSQL 17 integration suite passed (67 tests).
- The original test applied the draft from Knex's optional `pending/` directory with fixture catalog tables. See the rebase evidence below for the production migration now exercised by that suite.

### Draft scheduling evidence

- RED — `CORE_DATABASE_URL=postgresql://core_role@127.0.0.1:55447/core_db pnpm --filter ./services/core exec vitest run tests/integration/showtime-migration.test.js`. The migration tests passed, and all five new scheduling cases failed at the missing draft creation operation.
- Seat initialization RED — The same suite produced two intended failures before seat writes were added. The draft had no seats, and a forced seat constraint failure did not roll back the draft.
- Draft scheduling GREEN/REFACTOR — The Core integration suite passed 73 tests on isolated PostgreSQL 17. The scheduling cases verify scope, current-layout pinning, duration, overlap, archive checks, seat initialization and rollback. OPS-02 still needs the management detail response and HTTP integration, and its production migration depends on the catalog and booking/seat tables.
- Docker verification — The infrastructure suite passed, including database isolation and data persistence across PostgreSQL container replacement. Web unit/component tests passed (46). The first browser run stopped at Core's Compose readiness check, before Playwright started.
- Current Docker checks — `pnpm run test:integration core` passed 73 tests on the current code. `pnpm run test:integration notification` passed 12 tests. Core, Notification, shared and Web unit/component suites passed in Docker (46, 31, 27 and 46 tests respectively).
- Existing browser journeys — All three passed using a temporary local Compose startup override and cached Chromium on the WSL host. The unmodified Docker suite failed readiness when pnpm attempted to reinstall dependencies in the runtime containers. The temporary override got the stack healthy, but the pinned browser download was too slow to finish, so the browser results use the stated fallback. These are the existing auth/shell journeys and do not verify the showtime screens.

### Schedule edit evidence (OPS-04 repository)

- RED — `CORE_DATABASE_URL=postgresql://core_role@127.0.0.1:56477/core_db pnpm --filter ./services/core exec vitest run tests/integration/showtime-migration.test.js`. PostgreSQL 17 ran all 26 tests. The eight new `schedule edits` cases failed because `repository.editSchedule` was missing. The other 18 passed. The cases cover format-only edits, rescheduling, layout replacement, source/destination scope, historical references, live and confirmed booking protection, started status and overlap rollback.
- GREEN — The same command passed all 26 tests.
- REFACTOR — `CORE_DATABASE_URL=postgresql://core_role@127.0.0.1:56477/core_db pnpm --filter ./services/core run test:integration` passed 81 tests. The official Compose coverage commands `node scripts/isolated.js coverage core` and `node scripts/workspaces.js coverage core` passed with 127 Core tests, 89.95% line coverage and 83.4% branch coverage. The fixture suite verifies stored schedule, layout and seat-version changes. HTTP registration and resync integration remain open.

### Operations screens evidence

- Component RED — `pnpm --filter ./apps/web exec vitest run tests/component/shells-and-guards.test.jsx -t 'Showtime operations'`. The three new cases failed on the missing list heading, scheduling options and lifecycle action. They cover Staff filter restoration and read-only details, Manager draft save with preserved overlap input, and confirmed action submission with stale-state refresh.
- Component GREEN — The same command passed all three cases.
- Keyboard RED — A temporary Playwright Chromium check against Vite and stubbed OPS responses opened the lifecycle dialog with a Manager account. Pressing Escape closed the dialog but left focus outside the originating action button. The same run rendered all three screens at 1280, 768 and 360 CSS pixels without page-wide overflow and loaded their content icons at their intrinsic sizes.
- Cancel navigation RED — `pnpm --filter ./apps/web exec vitest run tests/component/shells-and-guards.test.jsx -t 'returns a list-origin edit'` failed to find the list heading because cancel navigated to detail when editing from a filtered list.
- Cancel navigation GREEN — The same command passed after retaining the editor's list origin.
- Admin room labels RED — `pnpm --filter ./apps/web exec vitest run tests/component/shells-and-guards.test.jsx -t 'same-named scheduling rooms'` failed because neither room option showed its cinema name.
- Admin room labels GREEN — The same command passed using cinema labels from ADM-01 (API design §5.1).
- Keyboard GREEN — Reran the temporary Playwright check on the built SPA at 1280, 768 and 360 CSS pixels. Escape returned focus to the originating lifecycle button. The fixture-backed check also confirmed the three screens fit the viewport and their content icons loaded at intrinsic sizes. The screens retain the shared operations shell and display fields supplied by OPS-01/03/05. The detail displays scheduled end in the Figma summary slot for booked-seat count, which OPS-03 does not supply.
- Browser RED — `pnpm run test:e2e` passed the three existing auth/shell journeys. The new Manager/Staff journey failed waiting for the create-showtime link before the web routes were added.
- Browser verification blocked — On the new web routes `pnpm run test:e2e` stopped at Core's Compose healthcheck while runtime pnpm attempted to reinstall dependencies. The same isolated stack with a temporary override using the already installed Knex and Node executables passed the three existing auth/shell journeys. The new journey reached the editor, then failed waiting for the movie option. OPS-05 is still unmounted pending catalog migrations, and the merged baseline cannot supply the scheduling seed data. No browser completion check is marked done.
- Regression checks — `pnpm run test:unit` passed (51 Web tests, 46 Core tests, 31 Notification tests and 27 shared tests). `pnpm run lint`, `pnpm run typecheck`, `pnpm run build` and `pnpm --filter ./apps/web run check:bundle` passed.

### Dependency migration verification

- Before the rebase, PostgreSQL 17 rejected `202612190004_create_venue_layouts_and_showtimes.js` from #33 (`0cb4155`) with `42P07 relation "screening_rooms" already exists` after #32 (`684c541`). #33 was subsequently rebased onto #32 in PR #51 (`150eed4`). PR #50 supplies the venue migrations and PR #51 supplies `202612190004_create_showtimes.js`, including the layout foreign key and the room exclusion constraint. At that point the booking and per-showtime seat schema was still pending.
- Rebase regression evidence before reconciliation. `CORE_DATABASE_URL=postgresql://core_role@127.0.0.1:55173/core_db pnpm --filter ./services/core exec vitest run tests/integration/showtime-migration.test.js tests/integration/showtime-reads.test.js` passed 13 read tests and stopped the 26 migration tests at the old fixture's duplicate `movies` table. `pnpm --filter ./apps/web exec vitest run tests/component/shells-and-guards.test.jsx -t 'Showtime operations'` stopped before test collection because the restored patch duplicated #32's `idempotencyKey` parameter.
- Rebase regression checks after reconciliation. Both commands passed, with 39 Core tests and five Web component tests. The scheduling suite applies the real venue, movie, and showtime migrations and tests rolling back and reapplying PR #51's showtime migration. Booking and per-showtime seat tables still use isolated #30-shaped fixtures. The Web client uses the idempotency header handling already supplied by PR #50.
- Rebased Core regression. With `CORE_DATABASE_URL=postgresql://core_role@127.0.0.1:55173/core_db`, `pnpm --filter ./services/core run db:migrate` applied all 11 migrations and `pnpm --filter ./services/core run test:integration` passed all 136 tests.

### Core app registration (OPS-01 and OPS-05)

- RED — `CORE_DATABASE_URL=postgresql://core_role@127.0.0.1:59295/core_db pnpm --filter ./services/core exec vitest run tests/integration/showtime-reads.test.js`. All 14 cases ran against the actual Core app with bearer tokens and received the fallback `404` instead of the expected auth, validation, or success responses.
- GREEN — The same command passed all 14 cases after mounting the routes with Core authentication and cinema scope. Generated OpenAPI now documents OPS-01 and OPS-05.
- Regression — With the same database URL, `pnpm --filter ./services/core run db:migrate` applied 11 migrations and `pnpm --filter ./services/core run test:integration` passed 137 tests. Lint, typecheck, OpenAPI lint and repeat generation passed. The latest reported `pnpm run test:e2e` exited 1 after the Compose stack became healthy. Full Manager/Staff acceptance remains open.

### Shared schema and lifecycle continuation

- The owner approved API Design §5.4 as the timing decision and authorized the shared booking/seat schema from Database Design §§2.4–2.5 in #36 for reuse by #30.
- Lifecycle policy RED — `pnpm --filter ./services/core exec vitest run tests/unit/showtime-lifecycle.test.js` ran ten policy cases. The baseline denied every action and failed eight cases covering available actions, exact timing boundaries, archive and layout blocks. Two invalid-state cases passed.
- Shared schema RED — `CORE_DATABASE_URL=postgresql://core_role@127.0.0.1:62054/core_db pnpm --filter ./services/core exec vitest run tests/integration/showtime-migration.test.js` ran 27 cases. Fourteen existing showtime constraints passed and 13 failed because the production sequence lacked the shared booking and seat tables.
- Shared schema and policy GREEN — The migration suite and policy suite passed all 37 cases against PostgreSQL 17 with the production shared schema.
- HTTP RED — `CORE_DATABASE_URL=postgresql://core_role@127.0.0.1:62054/core_db pnpm --filter ./services/core exec vitest run tests/integration/showtime-migration.test.js` ran 31 cases against the migrated Core app. The four new cases for authenticated create/detail/update, overlap, lifecycle/replay, and archived/missed drafts failed on the fallback `404`. The other 27 passed.
- HTTP GREEN — The four scenarios passed on rerun with the production routes. The lifecycle case forces a seat-release failure to verify atomic rollback, then retries the same key concurrently and verifies the original result and single seat-version increment.
- Core regression — `CORE_DATABASE_URL=postgresql://core_role@127.0.0.1:62054/core_db pnpm --filter ./services/core run test:integration` passed all 142 cases after updating existing rollback tests to reverse the new dependent tables before their parent migrations.
- Browser regression RED — `pnpm run test:e2e` started the full Compose stack and returned HTTP 429 during the seat-map stale-write assertion and the showtime fixture login. The shared E2E browser address exhausted Core's global request budget before the Manager/Staff workflow could run.
- Browser fixture verification — The Manager/Staff journey passed with host Chromium against the updated Core app, the React app and an isolated PostgreSQL 17 database. The Admin fixture publishes a usable room layout through ADM-06/10 before the Manager creates the draft and opens sales.
- Web regression — `pnpm --filter ./apps/web exec vitest run --maxWorkers=2` passed all 194 tests. This run includes the showtime editor's required-field feedback, overlap recovery, filter restoration, Staff permissions and stale lifecycle handling.
- Replay refresh RED — `pnpm --filter ./apps/web exec vitest run tests/component/shells-and-guards.test.jsx -t 'refreshes current detail after replaying'` reproduced the UI retaining the original on-sale response after a successful retry even though Core now returned started.
- Compose lifecycle RED — With the isolated E2E rate limit raised, ten browser tests passed. The Manager created the draft but opening sales never displayed the confirmation dialog. `pnpm --filter ./apps/web exec vitest run tests/component/shells-and-guards.test.jsx -t 'uncertain lifecycle result over HTTP'` reproduced the missing dialog and confirmed that `crypto.randomUUID` was unavailable over HTTP.
- Lifecycle retry GREEN/REFACTOR — The HTTP component regression now opens the dialog with a valid key, retries with the same key after a network failure, and refreshes the current status after receiving the original replay response. Seat-map editing and showtime transitions use the same browser key generator. Run `pnpm --filter ./apps/web exec vitest run --maxWorkers=2` to reproduce the 195 passing Web tests.
- Venue handoff — The eight BR-106 venue tests now create an isolated venue and published room for each case. OPS-02 and OPS-06 prepare the referenced draft, on-sale and started states. The first host run exposed ambiguous selectors for an eligibility label and a cluster edit link. Both use the intended label or row after the fixture run, and the host Chromium rerun passed all 12 venue and showtime tests against migrated PostgreSQL 17.
- Compose venue regression RED — `pnpm run test:e2e` completed the protected room archive attempt with the expected `409 CATALOG_IN_USE`, then Core returned `429` from session refresh on reload. The additional active venue tests exceeded the isolated browser's shared refresh budget of 60 requests.
- Compose browser GREEN — `pnpm run test:e2e` passed all 19 cases on a fresh PostgreSQL 17 stack, including the Manager/Staff workflow and all eight venue archive cases. The isolated runner raises the global and refresh budgets for the shared browser address. Standard startup retries stopped at Core's health check during pnpm dependency installation. The passing run used a temporary Compose override to invoke installed Knex and Node directly for Core and Notification startup.
- Rebased QA — `node scripts/isolated.js coverage core` and `node scripts/workspaces.js coverage core` passed all 290 Core tests with 93.3% lines and 85.34% branches. Lint, typecheck, workspace build, bundle gate and OpenSpec validation passed. The Core OpenAPI documents all six operations; Redocly passed and regeneration kept the same file checksum.
- Workspace QA — `VITEST_MAX_WORKERS=2 pnpm run test:unit` passed 195 Web, 148 Core, 81 Shared and 31 Notification tests. The default worker count caused Web timing failures on the concurrently loaded local runner. `pnpm run test:tooling` passed 63 cases, `pnpm run test:infra` verified database isolation and persistence, and `pnpm run audit:ci` passed.
- Shared seat-version boundary — OPS-04 advances the committed version on a room move. OPS-06 advances it when expiry releases seats. The booking seat snapshot and WebSocket feed will consume these committed changes in #30.
- GitHub acceptance remains pending — PR #52 targets the open catalog PR #51. The repository's CI workflow runs on pushes to `main`, so the GitHub result remains pending for task 5.2.
