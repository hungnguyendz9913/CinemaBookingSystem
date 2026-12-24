## 1. Compensation contracts and Payment ledger

For each RED step record test names, exact command and observed failure before production edits. Record the matching passing rerun for GREEN and the affected regression suites for REFACTOR. Use independent PostgreSQL 17 test databases for Core and Payment. Leave blocked checks open (Requirement §§5–7, QA-01/02/05/06).

- [x] 1.1 RED — Run shared schema and Payment migration tests for API Design §7.1–7.2 shapes, nullable completion time, old charges defaulting to none, operation uniqueness, succeeded-only obligation and guarded rollback. Record intended failures.
  RED on PostgreSQL 17 via `pnpm --filter @cinema-booking-system/payment exec vitest run tests/integration/compensation-ledger.test.js` (PAYMENT_DATABASE_URL set to the isolated payment_test DB). 13 expected failures: 10 missing schema exports, missing legacy default, SQLSTATE 42703 for absent obligation columns, and missing compensation rollback guard.
- [x] 1.2 GREEN — Extend schemas and add compatible Payment migrations for the command, original reason, execution counters/lease, simulator receipt and recovery evidence. Run the same tests on fresh and upgraded databases.
  GREEN on a fresh PostgreSQL 17 database using the same Vitest command: 13/13 passed. The migration fixture adds a legacy charge before applying the compensation migration and verifies preserved state and rollback protection.
- [x] 1.3 REFACTOR — Align constraint and DTO names with Database Design §4. Validate up/down/up on safe data and refusal to discard evidenced obligations. Rerun existing attempt, inbox and outbox tests.
  REFACTOR: migration fixture now uses a private schema. Payment Vitest unit + integration passed 74/74, including guarded down/up and prior relay tests. The Retry-After regression now compares DB timestamps using the DB clock after host/container clock skew caused false failures. Payment typecheck passed.

## 2. Accept and read a compensation (S2S-03/04)

- [x] 2.1 RED — Write Vitest/Supertest tests for both endpoints, read/write auth scopes, 202/200, original reason, 400/401/403/404/409/422 where applicable, invalid charge status/association/collected amount, changed digest, initiation ID collisions and concurrent commands for one charge.
  RED: `pnpm --filter @cinema-booking-system/payment exec vitest run tests/integration/payment.test.js -t 'reconciles replay by operation'` failed for both kinds with 404 on the missing private route (expected 409 for the pending charge).
- [x] 2.2 GREEN — Implement authenticated POST and GET against the Payment ledger. Lock the charge, atomically deduplicate intake and preserve the current obligation on equal replay. Register both contracts in Payment OpenAPI. Rerun the endpoint and concurrency tests.
  GREEN: Both S2S-03/04 refund and reversal contract tests passed, including concurrent duplicates, read/write authorization and conflicting evidence. Generated Payment OpenAPI.
- [x] 2.3 REFACTOR — Reuse S2S validation, error and authentication helpers. Rerun S2S-01–04 and Payment OpenAPI checks to verify compatibility.
  REFACTOR: shared existing authenticated router and error middleware. Payment Vitest unit + integration passed 76/76, typecheck and lint passed, and generated OpenAPI passed Redocly with the existing health-route warning.

## 3. Deliver committed Core obligations

- [x] 3.1 RED — Test dispatcher selection for refund and reversal, POST timeout with matching GET, conflicting GET, 404 lookup/replay, transient peer outage, retry exhaustion, expired lease and already expired checkout. Assert no financial completion from an ACK.
  RED on isolated Core PostgreSQL 17 (btree_gist installed in public): `pnpm --filter @cinema-booking-system/core exec vitest run tests/integration/compensation-dispatch.test.js` failed 5/5 because the compensation dispatcher was absent.
- [x] 3.2 GREEN — Wire the Core worker and client to consume compensation outbox rows with stable IDs, bounded POST/GET calls, persisted attempt counts and fenced writes. Exercise restart and both obligation kinds against a stub Payment peer.
  GREEN: all 5 Core dispatcher integration tests passed. Dispatcher consumes only compensation work and bounds retry rounds independently of checkout expiry. Matching Payment acknowledgement leaves domain projections untouched.
- [x] 3.3 REFACTOR — Share applicable transport and retry helpers while preserving initiation deadlines. Rerun dispatcher, initiation and checkout regression suites.
  REFACTOR: reused the Core Payment transport and worker lifecycle without changing initiation deadlines. Core targeted Vitest suites passed 47/47, including client, dispatcher and checkout/payment-attempt integration. Typecheck and lint passed.

## 4. Execute, verify and recover in Payment

- [x] 4.1 RED — Test one simulated financial effect for concurrent workers, crash after submission before ACK, late return from a stale worker, safe negative inquiry, unknown inquiry, and exhaustion. Verify six automatic rounds, three lifetime submissions and DEC-10 timing with controlled clocks.
  RED: `pnpm --filter @cinema-booking-system/payment exec vitest run tests/integration/compensation-executor.test.js` on PostgreSQL 17 failed 3/3 because the leased executor was absent.
