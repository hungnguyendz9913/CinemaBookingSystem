## Context

`services/core/src/routes/showtimes.js` mounts the existing checkout routes, and `services/core/src/services/checkout.js` scopes a booking to the Customer or Guest grant, implements `BKG-06` and returns the locked quote. Its `BKG-04` response has placeholder attempt fields. Core already has `core_outbox_events`, a Notification-scoped relay repository and `signS2sToken`, which accepts an explicit audience and scope. The archived `payment-simulation` spec and `packages/shared/src/schemas/payment.js` define the simulated Payment receiver and wire contracts.

## Goals / Non-Goals

**Goals**

- Enforce `BKG-07/08` access and checkout eligibility using Core's persisted data. Keep the attempt recoverable by ID and visible in `BKG-04` on reload.
- Persist and deliver one durable intent per authorized browser operation, preserve its locked amount and deadline, and recover execution evidence across outages and restarts.

**Non-Goals**

- Signed result event relay and ingestion through `S2S-05`, booking confirmation, ticket issuance, compensation execution and operator UI.
- VNPAY, browser payment/result screens, and changes to the Payment ledger.

## Decisions

### Authorize and accept in a Core transaction

- Mount `POST /api/v1/bookings/{bookingId}/payment-attempts` and `GET /api/v1/bookings/{bookingId}/payment-attempts/{attemptId}` alongside existing checkout routes. Reuse Customer ownership, booking-specific Guest grants, JSON/Origin protection on mutations, and checkout error envelopes. Require guest authorization independently of hold eligibility. Scope lookups to the authorized booking and its attempt in the database. Apply initiation and polling rate limits and `Cache-Control: no-store` per API Design §2.1.
- Follow the existing lock order in Database Design §5.2 (`showtimes → bookings → seat_reservations → showtime_seats`). Recheck the pending locked booking, live hold, owned units and sale eligibility under those locks using the post-lock Core DB clock. Take the amount from the locked booking, and snapshot the deadline as `min(holdExpiresAt, scheduledStart)`. Reject at equality and preserve the original hold and quote. Use the documented `409` reasons and distinguish a schema-invalid mode from valid but unavailable `vnpay_sandbox` (§§7.3 and 11.5).
- Resolve a matching financial replay after current authorization and before fresh-intent eligibility checks. Persist the browser key binding to the principal, operation and booking together with the normalized mode and the accepted pending response. A changed payload under that binding returns `IDEMPOTENCY_CONFLICT`. Reuse the existing shared key validator and follow API Design §2.1 and financial retention in DEC-10. Store the attempt and its distinct `operationId` before returning `202`. A new key cannot bypass an unresolved attempt.

### Store the Core projection and delivery intent separately

- Add a Core migration for the documented `booking_payments` projection (Database Design §2.5). Use a Core-owned attempt ID, opaque Payment ID once verified, unique initiation operation ID and the pending partial uniqueness constraint. Persist the browser replay in a booking-scoped financial replay record. Write both records and a Payment initiation outbox row in the same transaction (`AD-02/04/08`). The outbox holds the immutable service command, including `expiresAt`. Retain its financial correlation and deadline after delivery so retry and lookup use the original values. There are no cross-database SQL references.
- Treat `pending` and verified success awaiting disposition as unresolved for new initiation. The pending DB constraint protects the pending state. The transactional eligibility check also blocks replacement when success is awaiting confirmation or compensation. Serialize projection updates using the same booking-first discipline within the documented lock order. Select the newest attempt deterministically by creation time and ID. Include the summary and shared eligibility decision in the existing `BKG-04` view without changing the locked quote or replaying external calls from that route.

### Deliver and reconcile through the private Payment API

