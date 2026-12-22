## 1. Verify inputs for #32 / T-032-04

- [x] 1.1 Compare the six routes in design.md with doc/sitemap.md, doc/screen-specification.md SCR-ADM-01–04 and the four desktop references. Record the DEC-06 additions and omitted counts against doc/ui-traceability.md FR-11.
- [x] 1.2 Compare ADM-01–08 fixtures, query defaults, payloads and errors with doc/api-design.md §§2, 5.1, 11.3, Core OpenAPI and shared schemas. Check Compose users, database isolation, #36 schema availability and T-032-05 route availability separately.

For each group below record test names, exact commands and actual results here or in the work report. Before GREEN record intended RED failures for missing behavior, excluding setup errors. Rerun identical tests for GREEN and record regression results after REFACTOR. Leave blocked checks open. RTL means React Testing Library. Run Playwright against isolated Compose.

## 2. Protect all venue routes

- [x] 2.1 RED — Run RTL route cases for session loading, Admin, visitor, Customer, Staff and Manager across all six URLs, 401/403 and stale session data. Run Playwright Admin landing and denied deep links. Verify failures for missing protected screens.
- [x] 2.2 GREEN — Wire lazy routes, RequireAuth, OpsAdminShell and authorizedRequest. Rerun the route and Playwright cases and verify denied roles issue no venue reads.
- [x] 2.3 REFACTOR — Review shared guard and session handling. Rerun auth, shell, venue route and denied-link suites.

## 3. Find and page clusters and rooms

- [x] 3.1 RED — Run Vitest query boundary and return-context cases, RTL ADM-01/03/05 loading, empty, no matches, retry, stale responses and page correction cases, and Playwright search → rooms → back. Verify missing list behavior.
- [x] 3.2 GREEN — Implement both Vietnamese lists, scoped breadcrumbs, search, status, paging and independent return state. Rerun list tests and verify request parameters and totals.
- [x] 3.3 REFACTOR — Share paging and feedback where equivalent. Rerun query, list and Playwright navigation tests including direct entry.

## 4. Create and edit clusters

- [x] 4.1 RED — Run Vitest blank and 150/255 boundary cases, RTL ADM-02/03/04 payload, missing cluster, saved-only link and 422 cases, and Playwright create → edit → return. Verify missing editor behavior.
- [x] 4.2 GREEN — Implement SCR-ADM-02 trim, field errors, changed-field PATCH and confirmed return. Rerun cluster tests and verify refreshed list data.
- [x] 4.3 REFACTOR — Review schema reuse and editor reset on ID changes. Rerun validation, cluster RTL and Playwright cases.

## 5. Create and edit rooms under a verified parent

- [x] 5.1 RED — Run Vitest parent and 1–100 name boundaries, RTL ADM-03/06/07/08 invalid IDs, mismatched parent, 404, 409 CONFLICT and 422, and Playwright create → rename → return. Verify absent ownership checks and editor behavior.
- [x] 5.2 GREEN — Implement SCR-ADM-04 with locked cluster, name-only saves and retained errors. Rerun room tests and verify mismatches expose no editor, mutation or layout action.
- [x] 5.3 REFACTOR — Review common form behavior and parent checks. Rerun both editor suites and Playwright room journey.

## 6. Show readiness and link saved rooms

- [x] 6.1 RED — Run Vitest readiness combinations, RTL ADM-05/07 unpublished, published, archived parent and archived room cases, and Playwright saved-room link checks. Verify missing status distinctions and destinations.
- [x] 6.2 GREEN — Render layout version state separately from schedulable and parent restrictions. Link saved records only. Rerun readiness tests and assert the exact SCR-ADM-05 href from list and editor.
- [x] 6.3 REFACTOR — Consolidate status presentation. Rerun readiness and link suites, checking that counts trigger no extra requests.

## 7. Guard navigation and recover uncertain saves

- [x] 7.1 RED — Run Vitest dirty and pending transitions, RTL cancel, breadcrumb, sidebar, layout exit, double submit and lost POST/PATCH response cases, plus Playwright browser back and discard. Verify missing guards and reconciliation.
- [x] 7.2 GREEN — Implement COMMON-09/13 and OPERATIONS-04 for both forms. Rerun these cases and verify retained values, single submission, authoritative reads and no automatic replay.
- [x] 7.3 REFACTOR — Review shared navigation and recovery logic. Rerun both editor suites and Playwright stay/discard paths.

## 8. Archive and restore venues

- [x] 8.1 RED — Run Vitest status transitions and RTL ADM-04/08 confirmation, cancel, status-only PATCH, restore, 409 CATALOG_IN_USE and 500 cases using controlled responses. Add the Playwright cases in §10 and run them where available. Verify missing lifecycle actions and feedback.
- [x] 8.2 GREEN — Implement BR-106 consequences, confirmation, refresh and error recovery. Rerun status and RTL cases and verify cluster changes preserve room status.
- [x] 8.3 REFACTOR — Review confirmation reuse and focus return. Rerun status, list, readiness and editor suites.

## 9. Verify accessible responsive interaction

- [x] 9.1 RED — Run RTL accessible name, error focus and announcement cases and Playwright keyboard journeys at 768 and 1280 px. Record missing interaction or overflow failures.
- [x] 9.2 GREEN — Apply doc/design-system.md §9, responsive navigation, labelled table scrolling and dialog focus management. Rerun the same RTL and Playwright checks at both widths.
- [x] 9.3 REFACTOR — Review shared styles and controls. Rerun keyboard and responsive suites and compare all four desktop screens with the supplied images and documented adjustments.

## 10. Verify real archive journeys with #36

