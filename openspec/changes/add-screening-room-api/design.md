## Context

#32 / T-032-02 covers SCR-ADM-03/04 in UC-16 (BP-01). Own the screening_rooms migration and fixtures. Use existing cluster IDs. Coordinate readiness reads with T-032-03 and provide room IDs to T-032-04/05.

## Goals / Non-Goals

Manage screening rooms using ADM-05–08 under doc/api-design.md §§2, 5.1 and 11.3. Scheduling and customer checkout remain outside this change.

## Decisions

Reuse the Core Admin guard from authorization-and-navigation-shells, shared validation and ErrorEnvelope per doc/system-architecture.md §§4, 5.2 and 8. Follow doc/database-design.md §2.3 and coordinate migration order before adding schema or seed data.

Use a foreign key and a unique (cinema_cluster_id, name) constraint. Translate concurrent uniqueness violations to 409. Derive readiness from parent status, room status and the current usable layout.

## Risks / Trade-offs

Publishing the first layout changes readiness. Verify ADM-07 before and after T-032-03 integration and keep archived parents authoritative. The existing Core migrations lack showtimes. Exercise BR-106 using controlled reference fixtures and coordinate the real lookup with the schema owner. Keep live-reference integration open until verified. Avoid assuming zero references on lookup failure.

## Verification

Use Vitest for validation and domain rules, Supertest against an isolated Core DB for all route scenarios including role denial, invalid input and persistence. UI component and Compose journey coverage belongs to T-032-04. Apply doc/requirement.md §§5–7 and doc/system-architecture.md §§9.4 and 10.3.
