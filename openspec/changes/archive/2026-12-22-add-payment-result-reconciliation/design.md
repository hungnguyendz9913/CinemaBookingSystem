## Context

`add-payment-simulation` persists an immutable logical attempt result in Payment's outbox. `add-core-payment-attempts` persists the matching Core attempt and projects evidence from Payment acknowledgements and lookup. Core still needs to receive the event and apply the booking decision. API Design §§6.4 and 7.1–7.2, BP-06, and Database Design §§2.5 and 5.2 govern that decision. Core owns booking state, Payment owns collection evidence, and Notification owns email delivery status (`ARC-04`, `AD-08`).

## Goals / Non-Goals

**Goals**

- Deliver and consume `payment_attempt_result` reliably and handle any matching terminal lookup through the same rules.
- Apply booking confirmation, expiry or a reversal obligation once, with the existing `BKG-04/08` projections and authorization.
- Give issue #43 a transaction-scoped integration point for ticket issuance and the `ticket_e_tickets` outbox intent.

**Non-Goals**

- `T-042-04` owns `S2S-03/04`, compensation result handling and verified completion. `T-042-05` owns the customer-facing checkout and result screens.
- Issue #43 owns ticket and QR generation, the ticket-email intent writer and Notification delivery. Optional VNPAY, booking cancellation and customer account flows stay with their respective changes.

## Decisions

### 1. Relay the persisted result with a stable wire body

Use the existing Payment outbox as the source of delivery. Store exact UTF-8 wire bytes alongside newly enqueued attempt events. Snapshot the wire representation once for existing rows before their first send. Serializing the JSONB payload afresh on each retry could change the signed body or inbox digest across restarts or deployments. Preserve event ID and body and regenerate transport credentials for every attempt. Use the configured Core destination, shared service-auth primitives and the approved `SEC-07` envelope. Validate the signed raw bytes at Core before deduplication. Keep raw body capture scoped to `S2S-05` and bounded by the API request limit. Cover the API Design §11.6 fixture for `S2S-05` with the published test clock and body.

Use a 5-second call timeout and 60-second lease, count each claim before I/O and apply worker updates only with the current unexpired claim token. A short `SKIP LOCKED` claim transaction lets network I/O run without holding row locks. Apply the six total attempts and `15s / 1min / 5min / 15min / 1h` delays in Architecture §5.4 (`DEC-10`). Retry transport failures, `408`, `429` and retryable `5xx`, honoring a peer-provided delay within the documented policy. Auth, schema and conflict responses terminate automatic delivery with a redacted reason and outstanding reconciliation evidence. Event delivery continues after checkout cutoff so a late charge can be reconciled. Retain financial evidence with its linked records and use the audited, service-local operator recovery path in §5.4.

### 2. Bind receipt identity and payment identity independently

Use a Core inbox receipt keyed by `(sender_service, event_id)` with a digest of the same authenticated bytes. Commit the receipt and its outcome in the same transaction. If the response is lost after commit, the identical authenticated body returns the recorded outcome. A changed body returns `409 CONFLICT` and preserves the first receipt. Persist a safe conflict record for inconsistent association or contradictory terminal evidence. Preserve the first verified result, prevent a new charge on the correctly associated unresolved checkout, and avoid mutating a foreign booking based on incoming identifiers. Carry correlation IDs and safe status in diagnostics. Credentials and raw proof headers stay out of logs.

Resolve the Core attempt by its original `operationId` and verify the `bookingId`, known `paymentId` and evidence compatibility. A valid event can establish the Payment ID before command acknowledgement. Event ID alone cannot prevent repeating domain effects under a fresh event ID. Use the settled payment identity to make confirmation and reversal stable across distinct deliveries and lookup. Stale `pending` and uncertain lookups preserve terminal evidence. A terminal result obtained through `S2S-02`, including recovery of a previously recorded success still awaiting disposition, uses the same decision and guards. Validate the evidence rules for each contract, including Payment's `simulated` failure event and the nullable evidence source on its failed execution read. Keep the `BKG-04` read local and bound `BKG-08` recovery to one lookup per read. Core's existing initiation worker can share ingestion while preserving its own delivery budget.

### 3. Make booking disposition a single Core transaction

