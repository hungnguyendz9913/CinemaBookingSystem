## Context

Issue #32 T-032-02 follows cluster creation in doc/business-processes.md BP-01 and doc/use-cases.md UC-16. Core already has the cluster migration, Admin routes, Knex transaction helpers and tests. The current migrations end at `202612170004_create_core_outbox_events.js`. Rooms, seat maps and showtimes are absent. The temporary room table in `tests/integration/cinema-cluster.test.js` shadows a real table on that connection.

## Goals / Non-Goals

Deliver ADM-05–08 for SCR-ADM-03/04 with system-wide Admin access (doc/actor-analysis.md, Admin), stable IDs, fixed parentage and accurate readiness. T-032-03 owns ADM-09/10, T-032-04/05 own React screens and #36 owns SH-01/02. No new service, event, idempotency key or delete operation is needed.

## Decisions

### Core request path

Follow doc/system-architecture.md §§1.1, 4.3, 5.2, 7.1, 8.4, 11 (AD-07/10) and 12.2. Keep the existing Express layers and shared Zod conventions from T-032-01. Extending the cluster controller would mix cluster and room policies.

| Location | Responsibility |
| --- | --- |
| `packages/shared/src/schemas/` | Strict UUID params, list query, RoomCreate, RoomPatch, Room and page schemas. Reuse CatalogStatus, ErrorEnvelope and existing CONFLICT and CATALOG_IN_USE codes. |
| `services/core/src/app.js`, `routes/admin-screening-rooms.js` | Register both path families before fallback. Reuse live authentication then Admin authorization before input and resource checks, preserving global parsing and limits. |
| `controllers/screening-room-controller.js` | Validate JSON writes, path and query. Return allowlisted DTOs and use existing AppError handling with request IDs. |
| `services/screening-room-service.js` | Own transaction boundaries, error mapping, archive eligibility and readiness. |
| `repositories/screening-room-repository.js` | Use the injected Knex connection for scoped reads and writes. Keep reference and layout queries replaceable for isolated tests. |
| `openapi/spec.js` | Register bearer operations and examples from doc/api-design.md §11.3. Regenerate Core YAML through the existing script. |

### HTTP and persistence

Follow doc/api-design.md §§2 and 5.1. All paths below use `/api/v1/admin`. The Room projection is `id, cinemaClusterId, name, status, currentLayoutVersion, schedulable`.

| ID | Method and path | Processing |
| --- | --- | --- |
| ADM-05 | GET `/cinema-clusters/{clusterId}/rooms` | Check parent existence, count and fetch under one repeatable-read snapshot. Reuse cluster list defaults and escaped literal search against room name. Filter by room status. Use name then ID as the fixed order following ADM-01. |
| ADM-06 | POST `/cinema-clusters/{clusterId}/rooms` | Resolve parent from path only. Insert trimmed name, return active Room with null version and false readiness. |
| ADM-07 | GET `/rooms/{roomId}` | Include archived rows and stored parent. SCR-ADM-04 can compare that ID with its URL and use ADM-03 for parent status. |
| ADM-08 | PATCH `/rooms/{roomId}` | Lock and update supplied name/status together. Read back the complete projection in the transaction. Preserve parent, omitted values and references. |

Use the database constraint for create and rename races. A preflight check alone can race. Compare trimmed names using database equality including archived rows. Case-insensitive matching applies to search. Map only the named room uniqueness violation (23505) to 409 CONFLICT. Unexpected storage errors follow the sanitized 500 path.

### Readiness and publication

Derive readiness on read to avoid stale flags after parent edits or publication. Fetch the current version in a set-based query for the page, avoiding per-room queries and duplicate rows from seats. Never select a historical version as fallback.

| Parent | Room | Current layout | Version returned | Schedulable |
| --- | --- | --- | --- | --- |
| Active | Active | None | null | false |
| Active | Active | Usable | Current number | true |
| Archived | Any | Usable | Current number | false |
| Any | Archived | Usable | Current number | false |

Before T-032-03, publication is unavailable. Use an explicit unpublished projection and test the readiness rule with controlled inputs. With T-032-03, replace that projection with the actual current layout read for list, detail and edits. A failed query must propagate as an error. Confirm how T-032-03 ensures one logical map per room including existing rooms and new inserts (doc/domain-model.md room–map relationship, doc/database-design.md §2.3). A null version describes an unpublished layout. The physical current-version mechanism remains proposed under DB-REV-02.

### Archive and concurrency

Under doc/business-rules.md BR-106/107 lock the room before checking `showtimes.screening_room_id` for `on_sale` or `started` regardless of time. Reject the entire combined edit on a match. Draft and completed rows survive. Rename-only and restore paths require no showtime lookup. Missing storage or lookup failure rolls back with 500 INTERNAL_ERROR as in T-032-01. Treating an unavailable lookup as empty could admit an unsafe archive.

Coordinate with #36 on locking cluster then room when both are needed, then rechecking active flags before opening sales (doc/state-models.md SH-02). A room-only archive locks the room and reads references without acquiring a later cluster lock. Verify both commit orders with independent connections and explicit synchronization. A standalone existence check cannot protect against concurrent sales.

## Risks / Trade-offs

- Temporary tables can hide migration errors. Run room tests on migrated rooms and confine temporary showtimes to the same transaction as the query. Exercise ADM-04 with real room UUIDs too.
- Record T-032-03 and #36 integration results separately. Fixtures establish local behavior only. Keep dependent checks open until the corresponding production paths pass.

## Migration Plan

Add a uniquely numbered Knex migration after the existing Core migrations per doc/database-design.md §2.3. Use a generated UUID primary key, required UUID cluster FK with ON DELETE RESTRICT, required VARCHAR(100) name, named unique pair `(cinema_cluster_id, name)`, active default true and required created/updated timestamptz defaulting to now. Refresh updated_at on edits. Use isolated fixtures referencing existing cluster IDs. Verify up/down/up in a disposable DB. In shared environments roll back application code first and retain data. Remove the table only after dependent migrations are reversed and data is protected.

## Verification

Apply doc/requirement.md §§5–7 and doc/system-architecture.md §§9.4 and 10.3. Use Vitest for schemas, readiness, conflict and archive decisions. Use Supertest through createApp with isolated Core PostgreSQL for access, queries, persistence, rollback and races. Check generated OpenAPI against all four routes. Run existing Compose Playwright regressions. New React Testing Library cases and the room UI journey belong to T-032-04 because this change adds no components.
