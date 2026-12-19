## 1. Prepare T-032-05

- [ ] 1.1 Check ADM-09/10 in doc/api-design.md §§2, 5.1 and 11.3 against SCR-ADM-05 and BR-01/07/15/87/88/107. Check Figma and doc/screen-specification.md for route, keyboard and responsive states.

## 2. Load and edit a room layout

- [ ] 2.1 RED — Add and run Vitest, React Testing Library and applicable Compose Playwright cases for “Load and edit a room layout” and restricted access. Record test names, exact commands and intended failure before implementation.
- [ ] 2.2 GREEN — Load and edit a room layout in OpsAdminShell with the contracted API. Rerun and record passing results.
- [ ] 2.3 REFACTOR — Review draft state and keyboard controls and record regression reruns for this scenario.

## 3. Validate seat geometry and discard changes

- [ ] 3.1 RED — Add and run Vitest, React Testing Library and applicable Compose Playwright cases for “Validate seat geometry and discard changes” and restricted access. Record test names, exact commands and intended failure before implementation.
- [ ] 3.2 GREEN — Validate seat geometry and discard changes in OpsAdminShell with the contracted API. Rerun and record passing results.
- [ ] 3.3 REFACTOR — Review draft state and keyboard controls and record regression reruns for this scenario.

## 4. Publish safely and recover from conflicts

- [ ] 4.1 RED — Add and run Vitest, React Testing Library and applicable Compose Playwright cases for “Publish safely and recover from conflicts” and restricted access. Record test names, exact commands and intended failure before implementation.
- [ ] 4.2 GREEN — Publish safely and recover from conflicts in OpsAdminShell with the contracted API. Rerun and record passing results.
- [ ] 4.3 REFACTOR — Review draft state and keyboard controls and record regression reruns for this scenario.

## 5. Verify #32 acceptance

- [ ] 5.1 Confirm at least eight Vitest unit cases per module (QA-01). Run the integrated journey for SCR-ADM-05 on Compose. Verify focus, errors, loading, empty and success states at 768 and 1280 px.
- [ ] 5.2 Check the initial JS bundle budget and verify API payloads against Core OpenAPI.
- [ ] 5.3 Run applicable CI and coverage gates and `openspec validate add-seat-map-editor --strict`. Record evidence and leave blocked checks open.
