## 1. Prepare T-032-02

- [x] 1.1 Compare doc/api-design.md §§2, 5.1 and 11.3 ADM-05–08 with SCR-ADM-03/04 and BR-106/107. Record the route matrix, available Core migration number, isolated database and fixture cleanup order.
  - Evidence: ADM-05 GET and ADM-06 POST /api/v1/admin/cinema-clusters/{clusterId}/rooms serve SCR-ADM-03 and room creation in SCR-ADM-04. ADM-07 GET and ADM-08 PATCH /api/v1/admin/rooms/{roomId} serve SCR-ADM-04. Cross-checked doc/api-design.md §§2, 5.1, 11.3 and BR-106/107. Next migration 202612170005. Use disposable Core PostgreSQL and remove dependent fixtures before rooms and clusters.
- [x] 1.2 Record the actual availability of T-032-03 publication and #36 SH-02. Run independent groups 2–9 first. Keep groups 10 and 11 open separately until their prerequisites exist.
  - Evidence: Core has no seat-map or showtime migrations and no ADM-10 or SH-02 handler. Verify the unpublished projection and controlled showtime references locally. Groups 10 and 11 require T-032-03 and #36 respectively.

For every RED record test names, exact commands and intended failures before production edits. Setup failures do not count. For GREEN record passing reruns of the same tests. For REFACTOR record changes or review findings and affected suite results. Leave blocked phases unchecked. Use Vitest and Supertest through createApp with isolated Core PostgreSQL, stubbed peers and independent connections for races.

## 2. Persist rooms (doc/database-design.md §2.3)

- [x] 2.1 RED — Extend migrations-and-seed integration tests for the required table, UUID, defaults, lengths, parent FK, delete restriction and unique pair. Run and record the missing schema assertion.
  - Evidence: `pnpm --dir services/core exec vitest run tests/integration/screening-room-migration.test.js` on disposable PostgreSQL failed the intended table assertion (hasTable false).
- [x] 2.2 GREEN — Add the reversible screening_rooms migration and isolated cluster/room fixtures. Rerun schema tests including same name across different clusters.
  - Evidence: Same migration command passed 1/1 with FK, unique name scope, generated IDs and defaults.
- [x] 2.3 REFACTOR — Review teardown in reverse FK order. Verify up/down/up in a disposable DB and rerun migration, seed and cluster integration tests.
  - Evidence: On the disposable database, Knex migrate:down then migrate:up for 202612170005 both succeeded. Vitest screening-room-migration, migrations-and-seed and cinema-cluster passed 16/16; temporary fixtures remove rooms before parent clusters.

## 3. Protect ADM-05–08

- [x] 3.1 RED — Run parameterized Supertest requests on all four paths for missing and revoked credentials, Customer, Staff and Manager. Assert 401/403 codes before lookup and unchanged rows. Capture missing guard failures.
  - Evidence: `pnpm --dir services/core exec vitest run tests/integration/screening-room.test.js tests/unit/screening-room.test.js tests/unit/screening-room-openapi.test.js --reporter=dot` exercised four access cases. Room GET/PATCH returned 404 instead of 401. Existing cluster-prefix middleware already guarded the two nested URLs.
- [x] 3.2 GREEN — Mount both path families with existing authentication and Admin authorization. Rerun the denial matrix including unknown resource IDs.
  - Evidence: The guarded route families passed the missing/revoked/wrong-role matrix on existing and unknown resources. Final focused Vitest run passed 66/66 across room unit/API/OpenAPI, auth-rbac-scope and cinema-cluster suites.
- [x] 3.3 REFACTOR — Review middleware order and error envelopes. Rerun room access, auth-rbac-scope and cluster tests.
  - Evidence: Reviewed method-specific guards, no-store and authorization before lookup. Final focused Vitest regression passed, including existing auth and cluster routes.

## 4. List and inspect rooms (ADM-05/07)

- [x] 4.1 RED — Run Vitest query, UUID and readiness cases plus Supertest for scoped results, literal search, status, stable order, page defaults, 100/101 boundaries, empty pages, unknown filters, archived detail, 404 and 422. Capture missing projections and routes.
  - Evidence: Same Vitest run: ADM-05 scoped search and ADM-07 archived detail returned 404 instead of 200. Unit cases reached missing read schemas and Room projection.
- [x] 4.2 GREEN — Implement strict read schemas, consistent count and page, parent lookup, stored parent detail and the six-field Room projection. Verify unpublished null/false and active/archived combinations with controlled layouts. Rerun read tests.
  - Evidence: The original scoped list/detail and projection tests passed. Returned page counts and ordering matched the filtered snapshot, with unpublished rooms returning null/false.
- [x] 4.3 REFACTOR — Review shared predicates and DTO mapping for cross-cluster leakage and extra fields. Rerun unit and integration reads with multiple clusters.
  - Evidence: Reviewed the shared list predicates, allowlisted DTO and cluster ownership. The focused run verified exact DTO, filtered counts and isolation across multiple clusters.

