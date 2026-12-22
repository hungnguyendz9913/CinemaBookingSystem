## 1. Prepare T-032-03

- [x] 1.1 Cross-check ADM-09/10 and the Key profile in doc/api-design.md against SCR-ADM-05 and BR-01/07/15/87/88/106/107. Record the existing Core migration order, route and schema locations, disposable DB, and fixture cleanup order.
  - Evidence: ADM-09 GET /api/v1/admin/rooms/{roomId}/seat-map and ADM-10 POST to its /versions child serve SCR-ADM-05 and follow doc/api-design.md §§2.1, 5.1, 11.3 and BR-01/07/15/87/88/106/107. Reuse the room router and shared schemas. Core migrations end at 202612170005; use isolated PostgreSQL 17, remove replay and seats before versions, maps, rooms and clusters.
- [ ] 1.2 Confirm the DB-REV-02 physical current marker, the replay record scope and Core schema ownership with the Core owner. Record the agreed migration and release ordering in the design. Leave affected migration work open if there is an unresolved upstream conflict. Coordinate the T-032-02 group 10 handoff and #36 pin verification.
  - Review deferred. See `design.md` under “Review for the shared Core release” for the implemented marker and replay scope and the proposed rollout. `node scripts/isolated.js integration core` on the current branch applied all seven migrations and passed 85/85 tests. Core-owner approval and shared rollout coordination remain open.

Record exact commands, scenario names and intended failures before each GREEN phase. Record passing reruns and post-refactor results. Use Vitest and Supertest through createApp on isolated Core PostgreSQL with stubbed peers and independent connections for races.

## 2. Persist room maps and immutable versions

- [x] 2.1 RED — Extend Core migration and room creation tests for exact columns, restrictive FKs, positive and unique versions, a single current marker, unique labels/positions, Couple field checks, room backfill and one map for each new ADM-06 room. Run the suite and record intended missing-schema or missing-map failures.
  - Evidence: On isolated PostgreSQL, `pnpm --dir services/core exec vitest run tests/integration/seat-map-migration.test.js` failed both migration cases on missing seat_maps. `pnpm --dir services/core exec vitest run tests/integration/screening-room.test.js -t 'creates an unpublished'` likewise failed the required room-map schema assertion after a successful room creation.
- [x] 2.2 GREEN — Add reversible seat_maps, seat_map_versions and seats migrations after screening_rooms. Backfill existing rooms and create maps in the ADM-06 transaction. Run the same tests for both existing and new rooms.
  - Evidence: Reran seat-map-migration and screening-room integration tests together on isolated PostgreSQL. All 19 passed, including the real ADM-06 insert and empty map.
- [x] 2.3 REFACTOR — Review index names, constraints and release ordering against doc/database-design.md §§2.3, 5.1 and 6.1. Run fresh and populated up/down/up in disposable DBs and rerun migration and room tests.
  - Evidence: Disposable migration test ran down/up with an existing room. A fresh seat-map migration and migrated room regressions passed. Reviewed index and reverse dependency order.

## 3. Protect both operations and read the current layout

- [x] 3.1 RED — Run Vitest DTO assertions and Supertest for ADM-09/10 missing and revoked auth, Customer/Staff/Manager, no-store and invalid UUID. Test missing-room and unpublished ADM-09, current-only selection, stable physical order and old versions retained in the DB. Capture missing route and projection failures.
  - Evidence: `pnpm --dir services/core exec vitest run tests/integration/seat-map.test.js --reporter=dot` returned 404 instead of 401 for both guard cases and 404 instead of 200 for ADM-09.
- [x] 3.2 GREEN — Mount guarded room layout routes using existing middleware. Implement ADM-09 with a consistent version and seat snapshot. Rerun authorized reads, 401/403/404/422 and denial-without-write cases.
  - Evidence: ADM-09 empty/current-only and missing/invalid cases, both Admin protection matrices and no-store passed on isolated PostgreSQL. The Core focused integration rerun passed 36/36 across seat-map, migration, room and auth/RBAC.