- Add a Payment-scoped relay over `core_outbox_events`. Keep claims disjoint from Notification, fence updates to the current unexpired lease, and count attempts before network I/O. Release DB locks before calling Payment. Use the configured private URL, an independent Payment API key paired with Payment's existing hash, `X-Request-Id` and a fresh audience-scoped token using Core's existing signer. Use `payment:write` for `S2S-01` and `payment:read` for `S2S-02`. Validate shared response schemas, and log only sanitized metadata (`SEC-07/09`).
- Apply Architecture §5.4 (`DEC-10`): 5 s per call, 60 s lease, six initiation deliveries including the first, with delays of 15 s, 1 min, 5 min, 15 min and 1 h. Stop issuing initiation requests once checkout becomes ineligible. Following an ambiguous initiation, query `S2S-02` before resubmitting the same command within the delivery budget and eligibility window. Apply at most one lookup per recovery round or authorized status read. A status read never issues a POST. A timeout, `404` lookup, ID mismatch or exhausted delivery budget leaves the financial outcome unresolved unless other verified evidence resolves it. Preserve correlation for reconciliation after cutoff.
- Verify the booking, operation, stable Payment ID, mode, locked amount and deadline before accepting an execution projection. A terminal failure permits a new intent only while the locked booking and hold still qualify. Preserve verified success and its collected amount as execution evidence, with confirmation pending and retry disabled until the follow-up applies the confirmation guards in API Design §§6.4 and 7.1. Keep an earlier verified state on unavailable or inconsistent evidence and prevent late acknowledgements or stale worker writes from regressing it. Use a shared projection boundary that the later `payment_attempt_result` handler can call. This slice requires no live activation of the customer payment journey.

## Risks / Trade-offs

- **Physical schema details.** Database Design specifies the Core projection and marks related conventions and outbox design as proposed. Review the replay storage, migration order and any needed lease metadata before applying shared-environment migrations. Confirm that the existing replay cleanup cannot delete financial identity and that retained payloads contain only operation data.
- **Verified execution versus booking confirmation.** The `BKG-08` example in API Design §11.5 shows a fully confirmed booking outcome. This intermediate change can report verified execution separately and preserves the confirmation field. The acceptance path for confirmation, late or unusable success, tickets and compensation remains in the `S2S-05` follow-up. Keep the payment UI disabled until that behavior is available.
- **Repository support.** The existing checkout lock and outbox need compatibility checks. A payment worker must not claim Notification jobs, and adding booking attempt summaries must preserve pre-existing bookings and checkout response shapes.

## Migration Plan

Apply Core-only schema changes after checkout and Core outbox migrations. Existing checkouts remain readable with no attempt until their first initiation. Verify repeat migration and disposable rollback in reverse order. Preserve financial records when rolling back application code in a shared environment.

## S2S-05 handoff

Resolve a `payment_attempt_result` through its `operationId` and the Core booking and attempt association. The retained outbox command supplies the requested amount, mode and immutable deadline. The Core projection supplies the associated Payment ID, latest execution status and collected amount if Core has already read the outcome. Match new evidence to those identities and let the signed-event handler apply the same association rules when an event arrives ahead of the HTTP acknowledgement.

The follow-up owns the confirmation transaction defined in API Design §§6.4 and 7.1 and Database Design §5.2. It must recheck the original hold, scheduled start, locked amount and at-most-one confirmation before consuming seats or issuing tickets. Late, mismatched or duplicate successful collections require a compensation decision. Payment execution status alone never authorizes confirmation.

Keep remote coverage and integration checks on the combined issue #42 PR. Local results belong in this change's tasks.

## Verification

| Layer | Evidence |
| --- | --- |
| Vitest, `QA-01` | Eligibility and cutoff, browser replay identity, attempt projection, response verification, delivery scheduling and stale leases. Exercise at least eight applicable cases per changed domain module. |
| Supertest and PostgreSQL, `QA-02` | Both routes and reload, Customer/Guest scope and Origin, concurrent intents, transactional persistence, recovery/failure, unavailable mode, throttling and v1 OpenAPI parity. Use isolated Core DB and a controllable Payment peer. |
| Compose and regression | Run the real Core → Payment path against separate databases, inject a lost acknowledgement and restart Core. Run the existing Playwright suite for checkout regressions. Payment UI component tests and the browser journey that finishes payment belong to the follow-up. Check Core's four coverage metrics and record the remote CI evidence at issue #42 acceptance. |
