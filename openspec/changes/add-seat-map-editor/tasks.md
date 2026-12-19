## 1. Establish the acceptance fixtures

- [x] 1.1 Verify links from SCR-ADM-03/04, the Admin guard and the Core OpenAPI operations ADM-03/07/09/10. Define an empty room, the supplied two-segment A/B/C layout with selected C1–C2, a malformed draft and two editors on one version as test fixtures. Document the approved BR-107 banner copy.

For each behavior below, record test names, exact commands and actual expected assertion failures before GREEN. Repeat those tests after implementation and record the results, then record the post-refactor regression run. Setup failures do not count as RED. Leave blocked checks open.

## 2. Protect and load SCR-ADM-05

- [x] 2.1 RED — Run RTL route cases for six entry conditions (Admin, guest, Customer, Staff, Manager and expired session), invalid UUID, missing room, read retry and late response after room switch. Add Compose Playwright deep link and venue-to-editor entry.
- [x] 2.2 GREEN — Add the lazy Admin route, active sidebar, ADM-07/03 breadcrumb, ADM-09 load and room-list return. Rerun route and deep-link cases.
- [x] 2.3 REFACTOR — Review guard and request reuse. Rerun shell, venue and editor navigation suites with direct entry and internal list context.

## 3. Author an empty or published layout

- [x] 3.1 RED — Run Vitest draft fixtures for null version, adding rows/slots, rename, reposition, delete, duplicate coordinates/labels and deleting the final slot. Run RTL first-layout and property-panel cases.
- [x] 3.2 GREEN — Separate baseline, draft and selection. Implement first row and slot creation, position/label edits and removal with actionable validation. Rerun the same tests.
- [x] 3.3 REFACTOR — Review stable identities and shared schema use. Rerun draft and editor suites with an existing sparse layout and nonconsecutive seat numbers.

## 4. Edit segments and Couple seats

- [x] 4.1 RED — Run Vitest and RTL for Regular/VIP, valid neighbours on both sides, pair/split, no neighbour, two different rows, cross-aisle pairing and split/join of segments. Assert physical coordinates, order and no partial edits on rejection.
- [x] 4.2 GREEN — Implement selection, pair inspector, type and structural actions. Render a Couple as one grouped control backed by two validated slots. Rerun structural and inspector tests.
- [x] 4.3 REFACTOR — Review geometry transformations and messages. Rerun pair/aisle suites and validate full payloads using publishSeatMapSchema.

## 5. Match the reference and support keyboard navigation

- [x] 5.1 RED — Run RTL focus, arrow traversal, activation, keyboard pairing, inspector errors and legend cases. Run Compose Playwright at 1280 and 768 px for keyboard-only selection and access to all actions.
- [x] 5.2 GREEN — Build the screen marker, labelled segments and aisle, A/B/C row markers, preview legend, version banner and inspector using design.md. Make focus and selection distinct and announce edits. Rerun the same tests.
- [x] 5.3 REFACTOR — Inspect the desktop selected C1–C2 fixture against the supplied image, and tablet stacking, local scrolling, target sizes and focus return. Rerun RTL and Playwright at both widths.

## 6. Confirm discard and navigation

- [x] 6.1 RED — Run Vitest and RTL for clean inspection, dirty cancel/stay/discard, sidebar, back, room link and pending exit. Add Playwright browser-back and stay/discard journeys.
- [x] 6.2 GREEN — Guard dirty exits and pending writes. Restore the baseline on confirmed discard. Rerun navigation tests.
- [x] 6.3 REFACTOR — Review shared confirmation behavior and rerun dirty-state, keyboard and routing regressions.

## 7. Publish and refresh the real room

- [x] 7.1 RED — Run Vitest/RTL for the optional header on authorized requests including token renewal, unchanged legacy auth calls, null and numeric expectedVersion, frozen payload, dirty/invalid gates and double submit. Add Compose Playwright first publish → room readiness → revision → reload.
- [x] 7.2 GREEN — Implement validated version-impact confirmation, UUID per accepted intent, ADM-10 request, 201 feedback and ADM-09/room readiness refresh. Rerun request tests and real Core journey.
- [x] 7.3 REFACTOR — Review refresh and cache boundaries, including 201 followed by failed read and replay of a historical success. Rerun auth, venue, publication and readiness suites.

## 8. Recover from pending, stale and invalid writes

- [x] 8.1 RED — Run RTL cases for timeout after commit, Retry-After, identical replay, expiry, both 409 conflicts, indexed/global 422, 404 and lost authorization. Run a two-context Compose test with a stale expectedVersion.
- [x] 8.2 GREEN — Preserve draft and frozen attempt, implement controlled retry/reconcile and explicit stale reload. Highlight errors against submitted slots. Rerun all rejection/recovery cases.
- [x] 8.3 REFACTOR — Review retry scoping after changes of room, identity, payload and version. Rerun concurrency, auth and pending-exit tests; verify a lost response cannot cause duplicate publication.

## 9. Verify #32 acceptance

- [x] 9.1 Run `pnpm test:unit`, `pnpm test:integration core` and `pnpm test:e2e`. Record QA-01 minimum eight unit cases per logic module, RTL inspector/map coverage, denied links, first publication, readiness, revision and stale editor on isolated Compose. Record applicable service coverage and CI gates.
- [x] 9.2 Run `pnpm lint`, `pnpm typecheck`, `pnpm --dir apps/web build` and `pnpm --dir apps/web check:bundle`. Record initial gzip size against PERF-03 ≤250 KB.
- [x] 9.3 Run `openspec validate add-seat-map-editor --strict` and `git diff --check`. Cross-check the scenarios against recorded evidence, including the four recovery outcomes (stale version, key conflict, pending, invalid geometry). Refer historical showtime pin verification to #36/T-032-03.

