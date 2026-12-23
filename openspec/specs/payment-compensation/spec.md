# payment-compensation Specification

## Purpose

Define durable execution and recovery of simulated full refunds and reversals under FR-07, UC-12/15, and PC-02–04, including verified compensation status in Core.

## Requirements

### Requirement: Accept and retrieve one compensation per verified charge

Payment SHALL implement S2S-03 (POST, payment:write) and S2S-04 (GET by compensation operation ID, payment:read) under API Design §§7.1 and 11, SEC-07 and PC-02/03.

#### Scenario: First valid command and status read
- **WHEN** authenticated Core submits a succeeded payment, its booking, a distinct compensation operation ID and the full verified collected amount
- **THEN** Payment durably accepts one obligation with 202. GET returns 200 with the same IDs, amount, original reason and kind. Status starts as required with null completedAt. user_cancellation maps to refund. late_payment, amount_mismatch and duplicate_payment map to reversal.

#### Scenario: Replay and competing commands
- **WHEN** Core repeats the same command, including after completion or during concurrent intake
- **THEN** POST returns 202 with the existing obligation and its current status. A changed payload under the same ID, an initiation ID reused for compensation or a competing operation for that charge gives 409 without another effect.

#### Scenario: Invalid command or lookup
- **WHEN** a caller presents invalid credentials, malformed fields, an unknown charge or unknown/inaccessible lookup, or a validly shaped command with inconsistent evidence
- **THEN** enforce service authentication and scopes, return the approved error envelope (422 for invalid fields, 404 for missing resources, 409 for inconsistent booking, kind/reason, amount or non-succeeded charge), and preserve the ledger.

### Requirement: Deliver the committed Core obligation durably

Core SHALL dispatch committed refund and reversal commands through S2S-03 with a stable compensation identity and use S2S-04 to recover a lost acknowledgement (AD-04, DEC-10, BR-40/42/78/79).

#### Scenario: Restart after Payment accepted a command
- **WHEN** the reply is lost or the dispatcher loses its lease
- **THEN** Core checks the same operation. A matching record acknowledges intake, an unknown lookup permits bounded replay of the saved command, and a timeout leaves the outcome unresolved. Mismatched evidence cannot settle the obligation.

#### Scenario: Checkout expired or delivery exhausted
- **WHEN** the original hold has expired or transient failures exhaust the delivery budget
- **THEN** expired checkout does not suppress compensation, and exhausted work retains the obligation and evidence for recovery. Neither an accepted command nor exhausted retries proves completion.

### Requirement: Execute and recover a simulated compensation once

Payment SHALL use verified execution evidence to advance required to completed, preserve the succeeded charge and enforce Architecture §5.4 retry, lease and audited recovery rules across restarts (AD-04/08, PC-04).

#### Scenario: Refund or reversal succeeds
- **WHEN** the simulator verifies the full amount returned for the operation
- **THEN** Payment records one financial effect, a stable completion time and a durable payment_compensation_result event. S2S-04 exposes the verified completion.

#### Scenario: Outcome uncertain across a crash
- **WHEN** a timeout or lost lease occurs after submission intent was saved
- **THEN** a successor queries the same operation before resubmission. Applied evidence completes it once. Only affirmative evidence of safe non-application permits another submission. An unknown outcome stays required, and a stale worker cannot overwrite the newer claim.

#### Scenario: Exhausted or manually resumed work
- **WHEN** six automatic execution rounds are exhausted or an operator requests recovery
- **THEN** preserve unresolved work as required. Audited service-local recovery uses the same operation, lease and lifetime cap of three submissions including manual work. Operators can request a check or eligible round and cannot supply a financial outcome or amount.

### Requirement: Project verified compensation into Core

Payment SHALL deliver signed payment_compensation_result through S2S-05. Core SHALL bind it to the original compensation operation, booking, payment and kind and apply PC-04 atomically with its inbox receipt (API Design §§7.1–7.2, AD-04/08).

#### Scenario: Verified refund or reversal
- **WHEN** a matching completed event arrives, including before the S2S-03 acknowledgement
- **THEN** Core returns 204 after persisting the original completion timestamp. BKG-04/08 expose the applicable verified projection. Only a refund of the cancelled booking's confirming payment completes its booking-level refund. A reversal affects only its own attempt. Booking, seats, tickets and original charge outcome retain their state.

#### Scenario: Pending, repeated or out-of-order evidence
- **WHEN** a matching required event arrives before or after completion, or equivalent completion is delivered again under fresh authentication
- **THEN** Core returns 204, preserves its latest verified financial state and completion time, and applies each effect at most once.

#### Scenario: Invalid or contradictory evidence
- **WHEN** a callback has invalid proof, malformed fields, a changed digest under a known event ID, inconsistent associations or conflicting completion evidence
- **THEN** Core returns 401, 422 or 409 according to S2S-05. Neither the target nor a foreign booking is mutated. Repeated delivery of the original valid event remains idempotent.