For #53, `venues.spec.js` creates separate `free`, `draft`, `on_sale` and `started` fixtures against the migrated Compose project. It uses the production Admin APIs, OPS-02 and OPS-06. No fixture JSON is required.

- [x] 10.1 Run the §8 Compose Playwright cases against Core with the real showtime schema. Verify archive and restore with no references and draft-only references for clusters and rooms. Reload to verify child statuses and scheduling restrictions.
  - The four `free` and `draft` journeys passed against Core and PostgreSQL on Compose. All eight BR-106 cases ran with host Chrome using `pnpm --dir e2e exec playwright test --config $browserConfig venues.spec.js seat-map.spec.js showtime-journeys.spec.js` (14 passed, 0 skipped). The temporary config retained the project's Playwright settings and selected Chrome. The Compose stack used the E2E rate limits in `scripts/isolated.js` and ran Knex and Node directly from the built images because PNPM's dependency check delayed startup locally.
- [x] 10.2 Verify on_sale and started references each block cluster and room archive with 409 CATALOG_IN_USE and active status after reload. Record real results separately from RTL fixtures. Missing schema is a blocker. Report Core discrepancies to T-032-01/02 and add a RED → GREEN → REFACTOR group before any web fix.
  - All four `on_sale` and `started` cases returned `409 CATALOG_IN_USE` through the UI and retained the active state after reload. No frontend changes were needed.

## 11. Acceptance and regression evidence

- [x] 11.1 Run `pnpm test:unit`, `pnpm test:integration` and `pnpm test:e2e`. Check QA-01 ≥8 Vitest cases per module, QA-03 form/table coverage, isolated Core regressions and the complete Admin journey including denied access. Record any pending #36 or T-032-05 checks explicitly.
- [x] 11.2 Run `pnpm lint`, `pnpm typecheck`, `pnpm --dir apps/web build` and `pnpm --dir apps/web check:bundle`. Record initial gzip size against PERF-03 ≤250 KB and applicable CI and coverage evidence per doc/system-architecture.md §§9.4, 10.3.
- [x] 11.3 Run `openspec validate add-venue-admin-screens --strict` and `git diff --check`. Check each spec scenario against recorded results and leave unverified tasks open.

## Evidence

- Checked six sitemap paths and ADM-01–08 against Core OpenAPI and shared schemas. See design.md for DEC-06 and image differences. scripts/isolated.js supplies isolated Compose and seeded Admin/Manager. Core migrations end at 202612170007 without showtimes (#36). T-032-05 destination pending.

- RED §§2–9 before web edits — `pnpm --dir apps/web exec vitest run venues --testTimeout=4000` 46 failed, 16 passed. venues.test.jsx protects/Admin loads missed nested routes, rejects 401/403 and retries/stale pages had no reads. Changed name, duplicate, dirty exit, lost write, archive and focus cases found no forms or actions. Existing schema boundaries passed. `pnpm --dir apps/web exec vitest run venues -t 'rejects query|preserves both|distinguishes layout|pending create'` 8 failed on missing query alerts, return links, readiness and pending form. `pnpm test:e2e` Manager cannot open a venue editor missed forbidden redirect. UC-16 journeys require the absent create link. #36 fixtures unavailable.

- GREEN §§2–9 — reran the exact RED commands above. Vitest 70/70 and targeted 8/8 passed. `pnpm test:e2e` 6 passed including Manager deep link and both UC-16 journeys (RED timed out waiting for + Tạo cụm rạp, GREEN completed save, back/discard, rename and return). Eight BR-106 checks skipped pending #36. No T-032-05 route yet, href checked.

- Additional RED §§5,7 — `pnpm --dir apps/web exec vitest run venues -t 'reconciliation read|loses its parent|pending write'` 3 failed. A failed reconciliation read unmounted the editor, a missing parent on creation reloaded the form and pending writes allowed premature discard.

- Additional GREEN §§5,7 — identical focused command passed 3/3. RED §9 — `pnpm --dir apps/web exec vitest run venues -t 'returns focus'` failed because focus moved to body after dismissal. Chrome 1280 × 1024 also lost the trigger on Escape and cancel.

- REFACTOR §§2–8 — extracted editorState, layoutStatus and venueLinks, kept a shared list and editor under the protected lazy router. `pnpm test:unit` passed (web 124, shared 61, Core 117, Notification 31). `pnpm test:e2e` rerun passed 6 with 8 skipped under §10. `pnpm test:integration` requires a service argument, `pnpm test:integration core` passed 85/85 with isolated DB. Additional GREEN §9 — same focus test passed and Chrome verified focus return after both Escape and cancel.

- REFACTOR §9 and acceptance — reviewed four Chrome 1280×1024 renders with mock records against the supplied images. Retained shell menu labels/order, adjusted spacing and logout alignment. Tablet and desktop keyboard checks ran in UC-16. Final `pnpm --dir apps/web test:unit` passed 125/125 (17 venue unit cases and 62 RTL cases). `pnpm lint`, `pnpm typecheck`, final `pnpm --dir apps/web lint`, `pnpm --dir apps/web typecheck`, `pnpm --dir apps/web build` and `pnpm --dir apps/web check:bundle` passed, 126.40 KB initial gzip. `node scripts/isolated.js coverage core` initially hit an ADM-04 timeout and unexpected registration 429 under load, standalone rerun 202/202, 91.13% lines, 90.11% statements, 83.36% branches, 95.79% functions. `openspec validate add-venue-admin-screens --strict` and `git diff --check` passed. All 20 scenarios mapped to venue RTL/Playwright and shell checks. §10 remains open for #36. Supply VENUE_SHOWTIME_FIXTURES to the Playwright container with free, draft, on_sale and started entries, each containing clusterId and roomId for isolated seeded records.
