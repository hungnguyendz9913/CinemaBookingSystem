# Tasks

For every RED step, record the test names, exact commands and observed assertion failures before editing production code. A setup error does not count. Rerun the same tests in GREEN and record the actual results. Record regressions and commands in REFACTOR, and leave any blocked step open with its blocker. Test requirements follow requirement.md §7 and Architecture §10.3.

## 1. Contract review (T-039-01)

- [x] 1.1 Obtain team approval for ADM-25–29, the inherited `verifyEmailAndSetPassword` extension and the S2S-06 `operational_invitation` variant in design.md. Record the review reference and resolution for BR-101 replacement timing, rate limits, permitted security transitions and pending-account recovery.
  - Approval recorded in this session on 2026-12-24. The requester approved the draft, including automatic replacement within the existing issuance budget and the documented pending-account and security transitions.
- [x] 1.2 Publish the approved definitions in doc/api-design.md in sync with the OpenSpec deltas. Check examples, operation inventory, role matrix, issue #43 ownership and endpoint totals against the approved review. Run `openspec validate user-administration-and-invitations --strict` before implementing.
  - Published in api-design.md §§3, 4.3, 5.5, 7.2 and 8. Strict validation passed.

## 2. User list and detail (T-039-02)

- [x] 2.1 RED. Add Vitest query/DTO tests, Core Supertest cases for filtered/paged reads, valid and missing detail, unknown filters, all role guards and safe response fields, plus React Testing Library checks for list and detail access, loading, empty and recovery states. Run and record failures.
  - RED: `pnpm --filter @cinema-booking-system/core exec vitest run tests/unit/admin-users.test.js` failed all nine cases because the list schema was missing. `CORE_DATABASE_URL=postgres://cinema_test@127.0.0.1:55439/issue39_core pnpm --filter @cinema-booking-system/core exec vitest run tests/integration/admin-users.test.js` failed all three list/detail scenarios at the missing route (404). `pnpm --filter @cinema-booking-system/web exec vitest run tests/component/admin-users.test.jsx` failed both cases at the missing user link and empty state.
- [x] 2.2 GREEN. Implement ADM-25/26, shared validation, React routes in the existing Admin shell, list/detail states and documented response allowlists. Generate Core OpenAPI for these operations and rerun 2.1.
  - GREEN: the documented focused Core unit and integration commands passed (12 cases total), the focused Web command passed (2 cases), and Core OpenAPI generated successfully.
- [x] 2.3 REFACTOR. Rerun Core unit and isolated integration suites and Web tests after cleanup. Check deterministic sort, isolation and generated OpenAPI. Record results.
  - Core's PostgreSQL 17 coverage run passed all 397 cases and the Web list/activation component rerun passed all 14 cases. The added log-privacy case initially caught an identity query in Pino output and passed after redaction. Core OpenAPI generated and linted.

## 3. Invitation delivery compatibility (T-039-03)

- [x] 3.1 RED. Add unit tests for the invitation variant, safe link, expiry and escaping. Add Notification Supertest tests for valid intake, duplicate delivery, conflicting payload, caller authentication, invalid template input and existing verification compatibility. Run and record failures.
  - RED: `NOTIFICATION_DATABASE_URL=postgres://cinema_test@127.0.0.1:55439/issue39_notification pnpm --filter @cinema-booking-system/notification exec vitest run tests/unit/email-template.test.js tests/integration/s2s-intake-and-smtp.test.js`. Five cases failed as expected: intake rejected the invitation template, the subject used Customer copy, and three invalid fragment/credential cases accepted invalid links. Eighteen existing or inherited validation cases passed.
- [x] 3.2 GREEN. Extend S2S-06 validation and rendering with `operational_invitation` under the existing S2S, SMTP and payload cleanup guarantees. Generate Notification OpenAPI and rerun 3.1.
  - GREEN: Notification OpenAPI generated successfully. The focused cases passed in the full isolated Notification run below.
- [x] 3.3 REFACTOR. Rerun Notification unit and isolated integration suites and verify generated OpenAPI and unchanged verification delivery behavior. Record results.
  - `NOTIFICATION_DATABASE_URL=postgres://cinema_test@127.0.0.1:55439/issue39_notification pnpm --filter @cinema-booking-system/notification exec vitest run tests/unit tests/integration` passed all 52 cases.

## 4. Invitation, resend and activation (T-039-03)