Use the canonical lock order `showtimes → bookings → seat_reservations → showtime_seats` and the post-lock PostgreSQL clock from Database Design §5.2. Evaluate the locked amount, booking state, current confirming payment, active ownership of the complete seat selection, hold deadline and showtime sale status and scheduled start before applying `BR-32/80`. Use a deterministic lock order for attempt and receipt work across event ingestion, lookup recovery and initiation acknowledgement. Network calls run outside the transaction.

Eligible verified success consumes the hold, books the seats, records the confirming payment, and invokes issue #43's ticket and email-intent writer on the same transaction. Publish the seat availability change only after commit using the existing version path. Deferring ticket creation to a later transaction would allow `confirmed` with no tickets. Use a transaction-scoped fixture to verify the integration point until #43 provides its writer. Missing or failed participation rolls back an otherwise eligible confirmation and produces a retryable server failure. The shared acceptance check stays open until the real writer is exercised. Notification transport runs after commit under #43 and its outage cannot undo a confirmed booking.

### 4. Retain a reversal obligation per verified unused charge

Follow BP-06 and `PC-03` for cutoff, wrong amount and a different confirming payment. Use the verified collected amount and a separate stable compensation operation ID tied to the original Payment ID. Update the attempt projection and the durable handoff for `T-042-04` atomically. Reuse the Core outbox and `booking_payments` where they satisfy the agreed constraints. Payment success does not by itself mark a reversal complete. A repeat of the original confirming payment preserves both that decision and any later legitimate cancellation or refund. Expire an ineligible pending booking and release only seats still owned by its hold. A wrong-amount capture alone leaves a still-eligible pending checkout available for a permitted replacement. Project reversal state in the existing `Attempt` and `Booking` shapes and enforce the same eligibility rule on `BKG-07`.

## Risks / Trade-offs

- A crash can occur after either service commits and before the next response. Exercise lost acknowledgements, reclaims, duplicate delivery and late workers with isolated service databases.
- Concurrent cutoff, cancellation or payment recovery can race confirmation. Use competing transactions with real PostgreSQL locks and exercise the hold and start equality boundaries. Verify one winner and the absence of partial seat or ticket writes.
- The approved `PaymentEvent` union includes `payment_compensation_result`. This slice is limited to `payment_attempt_result`. Coordinate activation with `T-042-04` before sending the other variant. Keep the route's acceptance evidence scoped to the variants actually handled.
- The approved API requires atomic confirmation with ticket and email intent. Issues #42 and #43 split ownership of the same transaction. Verify issue #43's writer in the integrated environment before enabling customer-facing payment. Record fixture-level and real-service evidence separately.

## Migration Plan

1. Review inbox, outbox, claim, projection and retention changes against Database Design `DB-REV-07`. Apply additive Core migrations after booking attempts and its existing outbox, and additive Payment migrations after its result outbox. Preserve existing attempts, operation IDs and pending events. Review the index and locking behavior on isolated PostgreSQL databases.
2. Deploy receiving support and service credentials before starting Payment's relay. Activate the complete confirmation flow with the #43 writer and enable compensation-result producers after `T-042-04` supplies their handler. Stage a repeatable cross-service smoke check before customer-facing activation.
3. For rollback, stop affected senders or activation first. Preserve financial evidence, pending deliveries and applied dispositions. Verify migration rollback and reapply on an empty test dataset and guard against dropping populated financial records.

## Verification

- Vitest covers wire fixtures, validation, relay policy, result classification and projection. Supertest with isolated service databases and stub peers verifies API contracts, replay, transaction rollback and lock races.
- Compose verifies Payment-to-Core delivery and recovery through HTTP. Issue #43 owns integrated ticket issuance and Notification acceptance. Issue #42 `T-042-05` owns the Playwright checkout journeys with the real UI once its dependencies are available. Rerun existing checkout coverage if the altered backend projection affects its fixtures or journeys.
- Record RED, GREEN and REFACTOR runs per behavior in `tasks.md`. Apply the relevant test and coverage requirements from Requirements §§5–7 and Architecture §§7.1, 9.4 and 10.3 to this change. Run `QA-07` on the combined issue #42 PR after all five changes are integrated.

## Open Questions

- Core and Payment reviewers must record the physical migration and retention verification for `DB-REV-07` before applying the new persistence changes.
- The #43 integration handoff must record the real writer and the shared transaction test. The `T-042-04` handoff must record the reversal intent consumer and compensation event coverage before activation of that variant.
