## 1. Prepare T-032-01

- [x] 1.1 Compare the four operations against doc/api-design.md §§2, 5.1 and 11.3, FR-11, UC-16, BR-106/107 and the change spec. Confirm the existing cinema_clusters migration and seed meet the contract.
- [ ] 1.2 Coordinate the room and showtime schema owners, fixture scope and lock order. Record prerequisites for §7. Keep unavailable integration checks open while progressing independent tasks.
  - Coordination deferred. See `design.md` under “Handoff for #36 integration” for the proposed lock order, fixture scope and commit-order assertions. Section 7 still requires the #36 migration and OPS-06/SH-02 path. `node scripts/isolated.js integration core` passed 85/85 against the current schema, including 11 cluster cases with controlled references for archive checks.
- [x] 1.3 Establish a baseline with the unit and integration commands below. Use isolated data and the existing Core auth test setup. Resolve environment failures separately.
  - Evidence: Pre-edit Core unit baseline was 46/46. After Docker recovery, `node scripts/isolated.js integration core` passed 53/53, including the existing 42 integration cases. The new RED cases were verified separately on a disposable PostgreSQL 17 instance before feature edits.

### Evidence for each cycle

Run from the repository root. For each RED, add named Vitest cases in `services/core/tests/unit/cinema-cluster.test.js` and applicable Supertest cases in `services/core/tests/integration/cinema-cluster.test.js`. Exercise the production router. Use `pnpm --dir services/core run test:unit` and `node scripts/isolated.js integration core`. Include `pnpm run test:unit` for shared schema changes.

Record test names, exact commands and observed assertion failures beside each RED before editing production code. Setup errors do not count. Record matching passing reruns at GREEN and regression results at REFACTOR. Leave blocked checks unchecked with the reason.

## 2. Admin access and shared contracts

- [x] 2.1 RED — Run the Admin access and shared contracts tests for all four routes with absent, revoked and wrong-role credentials. Assert 401/403, sanitized errors, request ID and zero writes. Verify the shared error schema accepts CATALOG_IN_USE. Record the intended failure.
  - Evidence: `pnpm --dir services/core exec vitest run tests/unit/cinema-cluster.test.js` found the missing conflict enum. `pnpm --dir services/core exec vitest run tests/integration/cinema-cluster.test.js` against disposable PostgreSQL 17 returned 404 instead of 401 on all four protected routes.
- [x] 2.2 GREEN — Register the production router, reuse authentication and Admin authorization, and add the shared conflict code. Rerun the same tests and record passes.
  - Evidence: `pnpm --dir services/core run test:coverage` against disposable PostgreSQL 17. All 123 Core tests passed, including 53 integration tests. All four routes returned 401/403 as expected and the shared enum test passed.
- [x] 2.3 REFACTOR — For Admin access and shared contracts, check middleware order and rerun existing auth-rbac-scope and perimeter tests. Record regression results.
  - Evidence: `pnpm --dir services/core run test:coverage` against disposable PostgreSQL 17. All 123 Core tests passed, including 53 integration tests. Existing auth-rbac-scope and perimeter tests passed. Lint and typecheck passed.

## 3. ADM-01 list and ADM-03 detail

- [x] 3.1 RED — Run the ADM-01 list and ADM-03 detail tests for default and explicit pages, sizes 1/100/101, invalid sort, status, whitespace and oversized q, literal wildcard characters, duplicate names, missing UUID target and archived detail. Record the intended failure.
  - Evidence: `pnpm --dir services/core exec vitest run tests/unit/cinema-cluster.test.js` found missing list and UUID validators. `pnpm --dir services/core exec vitest run tests/integration/cinema-cluster.test.js` against disposable PostgreSQL 17 returned 404 instead of 200 for the filtered page, and RESOURCE_NOT_FOUND instead of VALIDATION_ERROR for an unsupported filter.
- [x] 3.2 GREEN — Implement strict query and parameter parsing, filtered page totals, name/ID ordering and the four-field Cluster DTO. Rerun the same tests and record passes.
  - Evidence: `pnpm --dir services/core run test:coverage` against disposable PostgreSQL 17. All 123 Core tests passed, including 53 integration tests. Filtered totals, literal search, deterministic ties, pagination, archived detail, 404 and 422 passed.
