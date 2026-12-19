## 1. Prepare T-032-04

- [ ] 1.1 Check ADM-01–08 in doc/api-design.md §§2, 5.1 and 11.3 against SCR-ADM-01–04 and BR-106/107. Check Figma and doc/screen-specification.md for route, keyboard and responsive states.

## 2. Browse and maintain clusters

- [ ] 2.1 RED — Add and run Vitest, React Testing Library and applicable Compose Playwright cases for “Browse and maintain clusters” and restricted access. Record test names, exact commands and intended failure before implementation.
- [ ] 2.2 GREEN — Browse and maintain clusters in OpsAdminShell with the contracted API. Rerun and record passing results.
- [ ] 2.3 REFACTOR — Review form reuse and list context and record regression reruns for this scenario.

## 3. Browse and maintain rooms

- [ ] 3.1 RED — Add and run Vitest, React Testing Library and applicable Compose Playwright cases for “Browse and maintain rooms” and restricted access. Record test names, exact commands and intended failure before implementation.
- [ ] 3.2 GREEN — Browse and maintain rooms in OpsAdminShell with the contracted API. Rerun and record passing results.
- [ ] 3.3 REFACTOR — Review form reuse and list context and record regression reruns for this scenario.

## 4. Handle archive conflicts and navigation safely

- [ ] 4.1 RED — Add and run Vitest, React Testing Library and applicable Compose Playwright cases for “Handle archive conflicts and navigation safely” and restricted access. Record test names, exact commands and intended failure before implementation.
- [ ] 4.2 GREEN — Handle archive conflicts and navigation safely in OpsAdminShell with the contracted API. Rerun and record passing results.
- [ ] 4.3 REFACTOR — Review form reuse and list context and record regression reruns for this scenario.

## 5. Verify #32 acceptance

- [ ] 5.1 Confirm at least eight Vitest unit cases per module (QA-01). Run the integrated journey for SCR-ADM-01–04 on Compose. Verify focus, errors, loading, empty and success states at 768 and 1280 px.
- [ ] 5.2 Check the initial JS bundle budget and verify API payloads against Core OpenAPI.
- [ ] 5.3 Run applicable CI and coverage gates and `openspec validate add-venue-admin-screens --strict`. Record evidence and leave blocked checks open.
