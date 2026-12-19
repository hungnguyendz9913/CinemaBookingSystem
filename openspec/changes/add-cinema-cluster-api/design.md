## Context

Issue #32, T-032-01 delivers the Core API for Admin cinema clusters. SCR-ADM-01/02 consume this API through T-032-04. T-032-02 uses the cluster ID as the fixed parent of a room. The governing sources are doc/requirement.md FR-11, doc/use-cases.md UC-16, doc/business-processes.md BP-01, doc/business-rules.md BR-106/107 and doc/api-design.md §§2, 5.1 and 11.3.

## Goals / Non-Goals

An authenticated Admin can browse all clusters, create one, inspect it, edit its details and change its archive status. Preserve existing assignments, room flags and historical references. The client receives a stable cluster ID across all operations. Room CRUD, scheduling, public discovery and screen implementation have separate owners.

## Decisions

### Request path and file responsibilities

Follow doc/system-architecture.md §§4.3, 5.2, 7.1 and 8.4 and the existing authorization-and-navigation-shells spec. Proposed Core paths below are relative to `services/core/src/`.

| Location | Responsibility |
| --- | --- |
| `app.js`, `routes/admin-cinema-clusters.js` | Mount the router in the production app after the global limiter and before the fallback handler. Reuse `createAuthenticate` with the live user repository, then `authorize(ROLES.ADMIN)` on every operation. Admin has system-wide scope. |
| `packages/shared/src/contracts/index.js` and `packages/shared/src/schemas/` at repository root | Add the contracted `CATALOG_IN_USE` error code to the shared enum. Export strict list, UUID parameter, create, patch, Cluster and page schemas. Reuse ErrorEnvelope and verify consumers of the shared enum. |
| `middlewares/validate.js`, `controllers/cinema-cluster-controller.js` | Reuse JSON content-type and body validation for writes. Parse query and path inputs explicitly. Forward errors through AppError and the existing error handler. Return allowlisted DTOs. |
| `services/cinema-cluster-service.js` | Apply partial updates, enforce BR-106 atomically and map active/archive status. |
| `repositories/cinema-cluster-repository.js` | Use the injected Knex connection or transaction for filtered reads, insert, locked lookup, reference checks and updates. |
| `openapi/spec.js`, `openapi/generate.js` | Register the four operations and their bearer security, schemas, examples and responses. Generate `services/core/openapi.yaml` from the definitions. |

Authenticate and authorize before resource lookup. Missing or invalid credentials yield 401. Customer, Staff and Manager receive 403 even for an unknown cluster. Use the standard request ID and sanitized errors. Keep the global JSON parser and payload limits from #20.

### HTTP behavior

All paths start at `/api/v1/admin/cinema-clusters`. Expose only `id`, `name`, `location` and `status`. Map `is_active` to `active` or `archived`. Return 422 for invalid fields and unsupported filters, 400 for malformed JSON or incorrect write content type, and 404 for a valid missing cluster ID.

| Operation | Input and behavior | Success |
| --- | --- | --- |
| ADM-01 GET collection | Trim `q` (1–100), match literal case-insensitive name substrings, and optionally filter `status`. Include both statuses by default. Use the same predicate for rows and total. Order by name then ID. | 200 `{items,page,pageSize,totalItems}`. Default page 1 and size 20, maximum size 100. Out-of-range pages return empty items. |
| ADM-02 POST collection | Require trimmed nonblank name and location, at most 150 and 255 characters respectively. Reject client IDs, status and unknown fields. | 201 active Cluster with generated ID. |
| ADM-03 GET `/{clusterId}` | Accept a UUID and read either archive state. | 200 Cluster. |
| ADM-04 PATCH `/{clusterId}` | Accept a nonempty subset of name, location and status. Validate supplied values as above. Reject nulls and unknown fields. Preserve omitted fields. | 200 updated Cluster or 409 `CATALOG_IN_USE` on a blocked archive. |