- [x] 3.3 REFACTOR — Review the read projection and middleware order. Rerun seat-map reads, auth/RBAC and screening-room regressions.
  - Evidence: Reviewed shared route guards and the repeatable-read layout snapshot. Focused migration, room, seat-map and auth/RBAC regression passed 36/36.

## 4. Validate ADM-10 input and geometry

- [x] 4.1 RED — Run Vitest schema and pure validation cases for required nullable expectedVersion, bounds and whitespace, unknown fields, empty layouts, duplicate labels and positions, physical order, gaps and Couple cardinality, adjacency, row/segment boundaries and nullability. Use Supertest to verify 422 and preserved snapshots for invalid geometry.
  - Evidence: Same Core command returned 404 instead of validation 422. `pnpm --dir packages/shared exec vitest run tests/seat-map.test.js --reporter=dot` exercised 34 cases and reached absent geometry, shape and key schemas.
- [x] 4.2 GREEN — Implement shared request validation and pure layout checks, using existing request parsing for malformed JSON and content type. Rerun valid Regular/VIP/Couple, boundary and invalid-layout cases against the same fixtures.
  - Evidence: Shared geometry and schema suite passed 34/34. Supertest invalid positions, Couple groups, malformed JSON and content type returned the expected 400/422. Added a valid mixed layout with Couple persistence and deterministic physical order.
- [x] 4.3 REFACTOR — Review deterministic validation and consistent storage bounds. Rerun schema and API validation suites and verify rejected writes preserve room and layout state.
  - Evidence: Verified PostgreSQL integer limits, deterministic segment checks and no version writes after invalid input. Shared and API validation suites passed, with latest focused API and OpenAPI rerun 23/23.

## 5. Publish and serialize version changes

- [x] 5.1 RED — Run Supertest for first publication, missing room, replacement, stale version, old-version preservation, different-key contention, and a persistence fault after marker change. Assert one current version and no partial snapshot on failure.
  - Evidence: Same Core command returned 404 instead of 201 on initial publication and 404/404 instead of 201/409 on different-key contention. Recheck rollback after basic publishing is executable.
- [x] 5.2 GREEN — Implement room-locked version comparison and one transaction for the marker, version and slots. Rerun with independent connections and a real constraint or controlled fault. Verify 201, 409 LAYOUT_VERSION_CONFLICT, original snapshot retention and clean rollback.
  - Evidence: First/replacement and different-key contention passed with one current version. A real seats CHECK fault produced 500 while preserving the old snapshot and leaving the request retryable.
- [x] 5.3 REFACTOR — Review transaction order and queries. Rerun concurrent publication, rollback, history and ADM-09 snapshot tests.
  - Evidence: Reviewed room lock, 500-slot batched inserts in the same transaction, and history preservation. Same tests passed for concurrent publication, retained versions, rollback and reads.

## 6. Make publication replay durable

- [x] 6.1 RED — Run Vitest for key bounds, canonical object field order and expiry. Run Supertest for missing/malformed keys, revoked replay, same-key concurrency, replay after later publication, changed payload, different principal and room, elapsed 24 hours, stale-outcome replay and retry after rollback.
  - Evidence: After first and replacement publications worked, `pnpm --dir services/core exec vitest run tests/integration/seat-map.test.js --reporter=dot` returned 409 instead of original 201 on replay, and concurrent identical requests returned 201/409 instead of 201/201. The expiry test reached the missing replay table. Shared key bounds were exercised separately in tests/seat-map.test.js.
- [x] 6.2 GREEN — Persist scoped replay metadata and outcome in the same transaction. Resolve valid replay before comparing versions. Rerun expiry with controllable database timestamps, scope isolation, two-connection concurrency and persistence after service recreation.
  - Evidence: Focused Supertest passed valid key bounds, replay after later publication and service recreation, altered body conflict, same-key contention, principal/room isolation, expiry, stale-outcome replay and retry after rollback. Object key order is ignored by PostgreSQL JSONB equality.