- [x] 3.3 REFACTOR — For ADM-01 list and ADM-03 detail, share row mapping and filters, then verify totalItems, empty pages and field allowlisting. Record regression results.
  - Evidence: `pnpm --dir services/core run test:coverage` against disposable PostgreSQL 17. All 123 Core tests passed, including 53 integration tests. List and detail use the same DTO mapping. Filter and count run against the same snapshot.

## 4. ADM-02 creation

- [x] 4.1 RED — Run the ADM-02 creation tests for trimmed input, blank fields, name lengths 150/151, location lengths 255/256, missing fields, client status, malformed JSON and wrong media type. Record the intended failure.
  - Evidence: `pnpm --dir services/core exec vitest run tests/unit/cinema-cluster.test.js` found missing create validation. `pnpm --dir services/core exec vitest run tests/integration/cinema-cluster.test.js` against disposable PostgreSQL 17 returned 404 instead of 201 for a valid create and 404 instead of 422 for an invalid body.
- [x] 4.2 GREEN — Validate the create body, insert an active cluster and return 201. Verify the generated ID using ADM-03. Rerun the same tests and record passes.
  - Evidence: `pnpm --dir services/core run test:coverage` against disposable PostgreSQL 17. All 123 Core tests passed, including 53 integration tests. Creation, trimming, invalid input and detail readback passed.
- [x] 4.3 REFACTOR — For ADM-02 creation, reuse field validators and rerun creation, validation and readback tests. Record regression results.
  - Evidence: `pnpm --dir services/core run test:coverage` against disposable PostgreSQL 17. All 123 Core tests passed, including 53 integration tests. Create and PATCH share field validators and both suites passed.

## 5. ADM-04 partial edits

- [x] 5.1 RED — Run the ADM-04 partial edits tests for name-only and location-only updates, omitted fields, nulls, empty bodies, invalid status, unexpected keys and missing IDs. Record the intended failure.
  - Evidence: `pnpm --dir services/core exec vitest run tests/unit/cinema-cluster.test.js` found missing PATCH validation. `pnpm --dir services/core exec vitest run tests/integration/cinema-cluster.test.js` against disposable PostgreSQL 17 returned RESOURCE_NOT_FOUND instead of the updated cluster.
- [x] 5.2 GREEN — Apply validated partial edits using the stored cluster ID and return 200. Assert 404 or 422 as appropriate and preserve rejected rows. Rerun the same tests and record passes.
  - Evidence: `pnpm --dir services/core run test:coverage` against disposable PostgreSQL 17. All 123 Core tests passed, including 53 integration tests. Partial edit, missing ID, immutable omitted fields and invalid input cases passed.
- [x] 5.3 REFACTOR — For ADM-04 partial edits, review update mapping and rerun the edit and create suites. Record regression results.
  - Evidence: `pnpm --dir services/core run test:coverage` against disposable PostgreSQL 17. All 123 Core tests passed, including 53 integration tests. Edit, create and readback suites passed after the mapping review.

## 6. ADM-04 archive and restore

- [x] 6.1 RED — Run the ADM-04 archive and restore tests for controlled empty, draft, completed, on_sale, started and mixed references. Include past start times, combined edits, lookup errors, archived rooms and assigned users. Record the intended failure.
  - Evidence: `pnpm --dir services/core exec vitest run tests/integration/cinema-cluster.test.js` against disposable PostgreSQL 17 returned 404 instead of 409 on the live-reference fixture and 404 instead of 500 on the broken lookup fixture.
- [x] 6.2 GREEN — Apply the BR-106 guard in the same transaction as the PATCH. Return 409 CATALOG_IN_USE only for confirmed conflicts. Roll back failed lookups and preserve room flags and user references on restore. Rerun the same tests and record passes.
  - Evidence: `pnpm --dir services/core run test:coverage` against disposable PostgreSQL 17. All 123 Core tests passed, including 53 integration tests. Transaction-local fixtures passed the live-showtime guard, restore, unrelated cluster and failed-lookup rollback cases.
- [x] 6.3 REFACTOR — For ADM-04 archive and restore, share the reference-check boundary with the room owner and rerun status, assignment and rollback cases. Record regression results.
  - Evidence: `pnpm --dir services/core run test:coverage` against disposable PostgreSQL 17. All 123 Core tests passed, including 53 integration tests. The reference check has a separate repository boundary and the archive/restore suite passed. Cross-change lock coordination is tracked in §7.