Reuse `202612170001_create_roles_and_cinema_clusters.js` and the assignments from #20. The existing types and lengths cover the DTO (doc/database-design.md §2.3). Use isolated test data. Coordinate any additional migration or seed with the Core owners before changing the shared schema.

### Archive and restore

1. Read the cluster under a transaction lock and check existence. Evaluate archive eligibility before applying any part of a combined PATCH.
2. Check all rooms belonging to the cluster for a showtime in `on_sale` or `started`, regardless of start time. A match rejects the entire PATCH with 409. Draft and completed references may remain.
3. On success update only supplied cluster fields and the update timestamp. Restore changes the cluster status without reactivating archived rooms. Existing Staff/Manager assignments and historical access survive.
4. Coordinate the same cluster lock with scheduling and opening sales (doc/state-models.md SH-01/02). If archive wins, the competing operation must recheck the parent. If sales open first, archive must see the live reference.

## Risks / Trade-offs

The current Core migrations contain `cinema_clusters`. T-032-02 owns `screening_rooms` and the scheduling work owns `showtimes`. The reference path is `showtimes.screening_room_id → screening_rooms.id → cinema_cluster_id`. Coordinate this lookup with both owners before enabling archive in a shared environment.

Use controlled reference fixtures to exercise the service decision and isolated database tests for the query. Distinguish a verified empty result from a failed lookup. On unavailable storage or query failure roll back, use the existing sanitized server error and keep the archive integration task open. Reserve 409 for a verified conflict. Confirm the real migration and concurrent opening path before claiming BR-106 integration. Other operations can proceed independently.

### Handoff for #36 integration

- Core currently locks the cluster in ADM-04 and the room in ADM-08 before checking live references on the same transaction. Propose that scheduling and opening sales acquire the cluster lock before the room lock and read both active flags after acquiring them. An ADM-08 transaction takes the room lock only. Coordinate the shared locking contract with the scheduling owner under AD-02 and SH-01/02.
- Verify real OPS-06 and ADM-04/08 requests using independent transactions on the migrated Core schema. Synchronize on the first transaction's lock to exercise both commit orders. If archiving commits first, opening sales must be rejected and the showtime must remain `draft`. If opening sales commits first, archiving must fail with `409 CATALOG_IN_USE` and preserve both the active flag and any other fields sent in the rejected PATCH. Include a live showtime in a separate cluster to verify lookup scope and preserve historical references after archive and restore.
- Seed an active movie and distinct cluster and room records with usable published maps in the disposable database. Create the showtime references through the #36 paths. Use separate records for the race cases and the Compose UI cases. The existing temporary-table regressions exercise local queries and cannot verify the scheduling transaction or the migrated foreign keys.

## Verification

Follow doc/requirement.md §§5–7 and doc/system-architecture.md §§9.4 and 10.3. Each scenario in the delta spec maps to the following evidence.

| Scenario | Vitest | Supertest with isolated Core PostgreSQL |
| --- | --- | --- |
| Restricted access | Role decisions and sanitized error shapes | Exercise every method through createApp with missing, revoked, wrong-role and Admin credentials. Verify denied writes leave rows intact. |
| List and detail | Query bounds, status, UUID and DTO mapping | Verify filters, tie ordering, page totals, empty results, archived detail and 404. |
| Create and edit | Trimming, length boundaries, unknown fields, null and empty PATCH | Read back inserts and partial edits. Check rejected writes preserve stored data. |
| Archive and restore | All four showtime states, mixed references and lookup failure | Verify rollback, room and user preservation, restore and both race outcomes using independent transactions when the real schema is available. |

Use the existing `tests/integration/auth-rbac-scope.test.js` and `migrations-and-seed.test.js` as setup references. T-032-04 owns React Testing Library and Compose Playwright coverage for the new screens. Run existing CI regressions for the shared contracts and authentication paths.
