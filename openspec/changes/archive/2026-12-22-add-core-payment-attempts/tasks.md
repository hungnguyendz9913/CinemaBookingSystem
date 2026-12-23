## 1. Validate and authorize `BKG-07/08`

- [x] 1.1 RED — Add shared schema and Supertest cases for Customer ownership, Guest grant access after hold expiry, expired grants, foreign booking and attempt IDs, malformed inputs and keys, cookie Origin, rate limits and `no-store`. Record the command and the expected pre-implementation failures.
  - The route initially returned 404 instead of 401, and the poll test exhausted its fixture without a limit.
  - `pnpm --dir services/core exec vitest run tests/integration/payment-attempts.test.js` against disposable PostgreSQL 17 with `btree_gist` returned 404 instead of 401 for unauthenticated reads and did not apply the route polling limit.
- [x] 1.2 GREEN — Add v1 schemas and mount the routes on existing Core checkout access, Origin, rate-limit and error-envelope conventions. Rerun the same cases and confirm denied requests leave attempt and delivery state untouched.
  - HTTP tests against PostgreSQL passed for Customer ownership, live and expired Guest grants, mismatched booking scope, key and mode validation, Origin and throttling.
- [x] 1.3 REFACTOR — Review authorization order and response filtering. Rerun schema and perimeter tests for both new routes and the existing checkout routes. Record the results.
  - A separate malformed-JSON RED case received 400 without a no-store header. The scoped header now precedes JSON parsing and the test passes. Existing checkout and public-seat coverage was rerun locally. Default limits are 12 initiation requests and 45 status reads per authenticated principal per minute, with environment overrides and the existing global IP limit.

## 2. Accept and persist payment initiation

- [x] 2.1 RED — Add Postgres/Supertest cases for valid locked checkout and initial pending ACK, unlocked checkout, closed sales, expired hold and equality at both cutoffs, missing owned units, unavailable mode, rollback on an outbox write failure, canonical replay and concurrent requests with equal/different keys. Include replay after hold expiry with live authorization and rejection after grant expiry. Record expected pre-fix status and row-count failures.
  - The forced outbox constraint expected 500 before row checks. Core instead returned 404 before implementation. The checkout eligibility unit suite covers equality at both cutoffs.
  - The same RED command failed all ten cases. Initiation returned 404 instead of 202/409, concurrent callers received no acceptance, and the forced outbox constraint test received 404 before reaching the transaction.
- [x] 2.2 GREEN — Add the Core projection and financial replay migrations after checkout/outbox, following Database Design §2.5. Implement serialized authorization and eligibility checks, stable IDs and atomic attempt/replay/outbox insertion. Rerun the same tests and verify the locked snapshot and original hold remain unchanged.
  - PostgreSQL integration passed same-key and different-key races, rollback of attempt and replay, Guest replay after hold expiry and rejection at grant expiry.
  - The post-expiry regression returned `CONFLICT` after reaping the hold. The targeted rerun now verifies `HOLD_EXPIRED`.
- [x] 2.3 REFACTOR — Check indexes, retention, migration order and the documented lock order. Verify repeat migration and disposable rollback, then rerun initiation, checkout-lock and hold-replacement cases. Record the evidence and physical schema decisions.
  - A disposable database applied 19 migrations, rolled back only 202612220001_booking_payments.js, reapplied it and reported already up to date. Core shares the existing held selection checks and lock order with checkout. The financial replay and outbox command remain retained.

## 3. Deliver and recover through `S2S-01/02`

- [x] 3.1 RED — Add deterministic Vitest and isolated Core integration cases for the Payment proof scopes and separate key, 5 s timeout, classification of retryable and terminal transport errors, lost ACK, unknown `S2S-02`, six-delivery budget, competing claims, stale lease updates, restart and cutoff. Verify payments and Notification jobs cannot be claimed by the wrong worker. Record each intended pre-fix failure.
  - The filtered integration RED run failed because the Payment client and worker were missing. The status recovery test also returned pending with no collected amount.
- [x] 3.2 GREEN — Wire the Core Payment client and Payment-scoped outbox worker using shared schemas and signing. Add the durable claim/attempt budget, same-ID lookup-before-retry path and the cutoff guard. Run the same cases with deterministic timing and a controllable Payment peer.
  - Payment client unit tests and PostgreSQL integration verified scopes, bounded timeout and budget, lookup before resubmission, cutoff, and unchanged Notification jobs.
- [x] 3.3 REFACTOR — Review short transactions, request correlation, secret redaction, shutdown and lease fencing. Rerun the fault and restart cases with two workers, plus Notification outbox integration regressions. Record results.
  - Two competing workers and a simulated expired claim preserved one submission and protected verified state. The Compose test dropped a real Payment ACK, restarted Core, then recovered the same execution through BKG-08.

## 4. Read execution and preserve retry eligibility