- [x] 4.1 RED. Add Vitest policy tests, Core Supertest cases for invite and resend success, duplicate email, inactive cluster, invalid roles, rate boundaries, idempotent/concurrent writes and activation versus resend. Include valid and expired proof redemption, wrong password input, old proof invalidation, Customer resend isolation and sign-in with the assigned role/cluster. Add React Testing Library invitation, resend and activation recovery cases and a Compose/Mailpit Playwright journey from Admin invite through invitee sign-in. Run and record failures.
  - Core's initial mutation RED run had a fixture typo (`cinema_clusters.status` instead of `is_active`), so that run does not count as RED. The corrected Supertest file was rerun against the unchanged base `f1c23d8` with `CORE_DATABASE_URL=postgres://cinema_test@127.0.0.1:55440/issue39_baseline pnpm --filter @cinema-booking-system/core exec vitest run tests/integration/admin-users.test.js`, confirming the routes failed with 404 on the base. Before the UI edits, `pnpm --filter @cinema-booking-system/web exec vitest run tests/component/admin-users.test.jsx` failed both editor cases at the missing forms. The original Compose RED was blocked at setup. After Docker Desktop became available, the same Playwright test ran in a disposable Compose checkout of the unchanged baseline `f1c23d8` using `pnpm run test:e2e` with the runner narrowed to `tests/admin-users.spec.js`. It reached the signed-in Admin placeholder and failed as expected because the invitation link was absent.
- [x] 4.2 GREEN. Implement ADM-27/28 and the verification extension, including durable issuance history, atomic Core outbox `operational_invitation.requested` and needed replay migrations. Integrate the Admin form with ADM-01/03 and reuse SCR-AUTH-03. Generate Core OpenAPI and rerun 4.1.
  - Core and Web verification passed for invite, replay, resend, replacement and activation. Chromium with Mailpit passed the full flow on the isolated local stack. Core OpenAPI generated and linted.
- [x] 4.3 REFACTOR. Rerun Core unit and isolated integration suites, Web tests, and the Playwright invitation journey alongside authentication regressions. Verify migrations and local/test fixtures on the isolated stack. Record results.
  - Fresh PostgreSQL 17 databases migrated and seeded. Playwright completed the invite, cooldown, resend and activation journey against Core, Notification and Mailpit. The inherited Customer verification journey also passed.

## 5. Account updates and revocation (T-039-04)

- [x] 5.1 RED. Add Vitest account transition tests, Core Supertest coverage for safe name edits, authorized role/cluster/lock changes, invalid combinations, final-Admin and self-edit guards, pending proof replacement and rate failures, and old token and refresh-family rejection. Exercise concurrency with activation, refresh and another Admin update. Add React Testing Library assignment, warning and validation tests, and Playwright coverage for a session ending after an Admin edit. Run and record failures.
  - The corrected baseline rerun above failed the account-update journeys at the first missing endpoint. The pre-implementation component run could not find the role editor. A targeted run of `CORE_DATABASE_URL=postgres://cinema_test@127.0.0.1:55439/issue39_core pnpm --filter @cinema-booking-system/core exec vitest run tests/integration/admin-users.test.js -t 'does not issue'` returned 200 instead of 403 before the user-lock fix. Compose is blocked at setup.
- [x] 5.2 GREEN. Implement ADM-29, role and cluster guards, atomic revocation and pending invitation behavior approved in 1.1, and SCR-ADM-14 feedback. Generate Core OpenAPI and rerun 5.1.
  - Core verification passed for pending assignment replacement, permission guards, login/lock serialization and old access/refresh rejection. The component warning and Chromium session-revocation journey passed.
- [x] 5.3 REFACTOR. Rerun the affected Core, Web and Playwright suites, including existing Admin permissions and authentication coverage. Record results and verify the contract and migration as part of the feature.
  - The final focused Core Supertest run passed 15 cases, including concurrent invite, activation/resend, competing Admin security edits and stale session handling. Chromium verified the target session ended after locking the account.

## 6. Integrated verification

- [x] 6.1 Verify shared Core, Notification and Web behavior with `pnpm test`, `pnpm run test:integration core`, `pnpm run test:integration notification` and `pnpm run test:e2e`. Check Admin at 768 and 1280 px and activation at 360, 768 and 1280 px.
  - `pnpm test` passed, including 291 Web tests. `CORE_DATABASE_URL=postgres://cinema_test@127.0.0.1:55440/issue39_core pnpm --filter @cinema-booking-system/core exec vitest run --coverage --testTimeout=20000` passed 399 cases on PostgreSQL 17 before the two additional focused concurrency cases. `NOTIFICATION_DATABASE_URL=postgres://cinema_test@127.0.0.1:55440/issue39_notification pnpm --filter @cinema-booking-system/notification exec vitest run --coverage` passed 52 cases.
  - `BASE_URL=http://localhost:53039 MAILPIT_URL=http://127.0.0.1:58025 pnpm --filter ./e2e exec playwright test admin-users.spec.js auth-journeys.spec.js` passed four Chromium journeys, including the viewport checks, on a local stack with PostgreSQL 17, Core, Notification, Mailpit and Vite.
  - See Docker Desktop verification below for the Compose results. The full Core suite passed on this branch after applying the showtime test fixture fix.