## 5. Create a room (ADM-06)

- [x] 5.1 RED — Run Vitest name validation and Supertest for 201 plus detail readback, trim, blank, 100/101 characters, injected fields, malformed writes, missing parent, archived duplicate, cross-cluster reuse and simultaneous creates. Capture missing create behavior.
  - Evidence: Same Vitest run: ADM-06 returned 404 instead of 201/422, and competing creates returned 404/404 instead of 201/409. Unit cases reached missing create schema.
- [x] 5.2 GREEN — Implement strict RoomCreate and path-based insertion. Map only the named unique violation to 409 CONFLICT. Rerun tests verifying 400/404/422, one concurrent winner and active null/false defaults.
  - Evidence: Original create success, readback, validation, archived duplicate and cross-cluster cases passed. Concurrent creates produced one 201, one 409 CONFLICT and one stored row.
- [x] 5.3 REFACTOR — Review error mapping and normalize names once. Rerun validation, create, list and detail suites and verify stored row counts.
  - Evidence: Reviewed shared name normalization and named-constraint recognition. Reran room unit/API suites covering concurrent create, list and detail.

## 6. Edit without reparenting (ADM-08)

- [x] 6.1 RED — Run Vitest RoomPatch cases and Supertest for partial rename, invalid UUID, missing room, malformed body, empty patch, nulls, name limits, invalid status, parent injection and concurrent renames to one free name. Record failures.
  - Evidence: Same Vitest run: ADM-08 returned 404 instead of 200, and competing renames returned 404/404 instead of 200/409. Patch unit cases reached missing schema.
- [x] 6.2 GREEN — Implement strict patch parsing and locked rename preserving omitted fields and parent. Rerun for 200/400/404/409/422 and verify the losing row is unchanged.
  - Evidence: The original partial edit and rejection checks passed. Concurrent renames produced one 200 and one 409 CONFLICT while preserving the losing row.
- [x] 6.3 REFACTOR — Review shared create/rename validation and constraint translation. Rerun room write and readback suites including concurrency.
  - Evidence: Reviewed the shared name rule, transactional rename and conflict mapping. Reran unit and integration checks covering persisted rename, invalid data and concurrent writes.

## 7. Archive and restore (ADM-08, BR-106)

- [x] 7.1 RED — Run Vitest decision tests and Supertest with migrated rooms and transaction-scoped showtime fixtures. Cover all four states, mixed and unrelated references, combined rename/archive, failed lookup, safe archive and restore under archived parent. Record failures.
  - Evidence: Same Vitest run: all four reference-state scenarios and lookup failure/restore reached missing ADM-08 and returned 404. Archive decision unit cases reached missing behavior. Temporary showtimes use real room IDs without a temporary-to-permanent FK, which PostgreSQL prohibits.
- [x] 7.2 GREEN — Check live references under the room lock before any archive mutation. Rerun for 409 CATALOG_IN_USE, sanitized 500 rollback, 200 safe transitions, retained history and independent room/parent flags.
  - Evidence: Vitest archive decisions and Supertest migrated-room tests passed. Controlled showtimes verified all four states, no references, rollback and restore. A missing reference table returned sanitized 500 with the established Core error message.
- [x] 7.3 REFACTOR — Review lock scope and rollback. Rerun room and cluster suites including ADM-04 with real room UUIDs and controlled showtimes. Verify rename and restore without showtime storage.
  - Evidence: Reviewed room-only lock order and error rollback. Reran room and cluster suites; ADM-04 blocked archive using migrated room UUIDs and controlled showtimes. Rename and restore succeeded with no showtime schema.

## 8. Publish Core OpenAPI

- [x] 8.1 RED — Run Vitest assertions for ADM-05–08 registration, bearer security, params, examples, Room schemas, status codes and both 409 codes against doc/api-design.md §11.3. Record missing contract failures.
  - Evidence: `pnpm --dir services/core exec vitest run tests/unit/screening-room-openapi.test.js --reporter=dot` failed 5/5 on missing operation registrations and absent list parameters.
- [x] 8.2 GREEN — Register operations in Core and run `pnpm --dir services/core run openapi:generate`. Rerun contract tests and compare generated responses with Supertest payloads.
  - Evidence: `pnpm --dir services/core run openapi:generate` succeeded. All five contract tests passed and Room/Page response shapes and codes agree with Supertest.
- [x] 8.3 REFACTOR — Review schema reuse and regenerate twice to verify stable output. Rerun contract tests and `pnpm -r --if-present run check:openapi`.
  - Evidence: Repeated Core generation and confirmed identical SHA-256 output. OpenAPI tests passed in the final focused run and `pnpm -r --if-present run check:openapi` accepted Core and Notification.