- [x] 4.1 RED — Test `BKG-08` and `BKG-04` for historical and latest attempts, temporary upstream failures, mismatched evidence, verified terminal failure, success awaiting booking disposition, stale pending responses and closed/expired checkout. Cover a qualifying new intent after verified failure and denial while unresolved. Assert zero new initiation HTTP requests during status reads, zero ticket or seat mutations and an immutable quote. Record the expected pre-fix failures.
  - The PostgreSQL reload RED case returned latestAttempt null and retry true during a pending attempt. The verified status RED case still returned pending.
- [x] 4.2 GREEN — Add the shared Core attempt projection, validated evidence update and stable latest-attempt ordering. Wire authorized `BKG-08` lookup and replace the placeholder attempt summary/retry flag in `BKG-04`. Rerun the same suites and check the public view contains only approved fields.
  - The same cases passed with a stable latest summary, preserved locked quote, a new intent after verified failure and no new submission or seat changes during lookup.
- [x] 4.3 REFACTOR — Consolidate retry eligibility between creation and reads. Rerun outcome, concurrency, Guest-after-expiry, locked checkout reload and existing `BKG-06` replay tests. Record the latest-attempt order and handoff to `S2S-05`.
  - The Core checkout, payment client, checkout OpenAPI, public-seat and payment integration suites passed 90 tests in the refactor run. Failed attempts remain addressable after a later attempt and pending acknowledgement cannot overwrite terminal evidence.
  - A clock correction reproduced the previous failed attempt appearing as the latest after a fresh intent was accepted. The same reload case passed after assigning each insert a timestamp strictly later than its predecessor under the booking lock.

## 5. Publish the v1 Core contract

- [x] 5.1 RED — Add Core OpenAPI cases for both operations, the mandatory initiation key, mode and path parameters, authorization, the documented `202/200` examples and primary error responses. Record the missing-operation or contract failures.
  - pnpm --dir services/core exec vitest run tests/unit/checkout-openapi.test.js -t scoped failed because the payment operations were absent.
- [x] 5.2 GREEN — Register `BKG-07/08` in Core OpenAPI and generate the checked-in contract. Rerun the cases against the live route schemas, including `BKG-08`'s successful execution with confirmation still pending in this slice.
  - The route contract tests passed after adding BKG-07/08, including required parameter and header checks, approval of the documented status codes, and successful execution with confirmation pending.
- [x] 5.3 REFACTOR — Recheck deterministic generation and run `pnpm -r --if-present run check:openapi`. Verify existing checkout operation schemas and examples remain compatible. Record the diff review.
  - Regeneration produced the same file hash. Workspace OpenAPI lint passed. The Payment readiness warning about a missing 4xx existed before this change.

## 6. Verify the service handoff

- [x] 6.1 Run lint, typecheck, build and workspace unit/component tests. Run `node scripts/isolated.js integration core`, `node scripts/isolated.js coverage core` and `node scripts/workspaces.js coverage core`. Record all four Core coverage metrics, applicable `QA-01` counts and `QA-02` route results.
  - Workspace lint, typecheck, build and unit/component runs passed. The final isolated Core integration run passed 214 cases, and isolated coverage passed all 484 cases. The workspace coverage gate confirmed 90.16% statements, 84.69% branches, 94.45% functions and 91.76% lines.
  - `QA-01` includes 11 Payment transport cases and 10 checkout eligibility cases. The `QA-02` payment suite has 17 cases, including BKG-07 acceptance, replay, denial and rollback, and BKG-08 authorization, unavailable peer, evidence validation and recovery. The migration regression now rolls back dependent migrations before dropping the booking tables.
- [x] 6.2 Run a Compose smoke test with separate Core and Payment DBs using an authorized locked booking, a real simulated execution, a lost acknowledgement, Core restart and subsequent `BKG-08` recovery. Assert one execution, stable IDs and amount, and a pending booking with no tickets. Run the existing Playwright regression suite and record the result or the exact blocker.
  - The isolated Compose smoke used an internal proxy to discard the initial Payment acknowledgement after acceptance. After restarting Core, BKG-08 returned the same attempt, Payment ID and amount. Payment had one execution and one result event. The booking stayed pending and its seat stayed held.
  - All 28 existing Playwright cases passed against the Compose stack using the current repository tests and the cached Playwright 1.66.0 image. The local run used direct startup commands for Core and Notification and reused the existing browser image while the duplicate fresh image build was downloading Chromium.
- [x] 6.3 Verify strict OpenSpec validation and document which saved IDs, evidence and transition guards the `S2S-05` follow-up consumes. Record blocked checks separately and carry the combined PR CI verification into issue #42 acceptance.
  - `openspec validate add-core-payment-attempts --strict` passed. The design's S2S-05 handoff records the retained command, opaque identities, verified evidence and confirmation guards. Remote CI remains a combined issue #42 acceptance check.

Record exact commands, intended RED failures, matching GREEN reruns and REFACTOR regression results for every group. Leave any unverified check incomplete.