- [x] 6.3 REFACTOR — Review bounded expiry cleanup, error mapping and transaction scope. Rerun unit and API replay suites, verify unchanged layout/version counts on duplicate attempts, and verify no successful outcome survives a rollback.
  - Evidence: Reviewed replay write in the publication transaction and bounded per-room cleanup. Same suite verified one version after concurrent retries, and retry success with the original key after a failed transaction.

## 7. Use the published version in room readiness

- [x] 7.1 RED — Run T-032-02 group 10 tests against the real ADM-10 path for pre-migration and newly created rooms, first/replacement publication, archived room and parent, and page totals and list/detail/rename parity. Record unpublished-projection failures.
  - Evidence: `pnpm --dir services/core exec vitest run tests/integration/seat-map.test.js -t 'room readiness'` published version 1 for a genuinely backfilled room, then failed the intended ADM-07 assertion (null/false instead of 1/true).
- [x] 7.2 GREEN — Replace the temporary unpublished Room projection with the real current version and readiness. Use a set-based room read with one row per room. Rerun the test matrix with its original fixtures.
  - Evidence: The backfilled/new-room test now passes against real ADM-10: first/replacement layout numbers, archived flags, list total/no duplicates and detail/rename equality.
- [x] 7.3 REFACTOR — Review the room join and remove the temporary projection. Rerun both changes' suites. Attach evidence to T-032-02 group 10 and update its checks only when the full matrix and QA reruns pass.
  - Evidence: Removed the unpublished-only projection. List totals count rooms before a set-based current-version join. Room and publication suite passed 36/36 with migration and RBAC regressions. T-032-02 tracking follows the full QA reruns.

## 8. Publish OpenAPI

- [x] 8.1 RED — Run contract tests for ADM-09/10, Admin bearer security, UUID path parameters, the Idempotency-Key header, required nullable expectedVersion, layout examples and applicable status codes. Record missing contract assertions.
  - Evidence: `pnpm --dir services/core exec vitest run tests/unit/seat-map-openapi.test.js` failed on missing ADM-09/10 and Key parameter.
- [x] 8.2 GREEN — Register the operations and extend the shared error enum for missing contracted codes. Generate Core OpenAPI and regenerate other generated contracts if they consume the changed enum. Rerun contract tests and validate examples against runtime response schemas.
  - Evidence: Core and Notification regenerated after adding the shared error codes. Core response/header tests and the runtime response comparisons passed.
- [x] 8.3 REFACTOR — Verify deterministic regeneration and run `pnpm -r --if-present run check:openapi`. Compare 200/201 and error shapes against Supertest outcomes.
  - Evidence: Both YAML regeneration hashes were stable. Redocly passed through `pnpm -r --if-present run check:openapi`. Focused contract tests passed 11/11.

## 9. Verify independent work and hand off

- [x] 9.1 Verify QA-01 unit cases per affected module and QA-02 success/error coverage per route. Run `pnpm run test:unit` and `node scripts/isolated.js integration core` and record counts.
  - Evidence: `pnpm run test:unit` passed 117 Core, 61 shared, 31 Notification and 46 web tests. Layout validation/key cases passed 34/34 and seat-map OpenAPI tests passed 11/11. `node scripts/isolated.js integration core` passed 85/85 with success and error cases for ADM-09/10.
- [x] 9.2 Run `node scripts/isolated.js coverage core` and `node scripts/workspaces.js coverage core`. Record all four metrics and the gates from doc/system-architecture.md §10.3.
  - Evidence: `node scripts/isolated.js coverage core` passed 202/202. `node scripts/workspaces.js coverage core` passed. Coverage was 91.13% lines, 90.11% statements, 83.36% branches and 95.79% functions, all above the 60% gates.