## Evidence

- Verified venue-list and venue-editor hrefs, RequireAuth on /admin and Core OpenAPI ADM-03/07/09/10. seat-map-fixtures.js represents the empty room, selected C1–C2 in the desktop layout, an incomplete pair and concurrent snapshots. Banner copy: “Phiên bản mới áp dụng cho suất chiếu tạo sau. Suất chiếu hiện có giữ nguyên sơ đồ ghế.”

- RED before web edits: `pnpm --dir apps/web exec vitest run seat-map` failed 17 editor RTL cases (unmatched route, missing redirects, editor controls and recovery). `pnpm --dir apps/web exec vitest run seat-map-state` passed three contract fixtures and failed nine draft model cases. Compose suite started against the pre-change web source.

- Groups 3–4 GREEN and regression: `pnpm --dir apps/web exec vitest run seat-map` passed 41 tests after introducing physical slot transformations, aligned sparse rows and draft identities. Focused RED `pnpm --dir apps/web exec vitest run seat-map -t 'aligns unequal'` caught absent physical column alignment. `-t 'renames an existing|preserves draft identities'` caught the absent row rename and draft identity assignment. Unit and RTL now cover geometry, sparse alignment, row/slot labels, pair/aisle rejection, deletion and retaining physical seat numbers. Core regression `pnpm test:integration core` passed 85 tests including all 12 seat-map tests.

- Publication RED on Compose at both widths: `pnpm test:e2e` did not observe an ADM-10 POST after confirmation. Focused RED `pnpm --dir apps/web exec vitest run seat-map -t 'browser randomness'` reproduced a missing request and browser exception when randomUUID is unavailable.

- `pnpm lint` and `pnpm typecheck` passed. `pnpm --dir apps/web build` and `pnpm --dir apps/web check:bundle` passed with 126.51 KB initial JS gzip versus the 250 KB PERF-03 limit. The seat-map route remains lazy-loaded.

- Additional component regression `pnpm --dir apps/web exec vitest run seat-map` passed 46 cases, including the HTTP UUID fallback, denied or deleted publications and 422 labels with a fresh key after correction. `pnpm --dir apps/web test:unit` passed all 171 web tests. Chrome review at 1280×1024 showed a 619 px map and 333 px inspector; at 768 px they stack without page overflow. Pair labels remain individually editable.

- Groups 2 and 6: the pre-change run failed the guest deep link and editor-entry cases. GREEN and regression passed the guest redirect in `pnpm test:e2e`, loaded editor from the real room list at both widths and reached ADM-10 after browser Back → Stay. RTL covers all denied roles, malformed/missing resources, read retry, approved list context, stale responses, sidebar stay/leave and restoring the accepted snapshot after discard. No unpublished layout renders on a failed read.

- Group 5: initial RTL missed the grouped control and initial Compose could not reach keyboard navigation. Regression exercises arrow movement, Space activation, paired identity, the physical column and focus/labels. Reviewed both Chrome screenshots against the supplied desktop reference, retaining the separate pair labels, approved BR-107 text and shared sidebar ordering. Playwright exercised the keyboard path and verified zero page-wide overflow at 768 and 1280 px before publishing.

- Compose RED regression after the HTTP UUID fix: first ADM-10 returned 201 and the read-back GET returned 200, but browser reload redirected both widths to sign-in. Playwright trace showed AUTH refresh returned 200, then the first authenticated room GET omitted Authorization and returned 401. This race did not reproduce in jsdom. Keep the browser reload as the failing regression for the auth synchronisation fix.

- Focus RED: `pnpm --dir apps/web exec vitest run seat-map -t 'surviving physical'` showed that splitting a pair left focus on the document body instead of C1.

- Groups 7–8 GREEN and regression: each real seat-map Playwright journey passed at 768 and 1280 px after synchronizing the restored bearer before route queries. ADM-10 returned 201 for first/revised layouts and 409 for a second session with a stale draft; reload and room readiness passed. Unit/RTL verified Retry-After, expiry, identical replay before expiry, distinct keys after 422, historical replay versus newer ADM-09, 404/401/403, token renewal and preserved draft validation. Final `pnpm --dir apps/web test:unit` passed 178 tests. Chrome confirmed focus returns to C1 after split. Initial bundle after synchronizing the bearer is 126.52 KB gzip. The first successful editor Compose run exhausted the shared demo Admin login limit before the venue flows, so the final suite reuses two isolated browser sessions across both widths.

- Final suite: `pnpm test:unit` passed 178 web, 61 shared, 117 Core and 31 Notification tests. `pnpm test:integration core` passed 85/85, including all ADM-09/10 integration cases. `pnpm test:e2e` passed all eight available Compose journeys with 768/1280 keyboard checks against one room, first publication, reload, revision, stale 409, room readiness, conflict departure and both venue regressions. Eight BR-106 showtime-dependent archive cases remain skipped under the previous venue change (#36). Core service code is unchanged from the recorded 91.13% line coverage baseline in the venue change. Local lint, typecheck, production build, bundle gate (126.52 KB gzip), OpenSpec strict validation and diff checks passed.
