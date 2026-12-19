## 1. Prepare T-032-02

- [ ] 1.1 Check ADM-05–08 in doc/api-design.md §§2, 5.1 and 11.3 against SCR-ADM-03/04 and BR-106/107. Confirm migration ownership, constraints and fixture requirements with Core contributors.

## 2. Read rooms in the correct cluster

- [ ] 2.1 RED — Add and run Vitest and Supertest cases with an isolated DB for “Read rooms in the correct cluster” and restricted access. Record test names, exact commands and intended failure before implementation.
- [ ] 2.2 GREEN — Read rooms in the correct cluster using the Core Admin guard and approved schemas. Add the room migration, FK, unique constraint and fixtures. Rerun and record passing results.
- [ ] 2.3 REFACTOR — Review search and conflict handling and record regression reruns for this scenario.

## 3. Enforce name uniqueness and fixed parentage

- [ ] 3.1 RED — Add and run Vitest and Supertest cases with an isolated DB for “Enforce name uniqueness and fixed parentage” and restricted access. Record test names, exact commands and intended failure before implementation.
- [ ] 3.2 GREEN — Enforce name uniqueness and fixed parentage using the Core Admin guard and approved schemas. Rerun and record passing results.
- [ ] 3.3 REFACTOR — Review search and conflict handling and record regression reruns for this scenario.

## 4. Preserve room status and history when archiving

- [ ] 4.1 RED — Add and run Vitest and Supertest cases with an isolated DB for “Preserve room status and history when archiving” and restricted access. Record test names, exact commands and intended failure before implementation.
- [ ] 4.2 GREEN — Preserve room status and history when archiving using the Core Admin guard and approved schemas. Rerun and record passing results.
- [ ] 4.3 REFACTOR — Review search and conflict handling and record regression reruns for this scenario.

## 5. Verify #32 acceptance

- [ ] 5.1 Confirm at least eight Vitest unit cases per module (QA-01). Check success, validation, missing resources where applicable and 401/403 across ADM-05–08. Verify migrations and seeds in isolation.
- [ ] 5.2 Regenerate and lint services/core/openapi.yaml, compare every operation with §5.1 and reconcile shared changes.
- [ ] 5.3 Run applicable CI and coverage gates and `openspec validate add-screening-room-api --strict`. Record evidence and leave blocked checks open.
