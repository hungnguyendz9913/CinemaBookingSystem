## 1. Prepare T-032-03

- [ ] 1.1 Check ADM-09/10 in doc/api-design.md §§2, 5.1 and 11.3 against SCR-ADM-05 and BR-01/07/15/87/88/107. Confirm migration ownership, constraints and fixture requirements with Core contributors.

## 2. Read the current layout and handle first publication

- [ ] 2.1 RED — Add and run Vitest and Supertest cases with an isolated DB for “Read the current layout and handle first publication” and restricted access. Record test names, exact commands and intended failure before implementation.
- [ ] 2.2 GREEN — Read the current layout and handle first publication using the Core Admin guard and approved schemas. Add coordinated layout migrations, constraints and fixtures. Rerun and record passing results.
- [ ] 2.3 REFACTOR — Review version comparison and seat validation and record regression reruns for this scenario.

## 3. Validate geometry and Couple groups

- [ ] 3.1 RED — Add and run Vitest and Supertest cases with an isolated DB for “Validate geometry and Couple groups” and restricted access. Record test names, exact commands and intended failure before implementation.
- [ ] 3.2 GREEN — Validate geometry and Couple groups using the Core Admin guard and approved schemas. Rerun and record passing results.
- [ ] 3.3 REFACTOR — Review version comparison and seat validation and record regression reruns for this scenario.

## 4. Publish atomically with version and replay checks

- [ ] 4.1 RED — Add and run Vitest and Supertest cases with an isolated DB for “Publish atomically with version and replay checks” and restricted access. Record test names, exact commands and intended failure before implementation.
- [ ] 4.2 GREEN — Publish atomically with version and replay checks using the Core Admin guard and approved schemas. Rerun and record passing results.
- [ ] 4.3 REFACTOR — Review version comparison and seat validation and record regression reruns for this scenario.

## 5. Verify #32 acceptance

- [ ] 5.1 Confirm at least eight Vitest unit cases per module (QA-01). Check success, validation, missing resources where applicable and 401/403 across ADM-09/10. Verify migrations and seeds in isolation.
- [ ] 5.2 Regenerate and lint services/core/openapi.yaml, compare every operation with §5.1 and reconcile shared changes.
- [ ] 5.3 Run applicable CI and coverage gates and `openspec validate add-seat-map-publication --strict`. Record evidence and leave blocked checks open.