## 7. BR-106 database integration

Production verification is pending the `screening_rooms` and `showtimes`
migrations and the parent-lock recheck in SH-02. The transaction-local
fixtures in §6 verify the reference query and error behavior, but cannot
verify the actual scheduling transaction. Until the production tables are
available, the archive request rolls back and returns the shared sanitized
`500 INTERNAL_ERROR` when the lookup fails.

- [x] 7.1 RED — Run the BR-106 database integration tests for the actual room/showtime join and competing archive versus opening sales using two transactions. Confirm both orderings and an unrelated cluster. Record the intended failure.
  - #53 baseline on `57b4811` with the #36 migrations already in place. With `CORE_DATABASE_URL` on isolated PostgreSQL 17, `pnpm --dir services/core exec vitest run tests/integration/venue-showtime.test.js --hookTimeout=30000` passed both commit orders and all four reference states on the existing production paths. No pre-existing failure was reproduced in F2/F3. The tests asserted the second PostgreSQL backend was blocked by the first before allowing commit.
- [x] 7.2 GREEN — Verify the real lookup and parent locking against the implemented #36 path. Check both outcomes and the absence of partial edits. Record the results and track owner confirmation in 1.2.
  - The #36 code already locks the cinema before the room and checks committed state before opening sales. Archive-first left the target showtime in `draft`. Sales-first returned `409 CATALOG_IN_USE` with the name and active status intact. An unrelated `on_sale` showtime did not prevent archive. Explicit owner coordination remains under task 1.2.
- [x] 7.3 REFACTOR — For BR-106 database integration, review transaction order against SH-01/02 and rerun both concurrency cases on the migrated schema. Record regression results.
  - Reviewed catalog lock acquisition in `showtime-repository.js` against ADM-04. On a fresh isolated database, `pnpm --dir services/core exec vitest run tests/integration/seat-map.test.js tests/integration/venue-showtime.test.js tests/integration/showtime-migration.test.js tests/integration/cinema-cluster.test.js tests/integration/screening-room.test.js --hookTimeout=60000 --testTimeout=30000` passed 86/86.

## 8. Contract and delivery checks

- [x] 8.1 Register ADM-01–04 in Core OpenAPI. Run `pnpm --dir services/core run openapi:generate` and `pnpm --dir services/core run check:openapi`. Compare generated paths, security, page and body schemas, error codes and examples to doc/api-design.md §11.3. Check the existing auth operations for regressions.
  - Evidence: Core and Notification OpenAPI regenerated and passed `pnpm -r --if-present run check:openapi`. The unit test verifies bearer security, optional page inputs and the 409 response. Notification was regenerated for the additive shared error enum.
- [x] 8.2 Verify at least eight Vitest unit cases per affected module (QA-01). Run `pnpm run test:unit`, `node scripts/isolated.js integration core`, `node scripts/isolated.js coverage core` and `node scripts/workspaces.js coverage core`. Record counts and coverage gate results.
  - Evidence: `pnpm run test:unit` passed across the workspace. Compose integration passed 53/53 and Compose coverage passed 123/123. `node scripts/workspaces.js coverage core` passed with 89.67% lines, 88.47% statements, 82.02% branches and 94.81% functions.
- [x] 8.3 Run `pnpm run lint`, `pnpm run typecheck` and `pnpm run test:e2e` for existing regressions. Record CI results and hand the cluster fixtures and API examples to T-032-04 for the new screen journeys.
  - Evidence: `pnpm run lint` and `pnpm run typecheck` passed. Compose Playwright ran the three existing auth and navigation journeys successfully. T-032-04 can use the ADM-01–04 examples in `services/core/openapi.yaml` and the role and cluster fixtures in `services/core/tests/integration/cinema-cluster.test.js` for its screen journeys.
- [x] 8.4 Run `openspec validate add-cinema-cluster-api --strict`. Reconcile evidence for each scenario against the spec. Track §7 separately from fixture results and document outstanding dependencies before sign-off.
  - Evidence: `openspec validate add-cinema-cluster-api --strict` and `openspec validate --all --strict` passed. Verification for actual migrations and the SH-02 shared lock remains open in §7. Archive writes roll back on lookup failure until the production reference schema is available.
