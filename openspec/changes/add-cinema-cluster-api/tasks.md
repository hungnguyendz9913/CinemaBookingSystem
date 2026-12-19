## 1. Prepare T-032-01

- [ ] 1.1 Compare the four operations against doc/api-design.md §§2, 5.1 and 11.3, FR-11, UC-16, BR-106/107 and the change spec. Confirm the existing cinema_clusters migration and seed meet the contract.
- [ ] 1.2 Coordinate the room and showtime schema owners, fixture scope and lock order. Record prerequisites for §7. Keep unavailable integration checks open while progressing independent tasks.
- [ ] 1.3 Establish a baseline with the unit and integration commands below. Use isolated data and the existing Core auth test setup. Resolve environment failures separately.

### Evidence for each cycle

Run from the repository root. For each RED, add named Vitest cases in `services/core/tests/unit/cinema-cluster.test.js` and applicable Supertest cases in `services/core/tests/integration/cinema-cluster.test.js`. Exercise the production router. Use `pnpm --dir services/core run test:unit` and `node scripts/isolated.js integration core`. Include `pnpm run test:unit` for shared schema changes.

Record test names, exact commands and observed assertion failures beside each RED before editing production code. Setup errors do not count. Record matching passing reruns at GREEN and regression results at REFACTOR. Leave blocked checks unchecked with the reason.

## 2. Admin access and shared contracts

- [ ] 2.1 RED — Run the Admin access and shared contracts tests for all four routes with absent, revoked and wrong-role credentials. Assert 401/403, sanitized errors, request ID and zero writes. Verify the shared error schema accepts CATALOG_IN_USE. Record the intended failure.
- [ ] 2.2 GREEN — Register the production router, reuse authentication and Admin authorization, and add the shared conflict code. Rerun the same tests and record passes.
- [ ] 2.3 REFACTOR — For Admin access and shared contracts, check middleware order and rerun existing auth-rbac-scope and perimeter tests. Record regression results.

## 3. ADM-01 list and ADM-03 detail

- [ ] 3.1 RED — Run the ADM-01 list and ADM-03 detail tests for default and explicit pages, sizes 1/100/101, invalid sort, status, whitespace and oversized q, literal wildcard characters, duplicate names, missing UUID target and archived detail. Record the intended failure.
- [ ] 3.2 GREEN — Implement strict query and parameter parsing, filtered page totals, name/ID ordering and the four-field Cluster DTO. Rerun the same tests and record passes.
- [ ] 3.3 REFACTOR — For ADM-01 list and ADM-03 detail, share row mapping and filters, then verify totalItems, empty pages and field allowlisting. Record regression results.

## 4. ADM-02 creation

- [ ] 4.1 RED — Run the ADM-02 creation tests for trimmed input, blank fields, name lengths 150/151, location lengths 255/256, missing fields, client status, malformed JSON and wrong media type. Record the intended failure.
- [ ] 4.2 GREEN — Validate the create body, insert an active cluster and return 201. Verify the generated ID using ADM-03. Rerun the same tests and record passes.
- [ ] 4.3 REFACTOR — For ADM-02 creation, reuse field validators and rerun creation, validation and readback tests. Record regression results.

## 5. ADM-04 partial edits

- [ ] 5.1 RED — Run the ADM-04 partial edits tests for name-only and location-only updates, omitted fields, nulls, empty bodies, invalid status, unexpected keys and missing IDs. Record the intended failure.
- [ ] 5.2 GREEN — Apply validated partial edits using the stored cluster ID and return 200. Assert 404 or 422 as appropriate and preserve rejected rows. Rerun the same tests and record passes.
- [ ] 5.3 REFACTOR — For ADM-04 partial edits, review update mapping and rerun the edit and create suites. Record regression results.

## 6. ADM-04 archive and restore

- [ ] 6.1 RED — Run the ADM-04 archive and restore tests for controlled empty, draft, completed, on_sale, started and mixed references. Include past start times, combined edits, lookup errors, archived rooms and assigned users. Record the intended failure.
- [ ] 6.2 GREEN — Apply the BR-106 guard in the same transaction as the PATCH. Return 409 CATALOG_IN_USE only for confirmed conflicts. Roll back failed lookups and preserve room flags and user references on restore. Rerun the same tests and record passes.
- [ ] 6.3 REFACTOR — For ADM-04 archive and restore, share the reference-check boundary with the room owner and rerun status, assignment and rollback cases. Record regression results.

## 7. BR-106 database integration

- [ ] 7.1 RED — Run the BR-106 database integration tests for the actual room/showtime join and competing archive versus opening sales using two transactions. Confirm both orderings and an unrelated cluster. Record the intended failure.
- [ ] 7.2 GREEN — Connect the real lookup and coordinate parent locking with the scheduling owner. Verify one consistent outcome and no partial edits. Rerun the same tests and record passes.
- [ ] 7.3 REFACTOR — For BR-106 database integration, review transaction order against SH-01/02 and rerun both concurrency cases on the migrated schema. Record regression results.

## 8. Contract and delivery checks

- [ ] 8.1 Register ADM-01–04 in Core OpenAPI. Run `pnpm --dir services/core run openapi:generate` and `pnpm --dir services/core run check:openapi`. Compare generated paths, security, page and body schemas, error codes and examples to doc/api-design.md §11.3. Check the existing auth operations for regressions.
- [ ] 8.2 Verify at least eight Vitest unit cases per affected module (QA-01). Run `pnpm run test:unit`, `node scripts/isolated.js integration core`, `node scripts/isolated.js coverage core` and `node scripts/workspaces.js coverage core`. Record counts and coverage gate results.
- [ ] 8.3 Run `pnpm run lint`, `pnpm run typecheck` and `pnpm run test:e2e` for existing regressions. Record CI results and hand the cluster fixtures and API examples to T-032-04 for the new screen journeys.
- [ ] 8.4 Run `openspec validate add-cinema-cluster-api --strict`. Reconcile evidence for each scenario against the spec. Track §7 separately from fixture results and document outstanding dependencies before sign-off.
