# payment-result-reconciliation Specification

## Purpose

Define durable delivery and reconciliation of simulated Payment results, including Core booking disposition and reversal obligations for unused charges under `FR-07`, `UC-12` and `BP-06`.

## Requirements

### Requirement: Deliver the durable simulated Payment result

Payment SHALL deliver persisted `payment_attempt_result` events to Core via `S2S-05` with the `SEC-07` proofs, original event ID and identical wire body on each attempt, following Architecture §5.4 (`AD-04`, `DEC-10`).

#### Scenario: Delivery resumes after a transient failure
- **WHEN** a delivery times out, returns a retryable response, or loses its worker before acknowledgement
- **THEN** Payment can reclaim the same result within the durable attempt budget and use fresh proofs with the original event ID and bytes. A late worker cannot overwrite the current claim, and the delivery remains eligible after checkout cutoff.

#### Scenario: Delivery succeeds or exhausts its budget
- **WHEN** Core returns `204`, rejects the authenticated request with a terminal contract error, or the six automatic attempts are exhausted
- **THEN** Payment records the delivery outcome. A terminal failure preserves the linked financial evidence for audited recovery and stops automatic retry.

### Requirement: Authenticate and deduplicate Payment result events

Core SHALL authenticate `S2S-05` and validate the `payment_attempt_result` contract as specified in API Design §§7.1–7.2. Core SHALL record the matching sender, event ID and body digest with the outcome in the same transaction as any domain effects (`SEC-07`, `BR-35/65`, `AD-04`).

#### Scenario: Unauthenticated or malformed request
- **WHEN** the request has invalid credentials or stale or invalid signature proof, or an authenticated new request violates the event schema
- **THEN** Core returns `401 AUTH_UNAUTHORIZED` for invalid proof or `422 VALIDATION_ERROR` for an invalid event, respectively. Deduplication never bypasses proof checks, and neither response applies a booking or payment effect.

#### Scenario: Acknowledgement is lost after commit
- **WHEN** the same authenticated sender replays an accepted event ID with the identical body and fresh proof
- **THEN** Core returns `204` with no repeated side effects. A different body under that ID returns `409 CONFLICT` and preserves the recorded result.

### Requirement: Associate and reconcile verified evidence monotonically

Core SHALL bind results to the original `operationId`, booking and consistent Payment ID. Core SHALL apply the same disposition to trusted terminal `S2S-02` recovery and `S2S-05` attempt evidence (`PA-02/03`, API Design §§6.4 and 7.1–7.2).

#### Scenario: Result arrives before initiation acknowledgement
- **WHEN** a verified event matches an existing Core attempt whose Payment ID is still unbound
- **THEN** Core binds the verified ID and processes the outcome. A later matching acknowledgement preserves the terminal result. An unknown operation from lookup, a timeout or a stale pending reply leaves the last verified state intact.

#### Scenario: Evidence is contradictory or associated with the wrong record
- **WHEN** an authenticated event conflicts with a previously verified terminal result or the stored booking, operation or payment identity
- **THEN** Core durably records the conflict, returns `409 CONFLICT`, preserves earlier verified evidence and blocks a new charge for the affected checkout while unresolved. A supplied foreign identifier cannot mutate that foreign booking. Conflicting lookup evidence receives the same reconciliation treatment and the authorized read retains the last verified projection.

### Requirement: Confirm only an eligible fully committed booking

Core SHALL serialize confirmation against expiry and sale-state changes and check the original held selection, locked amount and current showtime using post-lock database time (`BR-32/56/77/80/84`, `BK-02/03`, Database Design §5.2).

#### Scenario: Winning verified success
- **WHEN** a verified simulated success matches the locked amount, all held seats remain owned by the pending booking, and the original deadline and showtime cutoff are still in the future
- **THEN** Core atomically consumes the hold, books its seats, confirms the booking against that payment, issues tickets once and persists the ticket-email intent under `UC-13`. The configured ticket and email-intent writer failure rolls back the entire confirmation and leaves `S2S-05` eligible for retry.

#### Scenario: Prior confirmation already applied
- **WHEN** a result with a new event ID reports the original confirming payment again, including after cutoff or a later cancellation
- **THEN** Core acknowledges the event and preserves the original confirmation effects and any subsequent legitimate booking transition. It does not issue extra tickets or create a reversal for that payment.

### Requirement: Persist a reversal obligation for an unused verified charge

Core SHALL record one `required` reversal for a verified unused payment using the collected amount, original payment association and a distinct compensation operation ID (`BR-78/79`, `PC-03`, API Design §§6.4 and 7.1–7.2).

#### Scenario: Success arrives at or after cutoff
- **WHEN** a new verified charge is unused because the hold has expired, scheduled start has been reached, or the showtime is ineligible
- **THEN** Core expires a still-pending ineligible booking, releases only seats owned by that hold, issues zero tickets and records one reversal. A concurrent expiry or replay cannot duplicate the release or obligation.

#### Scenario: Wrong amount during a valid hold
- **WHEN** a verified charge for a still-eligible pending checkout collected an amount different from the locked total
- **THEN** Core keeps the pending booking and locked quote, creates one reversal for the amount collected and permits a replacement only when the checkout satisfies the existing retry policy.

#### Scenario: Additional success after confirmation
- **WHEN** a different verified payment succeeds for an already confirmed booking
- **THEN** Core records one reversal for that additional payment and preserves the booking, existing tickets and selected confirming payment. The applicable authorized `BKG-04/08` views expose the obligation as `required` until verified completion.
