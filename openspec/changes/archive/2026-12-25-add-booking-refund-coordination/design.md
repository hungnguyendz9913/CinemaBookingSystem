## Context

`T-044-03` writes `payment_compensation.required` in the `BKG-13` cancellation transaction. The Core worker in `services/core/src/workers/payment-worker.js` already dispatches and looks up compensation. Payment's `compensations.js` owns execution evidence and its result relay delivers the persisted `payment_compensation_result`. Core's `payment-reconciliation.js` owns the booking projection. The #42 Compose smoke used a precommitted refund fixture. The current `electronic-tickets.spec.js` cancels an actual paid Guest booking, checks ticket and seat state, and allows either refund status on replay. It does not require eventual verified completion for that booking.

## Goals / Non-Goals

**Goals**

- Verify the real cancellation-to-refund service handoff, stable identity under retries, one full simulated financial effect and the authorized read/replay projection.
- Preserve the independent booking and refund lifecycles and the existing trust boundary, retry budgets and storage ownership (AD-04/08, SEC-07 and DEC-10).

**Scope boundary**

T-044-06 owns rendering. Admin cancellation, production check-in, partial compensation and real gateway refunds remain outside T-044-04. The approved `S2S-03/04/05` wire contracts and existing schemas are inputs to this design.

## Decisions

1. Start with an actual cancellation. Extend the paid Guest fixture and current OTP flow through `BKG-13` and `BKG-12`. A pre-seeded cancelled booking is useful for isolated regression tests but cannot prove that the actual cancellation committed an obligation usable by Payment (UC-15, BP-07, Architecture §6.3).
2. Keep dispatch, execution and reconciliation separate. Core stores the original confirming payment and amount in the committed command. Payment accepts that command through `S2S-03`, validates the ledger association and executes against its own database. A lost reply triggers `S2S-04` for the saved `operationId`; matching intake is acknowledged, a definitive miss permits bounded resubmission of the saved command, and an uncertain or mismatched result never completes Core's refund. Reuse the existing outbox, Payment compensation lease, execution limits, simulator receipts and audited recovery contract. An inline peer call during the booking transaction would couple inventory availability to Payment failures (API Design §§6.6, 7.1, 11.6; Architecture §5.4; Database Design §§2.5, 3).
3. Project verified results from the existing `S2S-05` inbox. Match the operation, booking, payment and kind to the original command and confirming attempt, covering early arrival, duplicates, stale `required` and contradictory evidence. Acceptance and status lookup serve transport recovery; public detail/replay reflect committed Core state and keep current authorization. Poll the authorized read in the test because completion is asynchronous (API Design §§6.6, 7.2, 11.9; PC-02–04; BR-40/42).

## Risks / Trade-offs

- Asynchronous tests can miss the `required` boundary. Assert `required` in the immediate cancel response and pause one delivery hop in the fault scenario using isolated test infrastructure. Then restore delivery and poll with a bounded deadline. Keep production defaults and exercise actual signed transport on the clean Compose journey.
- A successful API response alone cannot establish one financial effect. In the controlled cross-service check, query each service's own isolated test database for its original operation, valid inbox receipt and single `simulated_compensation_receipts` record. Never read the peer database from runtime code. Do not print secrets, booking codes, OTPs or QR payloads in test logs.
- Use Vitest for any changed pure logic, Supertest with isolated PostgreSQL 17 and controlled peers for service boundaries, and Compose Playwright for the paid cancellation flow. Cover lost acknowledgement and replay with existing service tests plus controlled real-service handoff. React component tests belong to the UI change. Follow QA-01/02/04/05/06 and record local evidence for the issue-level PR's QA-07 run.

## Migration Plan

Use existing Core and Payment migrations and matched S2S configuration. If a test exposes a scoped runtime defect, ship a compatible fix and preserve existing outbox, simulator receipts and inbox history through rollback under DEC-10. Escalate any wire or storage contract change before implementation.

## Open Questions

The existing contracts resolve the behavior in scope. Whether a production fix is needed depends on the cross-service verification results.
