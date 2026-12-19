## Context

T-032-03 follows Core's `202612170005_create_screening_rooms.js`. The existing room service projects every layout as unpublished and already exposes `lockScreeningRoom`. Core has Admin bearer authorization, shared schemas and OpenAPI generation. The current migrations contain no seat-map, showtime or HTTP publication replay storage. Sources are doc/use-cases.md UC-16, doc/business-processes.md BP-01, doc/actor-analysis.md (Admin) and SCR-ADM-05 in doc/screen-specification.md.

## Goals / Non-Goals

Provide Admin layout reads and publication for ADM-09/10 with atomic version switching and durable replay. Expose current version readiness to existing room APIs. T-032-05 delivers the editor. Issue #36 delivers showtime scheduling and pins under doc/state-models.md SH-01. Publication adds no service-to-service calls or availability events.

## Decisions

### Request path and validation

Mount room subroutes in `services/core/src/routes/admin-screening-rooms.js` under `/api/v1/admin`. Use Core's live authorization and no-store policy for both operations. Keep the layout controller, service and repository separate from room management following doc/system-architecture.md §§4.3, 5.2 and 8.4 and AD-07/10. Put the shared Zod schemas and pure layout validation in `packages/shared`. Database writes and generated OpenAPI belong to Core.

| Operation | Behavior |
| --- | --- |
| ADM-09 GET `/rooms/{roomId}/seat-map` | Use a statement or consistent snapshot for the room, current version and its seats. Return 404 for unknown room, 200 with null version and empty seats before publication, or 200 with the full current snapshot. Use deterministic physical order. |
| ADM-10 POST `/rooms/{roomId}/seat-map/versions` | Validate UUID, JSON, key and shape. Resolve replay before comparing `expectedVersion`. Return 201 with the committed snapshot, 409 for concurrency or replay conflicts, and 422 for invalid layout. Require `expectedVersion` explicitly, using null for first publication. |

Use doc/api-design.md §§2.1, 5.1 and 11.3. Validate nonempty layouts, integer storage bounds, nonnegative grid and segment coordinates, nonblank bounded labels, distinct labels and positions, and duplicate row/gridX. Require zero-based contiguous segment order matching physical grid order and split across gaps. Couple groups contain exactly two adjacent positions in one row and segment. The other types carry null `coupleGroup`. Use the contract's named error codes in the shared envelope, and check every generated consumer of that enum. Follow existing parser and payload bounds.

### A map per room and immutable versions

Propose the partial unique current marker in doc/database-design.md §§2.3 and 5.1 (DB-REV-02). Create `seat_maps`, `seat_map_versions` and `seats` with the documented foreign keys, unique constraints and checks. Backfill one empty map per existing room in the migration. Create the map in the ADM-06 transaction for later rooms. An empty map has no version until the first successful publication. Coordinate deployment of migration and room writers to preserve the one-map invariant.

Use one Core transaction and serialize on the room row using the existing lock. Under the lock, inspect the scoped replay record, then compare the current version with `expectedVersion` using the same snapshot of committed state. Start at version 1 and increment by one. Clear the previous current marker, insert the new version and full seat set, and persist the replay outcome in the transaction. Any failure rolls back all writes. Preserve old version IDs and seat rows. Update neither showtimes nor their existing seat records. This applies the local transaction boundary of AD-02 and BR-107. Writers needing both cluster and room locks follow cluster → room order as described by T-032-02.

### Replay

Propose a Core-local publication replay table keyed by Admin ID, operation, room ID and case-sensitive key, with a canonical request identity, original outcome and expiry. Use a canonical representation independent of JSON object key order. The input is a list of seat slots with no unit IDs. Preserve array order for request identity unless the API contract explicitly authorizes normalization. Check live Admin authorization on every attempt. An unexpired identical retry returns the original outcome and version even after a newer publication. A changed request returns `409 IDEMPOTENCY_CONFLICT` without replacing the stored outcome. A same-key concurrent request waits under the room lock for the committed outcome. Preserve deterministic stale-version results for admitted requests, and allow retry after a rolled-back transient failure. Use DB time after obtaining the lock. Expire completed records after 24 hours under §2.1, with exact scope checks on lookup and bounded deletion of expired records. The repository currently has no shared HTTP replay store.

### Room readiness

Extend room queries using a set-based left join to the current version. Use the same projection for the ADM-05 page and ADM-07/08 responses. Keep the count over rooms and one row per room. A usable current version and active room and parent imply `schedulable: true` (BR-106/107). Archived flags affect readiness while retaining the current version. Verify rooms created before and after the migration. Record the acceptance evidence against T-032-02 group 10 once its full matrix and regressions pass.

## Risks / Trade-offs

- Check with the Core owner before adopting the physical DB-REV-02 marker and proposed replay storage. The upstream database doc still labels the version mechanism as proposed and has no ADM-10 replay table. Keep upstream documents synchronized through a reviewed decision.
- Retrying after a commit must not publish a second version. Exercise two independent connections, replay after later publication, expiry, and failure injection between version writes.
- An unavailable showtime schema limits proof to preserving old version IDs and seat contents. Verify real historical pins after #36 adds SH-01 and the foreign key.

## Migration Plan

Use sequential Core migrations after the room migration. Verify empty and populated DB upgrades, exact constraints, room backfill and disposable down/up. Roll back application code first in shared environments and preserve layout and replay data. Reverse dependent migrations before any destructive rollback.

### Review for the shared Core release

- The branch implements the proposed `DB-REV-02` marker as `seat_map_versions.is_current` with one current version per map enforced by `uq_seat_map_current_version`. `seat_map_publication_replays` belongs to Core. Its table provides the ADM-10 operation scope and its unique key covers room, Admin and the case-sensitive request key. The replay persists the input and original outcome under the same transaction as publication, following the Key profile in `doc/api-design.md` §2.1.
- Proposed deployment order is `202612170005` for rooms, `202612170006` for seat maps and backfill, `202612170007` for replays, then the map-aware ADM-06 and ADM-10 writers. Pause legacy ADM-06 writers from backfill until the map-aware writer is serving, and check every room has a map before reopening room creation. If the app is rolled back to the legacy writer, keep room creation paused until a compatible writer is restored and the invariant is rechecked.
- The T-032-02 group 10 readiness handoff has passed on this branch. Review with the #36 owner before release. SH-01 needs the migrated layout tables and must commit the pinned `seat_map_version_id` and derived `showtime_seats` together. The pin check must use OPS-02 before and after ADM-10 and compare both version IDs and physical seat rows under BR-107.
- Core-owner confirmation of the physical schema and shared release order is pending. `doc/database-design.md` still marks `DB-REV-02` as proposed and does not define the ADM-10 replay table.

## Verification

Use Vitest for schema boundaries, geometry, version rules and replay decisions. Use Supertest with isolated Core PostgreSQL for access, schema upgrades, ordering, persistence, lock contention and rollback. Compare generated OpenAPI with actual responses and run Core coverage, lint, typecheck and the existing Compose Playwright regressions under doc/requirement.md §§5–7 and doc/system-architecture.md §§9.4 and 10.3. React Testing Library and the new editor journey belong to T-032-05.
