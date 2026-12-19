## Context

#32 / T-032-03 covers SCR-ADM-05 in UC-16 (BP-01). Integrate after the T-032-02 room migration. Own seat_maps, seat_map_versions and seats. Supply layout and readiness data to T-032-02/05.

## Goals / Non-Goals

Publish immutable seat maps using ADM-09/10 under doc/api-design.md §§2, 5.1 and 11.3. Scheduling and customer checkout remain outside this change.

## Decisions

Reuse the Core Admin guard from authorization-and-navigation-shells, shared validation and ErrorEnvelope per doc/system-architecture.md §§4, 5.2 and 8. Follow doc/database-design.md §2.3 and coordinate migration order before adding schema or seed data.

Validate SeatSlot limits, physical order, zero-based segments and pair adjacency before publishing. Authorize, resolve idempotent replay before comparing versions, and serialize publication per room. Write immutable slots, version and current pointer atomically.

## Risks / Trade-offs

Competing writes can overwrite layouts. Test two independent connections, rollback and replay. Preserve prior version IDs for SH-01 in doc/state-models.md.

## Verification

Use Vitest for validation and domain rules, Supertest against an isolated Core DB for all route scenarios including role denial, invalid input and persistence. UI component and Compose journey coverage belongs to T-032-05. Apply doc/requirement.md §§5–7 and doc/system-architecture.md §§9.4 and 10.3.