- [x] 4.2 GREEN — Implement the durable simulator and leased executor. Persist intent/counters before I/O, query on uncertainty, retain required on inconclusive evidence, commit verified completion and its stable event atomically. Run the same fault and transaction rollback tests.
  GREEN: all 3 executor integration cases passed. A failed outbox write rolls back completion, and a new worker retrieves the persisted simulated effect without a second submission.
- [x] 4.3 REFACTOR — Isolate adapter and lease updates. Rerun worker and database tests with two connections and a restarted worker. Verify one receipt, one completion event and stable completedAt.
  REFACTOR: simulator evidence and fenced claim are separate from final acknowledgement. The restart test uses a second DB connection. Payment unit + integration passed 79/79, including rollback/recovery, and lint/typecheck passed.

## 5. Audited recovery

- [x] 5.1 RED — Test service-local recovery after exhaustion, unknown evidence, concurrent manual/automatic claims and the lifetime submission cap. Assert audit identity, reason, operation, time and outcome. Reject supplied outcome/amount.
  RED: `pnpm --filter @cinema-booking-system/payment exec vitest run tests/integration/compensation-executor.test.js` passed the three automatic tests and failed both recovery tests because the command was absent.
- [x] 5.2 GREEN — Implement the deployment-operator command for inquiry or one eligible requeue through normal handlers. Verify audit persistence and preserved required status on failed recovery with the same tests.
  GREEN: all 5 executor and recovery integration tests passed. The controlled startup command uses its durable command ID, authentic deployment context and the existing claim and submission cap.
- [x] 5.3 REFACTOR — Reuse the executor's fencing and budget checks, rerun recovery and execution suites and verify logs exclude credentials and payment secrets.
  REFACTOR: manual and automatic recovery share claim fencing and submission reservation. The five executor/recovery tests and Payment lint/typecheck passed. Startup logs report the outcome without logging the command contents, credentials or payment data.

## 6. Deliver and consume the signed result (S2S-05)

- [x] 6.1 RED — Extend Payment relay and Core Supertest cases for both event types, lost ACK, invalid proof, malformed completion time, event before command ACK, changed digest, wrong association, conflicting time, stale required and duplicate completed. Check cancelled-booking refund versus attempt-only reversal and BKG-04/08 reads.
  RED: targeted Core `payment-attempts.test.js -t 'projects a verified'` rejected both well-formed compensation events with 422. Targeted Payment `payment-event-relay.test.js -t compensation` observed zero delivery attempts because that event kind was excluded.
- [x] 6.2 GREEN — Deliver exact persisted event bytes with fresh proofs. Apply the verified compensation branch in the existing Core inbox transaction and expose the signed union in Core OpenAPI. Rerun callback, projection and rollback tests with real service-local DBs.
  GREEN: both signed Core refund/reversal tests and the Payment relay restart test passed. Both event types share authenticated raw-byte delivery and inbox commit. Core typecheck passed.
- [x] 6.3 REFACTOR — Share delivery/authentication paths with the attempt result. Rerun payment event, reconciliation and read-authorization suites and confirm no change to tickets, seats or booking lifecycle.
  REFACTOR: shared the original S2S-05 authentication, durable inbox and Payment relay. Core targeted client, checkout, signed receipt and payment suites passed 103/103. Both authorized BKG-04/08 views reflect completion and the ticket and booking lifecycle assertions pass. Core lint/typecheck passed.

## 7. Verify the service handoff

- [x] 7.1 Run a reproducible Compose backend journey for a late-charge reversal and a previously committed refund fixture with real S2S auth. Interrupt delivery/execution after intake or effect, restart and compare S2S-04, Core reads, financial effect count and booking state. Record actual commands and results.
  PASS: built and started Core/Payment/PostgreSQL with `docker compose -p cinema-compensation-smoke up --build --wait --wait-timeout 120 -d core payment` from the root with demo seeds and paired local S2S credentials. `& ./openspec/changes/add-payment-compensation/verify-compose.ps1` passed. It held the signed completion delivery until after a real Payment restart. S2S-04 and BKG-08 then returned completed for both kinds, with one simulated receipt and one submission per payment. Booking remained expired/cancelled respectively.
- [x] 7.2 Regenerate and lint Payment/Core OpenAPI, compare DTOs/errors to API Design §11, run affected lint/typecheck, unit/integration and coverage suites. Record QA-01 case counts and QA-06 thresholds per affected service. Validate this change with OpenSpec strict validation.
  PASS: `node scripts/isolated.js coverage core` passed 519/519 on Docker with 89.99% statements, 85.32% branches, 94.44% functions and 91.78% lines. Payment Vitest with coverage passed 82/82 on isolated PostgreSQL 17 with 91.04% statements, 85.30% branches, 93.61% functions and 92.60% lines. Compensation validation adds 10 unit cases alongside service integration scenarios. Both service OpenAPI files were regenerated and linted (Payment retains the existing health-route 4xx warning), and both lint/typechecks and `openspec validate add-payment-compensation --strict` passed.
- [x] 7.3 Record refund command/lookup examples and verified status behavior for DEV-04-05 and T-042-05. Identify the combined #42 PR as the owner of browser-journey and QA-07 CI evidence.
  Handoff recorded in `services/payment/README.md` for DEV-04-05 and T-042-05. The combined #42 PR owns browser-journey and QA-07 CI evidence.
