## Context

API Design §§2.1, 6.6 and 11.9 define `BKG-13`. `T-044-02` supplies Customer and OTP detail access through `booking-lookup.js`, `booking-detail.js` and `booking_lookup_challenges`. The existing `bookings`, `tickets`, `showtime_seats` and `booking_payments` tables hold the cancellation state, audit fields, confirmed seat ownership and verified payment. Core has an existing compensation dispatcher and result handler accepting `kind: refund`. The reversal writer in `payment-disposition.js` shows the outbox shape they share.

## Goals / Non-Goals

**Goals**

- Implement the self-service `BKG-13` mutation with an idempotent response and correct `BKG-12` follow-up state.
- Serialize whole cancellation with the existing Core lock order and retain one durable refund obligation for the confirming payment.
- Give the future BR-93 Admin adapter a shared transaction entry point with trusted actor context and audit fields.

**Non-Goals**

- Admin HTTP routes and UI, QR check-in routes, partial cancellation, and the dialog or refund UI belong to later changes. The existing refund transport and result handler are dependencies. `T-044-04` owns dedicated verification and any required refund coordination changes.

## Decisions

### Self-service authority and request validation

- Add the v1 route on the booking API perimeter with `Cache-Control: no-store`. Reuse the current Customer bearer middleware, booking ownership and challenge grant lookup. Accept one explicit credential. Mixed credentials and missing or malformed `Idempotency-Key` yield `400 BAD_REQUEST`. Invalid bearer and disallowed role follow `401` and `403`. Unknown booking, wrong owner, missing or invalid booking authority and cookie-only checkout access receive the safe `404` response. Recheck the grant's booking and expiry using Core DB time after waiting for the relevant locks. Apply these checks to replay as well.
- Accept exactly `{ "confirm": true }`. Parse the JSON and validate key syntax before the transaction. After authorization, compare any stored request digest before applying schema validation to a new intent so a changed request under a bound key consistently yields `409 IDEMPOTENCY_CONFLICT`. An invalid new command yields `422 VALIDATION_ERROR`. The existing API error envelope and actor scopes still apply.
- Use a trusted actor context internally for auditing. Record `customer_owner` and the verified Customer ID on the owner path. Record `booking_code` for confirmed OTP authority and leave account attribution empty on the code path. Reserve the separate Admin actor and reason boundary for BR-93. The browser cannot select an audit actor or pass an Admin reason to `BKG-13`.

### Durable replay and transaction ordering

- Add a booking-scoped replay table keyed by verified actor path/principal and case-sensitive key, with a canonical request digest. Scope the owner principal by Customer ID and the verified OTP principal by booking and code path. A renewed OTP grant for the same booking can recover the original intent after satisfying current authority. Retain the binding with the booking's financial records under DEC-10. Store a digest and linkage only. A stored response body would return stale refund status and could outlive its authority.
- Use `READ COMMITTED` with explicit locks. Reuse the existing showtime-then-booking lock entry point from `payment-reconciliation.js`. On a new mutation, lock its confirming `booking_payments` row in the established payment order after the booking lock. Lock the booking's owned `showtime_seats` in ID order, followed by its `tickets` in ID order. Read `clock_timestamp()` after lock acquisition to recheck G-07 at the write boundary, including equality with scheduled start. Hold and check-in interactions follow Database Design §5.2 and Architecture §§4.3/6.3 (AD-02, QAS-14/15).
- Wait on the booking locks for a concurrent request within the existing DB timeout. Read the latest committed state once acquired. A matching key or new authorized whole-cancel intent for an already cancelled booking returns the original cancellation timestamp and current `refundStatus`, even after showtime cutoff. Bind an accepted new key atomically. Current authorization and the bound request digest take priority over replay success. `OPERATION_PENDING` remains the contract's option for an identifiable still-running duplicate with `Retry-After` if the existing bounded wait can identify it safely.
- New mutations require `confirmed`, `on_sale`, strictly before scheduled start and zero `checked_in` tickets. Report `409 SHOWTIME_CLOSED` for cutoff or sale closure and `409 CONFLICT` for booking or check-in ineligibility. Treat inconsistent confirmed-payment evidence as a state conflict with no cancellation. Use the same booking-state facts as the `BKG-12` hint, with the authoritative decision made under locks.

### Atomic cancellation and external handoff

- In one transaction set `cancelled`, record source and timestamp, invalidate the booking's valid tickets, and release seats whose `confirmed_booking_id` still matches. Keep seat selection, concession snapshots, original confirming payment and booked amounts available to authorized detail. Release both physical seats for Couple and preserve its one invalidated ticket identity. Leave consumed reservation history available for audit.
- Set the booking and confirming payment compensation to `required` and enqueue exactly one `payment_compensation.required` operation with `kind: refund`, `reason: user_cancellation`, the verified `paymentId`, `bookingId` and full collected amount matching the locked total. Validate the command with the existing shared schema. Keep `aggregate_id` bound to the confirming `booking_payments` row, as `reconcileCompensationEvent` expects. Commit the replay binding and obligation together. A failed write rolls back all changes.
- Increment `showtimes.seat_version` once when the transaction releases seats. Reuse the `pg_notify` trigger from `202612200003_notify_seat_availability_changes.js` (AD-05). PostgreSQL delivers the notification on commit, so the existing seat feed observes committed availability and rollback emits no release.
- Reuse the dispatcher and result handler as they stand. The cancellation transaction returns `refundStatus: required` on its first successful write. Later reads and replays can return `completed` once Core accepts verified `payment_compensation_result` via `S2S-05`. `T-044-04` covers transport retries, lookup and completion evidence. Keep peer calls outside Core row locks and use the same operation ID for all delivery attempts (AD-04/08, DEC-10).

## Risks / Trade-offs

| Scenario | Verification |
| --- | --- |
| Authorization, wrong principal, expired proof, replay and validation | Vitest for actor/input and guard decisions. Supertest against an isolated Core PostgreSQL database for Customer, OTP, cookie-only, mixed credentials, malformed key/body, scope and replay. |
| Cancel as a whole, durable refund and rollback | Use existing confirmed payment and ticket fixtures from `booking-tickets-summary.test.js` and `payment-events.test.js`. Verify seat ownership, both Couple seats, retained prices, timeline, exact outbox command and full rollback on injected outbox failure. Stub peer responses for tests requiring `required`. |
| Cutoff and concurrent writers | Separate PostgreSQL connections and synchronized lock acquisition to exercise duplicate same/different keys, post-lock cutoff and both cancel/check-in orderings. Check-in has no production route on the current branch. A controlled test transaction follows the planned check-in lock order and ticket transition to verify the DB race. Endpoint-level check-in integration belongs to UC-22. |
| Compose journey and compatibility | Playwright uses an actual paid Guest booking, Mailpit OTP, `BKG-13`, `BKG-12` and public seat inventory. Use the existing checkout fixture pattern in `electronic-tickets.spec.js`. The cancellation response and QR suppression are deterministic. Assert awaiting refund with the dispatcher stub in integration and verified completion under `T-044-04`. React components belong to the frontend changes. Apply QA-01/02/04/05/07, including coverage, OpenAPI parity, lint, typecheck and security checks. |

## Migration Plan

Apply the additive replay-table migration after existing booking, tickets and lookup migrations. Test clean migration and upgrade with populated booking/ticket records. Keep existing booking audit and compensation fields and the current event shape. If rollout must be reverted, disable the endpoint and retain replay and refund records for previously committed cancellations under DEC-10.