- [x] 9.3 Run `pnpm run lint`, `pnpm run typecheck`, `pnpm run test:e2e` and `openspec validate add-seat-map-publication --strict`. Record existing Playwright coverage and provide persisted room IDs, empty and published layouts and request examples for T-032-05.
  - Evidence: Workspace lint and typecheck passed. `pnpm run test:e2e` passed all three existing Auth and Shell journeys on Compose. Both OpenSpec changes passed strict validation. T-032-05 can use ADM-06 for the room ID, ADM-09 for the unpublished/current layout, and the ADM-10 examples for first and replacement publication; the editor journey remains in T-032-05.

## 10. Verify real showtime pins with #36

The #36 migration and OPS-02/SH-01 path are now available on `main`.

- [x] 10.1 RED — With the real SH-01 path and migrations, add a failing acceptance case proving an existing showtime keeps its pinned ID and seats across a new publication while a subsequent showtime pins the new version. If it already passes, record that evidence and skip unnecessary code changes.
  - `pnpm --dir services/core exec vitest run tests/integration/venue-showtime.test.js --hookTimeout=30000` passed against isolated migrated PostgreSQL. OPS-02 pinned the first draft to V1 with the two original physical seat references and Couple metadata. The next OPS-02 request pinned V2 after ADM-10 publication, and the first draft and all its seat references stayed unchanged.
- [x] 10.2 GREEN — If needed, coordinate SH-01 pin reads with the #36 owner and rerun the same real-schema tests. Preserve immutable historic versions and avoid any publication-side update to showtime rows.
  - The new regression passed on the existing production paths. No scheduling or publication changes were needed for version pinning.
- [x] 10.3 REFACTOR — Review transaction boundaries against the implemented #36 path. Rerun seat-map, room and scheduling integration tests and group 9.
  - Reviewed the room lock used by publication and the catalog locks used by scheduling. The focused Core rerun from `add-cinema-cluster-api` task 7.3 passed 86/86. `node scripts/isolated.js coverage core` passed 469/469, and `node scripts/workspaces.js coverage core` passed with 92.12% lines, 90.59% statements, 85.16% branches and 94.94% functions. Lint, typecheck, build, OpenAPI and bundle checks passed. See `add-venue-admin-screens` task 10.1 for all 14 Compose browser regressions. Owner confirmation of the physical design and rollout remains in 1.2.

## 11. Reject segments spanning physical rows (#53 F1)

- [x] 11.1 RED — Reproduce a diagonal two-seat segment in shared Vitest and Core ADM-10 integration. Record pre-fix results under BR-15/88 and doc/api-design.md §5.1.
  - `pnpm --dir packages/shared exec vitest run tests/seat-map.test.js` failed only `rejects a segment spanning more than one physical row` (accepted the payload).
  - With `CORE_DATABASE_URL` pointing to disposable PostgreSQL 17 with `btree_gist`, `pnpm --dir services/core exec vitest run tests/integration/seat-map.test.js` failed only `ADM-10 rejects a segment across physical rows and leaves the current layout intact` (returned 201 instead of 422).
- [x] 11.2 GREEN — Reject seats on different physical rows within a segment. Rerun both cases and verify a rejected publication preserves the current layout.
  - The same commands passed all 35 shared cases and all 13 ADM-09/10 integration cases. The diagonal segment returned 422 and left the published layout and version count intact.
- [x] 11.3 REFACTOR — Rerun layout, Couple, replay, and seat-map editor regressions, including Compose Playwright.
  - The shared suite passed 138/138, Core coverage run passed 469/469, and `pnpm --dir apps/web exec vitest run --maxWorkers=2` passed 383/383. The two seat-map editor browser journeys passed in the 14-test Compose run. The validator change applies to publication requests; prior layout responses remain readable through ADM-09.