- [x] 6.2 Verify lint, typecheck, build, security and coverage gates required by CI. Regenerate and lint Core and Notification OpenAPI using their workspace scripts and check the generated exit status and diff against the approved contracts. Record the CI evidence and any blocked checks.
  - Local `pnpm run lint`, `pnpm run typecheck`, `pnpm run build`, Web `check:bundle`, and Core and Notification OpenAPI generation and lint passed. Initial JS was 128.08 KB gzip with zero secret scan findings. `pnpm run audit:ci` found zero vulnerabilities. Core and Notification exceeded the 60% gate for all four metrics (line coverage 91.81% and 83.36%).
  - GitHub Actions has not run on this local change.

## 7. Merge review corrections

- [x] 7.1 RED. Reproduce the discarded SCR-ADM-14 role draft after ADM-28 succeeds with React Testing Library and record the assertion failure.
  - `pnpm --filter @cinema-booking-system/web exec vitest run tests/component/admin-users.test.jsx -t "preserves an unsaved role change"` failed because Manager was no longer selected after resend succeeded.
- [x] 7.2 GREEN. Preserve unsaved edits on resend while refreshing invitation metadata and rerun the regression.
  - The Admin user and authentication component suites passed with the resend regression included.
- [x] 7.3 REFACTOR. Rerun the Admin and authentication component suites and the Compose invitation journey.
  - The Web component suites passed in `pnpm test`. The focused `admin-users.spec.js` journey passed using host Chromium against the isolated Docker Desktop Compose stack. It verified the unsaved name survives resend and confirmed activation, Staff sign-in and session revocation after lock.
- [x] 7.4 RED. Compare S2S-06 payload acceptance on the pre-merge branches. Record the missing invitation variant on main and the missing ticket variant on the old issue branch.
  - A Node probe loaded both actual Zod schemas. `operational_invitation` passed only the old issue branch and `ticket_e_tickets` passed only main at `af88db8`.
- [x] 7.5 GREEN. Integrate the approved invitation variant into #43's schema, validation, renderer and generalized Core relay. Verify invitation and ticket intake, delivery and existing status reads.
  - Core's relay unit suite passed with ticket, verification, credential notice and both invitation outbox formats. All 20 Notification integration tests passed on isolated PostgreSQL 17, including invitation deduplication, SMTP, scoped status lookup and electronic ticket delivery.
- [x] 7.6 REFACTOR. Regenerate both OpenAPI documents and run the Core, Notification and browser regressions on the integrated branch.
  - `pnpm test` passed all 1,165 tests, including the Web component suites. Lint, typecheck, build, Web bundle checks and dependency audit passed. Both regenerated OpenAPI documents passed `pnpm -r --if-present run check:openapi`. Payment's existing missing `4xx` documentation warning remained.
  - The Core seed idempotency test failed when another fixture left a third cluster in the test database. The assertion now targets the fixed demo clusters by name and ID. On disposable PostgreSQL 17 with temporary in-memory storage, `pnpm --filter @cinema-booking-system/core exec vitest run tests/integration --hookTimeout=60000 --testTimeout=60000` passed all 297 tests. The Notification and Payment integration suites passed all 20 and 44 tests respectively.
  - `pnpm run test:e2e` passed all 38 Chromium journeys on Docker Desktop with the temporary Compose startup override and serialized build retry. A second run using host Chromium against the Compose services also passed all 38 journeys. Both covered Admin invitations, customer email verification and electronic ticket delivery.

## Docker Desktop verification

- Docker Desktop Linux Engine 28.5.1 was available from WSL after launch. Cold starts timed out while initializing PostgreSQL on disk and installing Core's runtime dependencies. The retries kept the project's health probes and used a temporary local Compose override for PostgreSQL storage and startup timing.
- `pnpm run test:integration notification` passed all 13 tests with the override.
- `pnpm run test:integration core` passed all 15 issue #39 tests and 184 of 185 tests overall with the override. The failure was the existing showtime fixture collision in `showtime-migration.test.js`. A disposable checkout of the same change with the separate test-only fix `b7242e7` passed all 186 Core integration tests.
- The focused Playwright journey in `tests/admin-users.spec.js` passed against the healthy Compose stack using the Playwright runner image built for the baseline comparison. It covered invitation, cooldown, resend, activation and revocation after locking an account.
- The full `pnpm run test:e2e` suite passed all 26 Chromium journeys with the temporary Compose startup override. The separate baseline Compose run reached the signed-in Admin placeholder and failed on the missing invitation link, confirming the expected RED result.
- Applied the existing showtime test-only fix `b7242e7` as `1f6dabe`. Reran `pnpm run test:integration core` on the issue #39 branch with the same temporary PostgreSQL override. All 186 tests passed and Compose cleaned up the temporary project. Task 6.1 is complete.