## 9. Verify independent work and repeat after each integration

- [x] 9.1 Verify QA-01 ≥8 Vitest cases per affected module and QA-02 success/error coverage per endpoint. Record `pnpm run test:unit` and `node scripts/isolated.js integration core` results.
  - Evidence: `pnpm run test:unit` passed with 106 Core, 27 shared, 31 Notification and 46 web tests. Room cases include 17 schema, 10 service and 9 OpenAPI checks. `node scripts/isolated.js integration core` passed 71/71 with both success and error coverage for all four routes.
- [x] 9.2 Run `node scripts/isolated.js coverage core` and `node scripts/workspaces.js coverage core` against doc/system-architecture.md §10.3. Record metrics and gate outcomes.
  - Evidence: `node scripts/isolated.js coverage core` passed 173/173. `node scripts/workspaces.js coverage core` confirmed 90.53% lines, 89.53% statements, 82.90% branches and 95.45% functions, exceeding the 60% gates.
- [x] 9.3 Run `pnpm run lint`, `pnpm run typecheck`, `pnpm run test:e2e` and `openspec validate add-screening-room-api --strict`. Record results and fixture IDs or setup instructions for T-032-04/05. Distinguish existing journeys from future screen coverage.
  - Evidence: `pnpm run lint`, `pnpm run typecheck`, `pnpm run test:e2e` and `openspec validate add-screening-room-api --strict` passed. Compose Playwright covered 3 existing authentication and shell journeys. For T-032-04/05, start with DEMO_CLUSTERS and the demo Admin seed, create a room with ADM-06 and reuse its returned id. ADM-07 verifies the room parent, and ADM-03 supplies the cluster breadcrumb and status. Screen-specific journeys are tracked in their UI changes.

## 10. Integrate real publication (T-032-03)

Integrated by T-032-03. Room responses read the real current version after publication.

- [x] 10.1 RED — With real ADM-10 and migrations, run Supertest on rooms created before and after map migration. Check first and replacement publication, archived flags, list totals and detail/rename parity. Record stale readiness failures.
  - Evidence: `pnpm --dir services/core exec vitest run tests/integration/seat-map.test.js -t 'room readiness'` used the real migration and ADM-10. First publication for a backfilled room returned 201 but ADM-07 returned null/false, recording the intended RED.
- [x] 10.2 GREEN — Connect the real current-layout projection and coordinate one logical map per room with T-032-03. Rerun publication tests for correct version, readiness and no duplicate rows.
  - Evidence: T-032-03 now backfills one map per existing room and creates new maps with ADM-06. The real publication readiness case passed for first/replacement layouts, archived room/parent, rename parity and list count without duplication.
- [x] 10.3 REFACTOR — Review set-based reads and remove transitional unpublished-only logic. Rerun room and seat-map suites and repeat group 9.
  - Evidence: Removed the unpublished-only projection and reviewed the set-based join. Repeated group 9: workspace unit/lint/typecheck, Core integration 85/85, Core coverage 202/202 with all measures above 60%, Playwright 3/3 existing journeys and both strict OpenSpec validations passed.

## 11. Integrate real showtimes (#36)

The #36 migration and OPS-06/SH-02 path are now available on `main`. See the #53 PostgreSQL tests in `services/core/tests/integration/venue-showtime.test.js`.

Pending Core showtime migrations and SH-02. A missing showtime lookup returns a sanitized 500 on archive and rolls back the edit.

- [x] 11.1 RED — With migrated showtimes and SH-02, run real-reference integration cases and orchestrate both commit orders on independent connections. Record any unsafe archive or sale opening before edits.
  - The #53 suite passed all four room reference states and both commit orders on the existing ADM-08 and OPS-06 production paths. `pnpm --dir services/core exec vitest run tests/integration/venue-showtime.test.js --hookTimeout=30000` passed on isolated migrated PostgreSQL. No unsafe writes were reproduced.
- [x] 11.2 GREEN — Verify cluster then room locking and active-state recheck against the implemented #36 path. Rerun both orders for retained draft or rejected archive and verify real history survives.
  - No production fix was needed. The PostgreSQL blocking check confirmed both commit orders and preserved the showtime seat references. Archive-first rejected opening sales and kept the draft. Sales-first rejected archive without renaming or deactivating the room. Formal coordination remains tracked by `add-cinema-cluster-api` task 1.2.
- [x] 11.3 REFACTOR — Review lock order and transaction cleanup. Rerun ADM-04/08 and SH-02 integration suites, repeat group 9 and record remaining blockers before archive.
  - The focused Core rerun from `add-cinema-cluster-api` task 7.3 passed 86/86. The full Core coverage run passed 469/469. Lint, typecheck, OpenAPI validation and the 14 Compose browser regressions from `add-venue-admin-screens` task 10.1 passed. The two owner confirmations remain tracked in the cinema and publication changes.
