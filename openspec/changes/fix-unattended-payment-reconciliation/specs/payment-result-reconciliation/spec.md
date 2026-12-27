## ADDED Requirements

### Requirement: Reconcile simulated attempts without an active checkout session

Core SHALL recover the result of an unresolved simulated `BKG-07` attempt using durable background `S2S-02` lookups by its original operation ID, including when the submission delivery is already acknowledged and no `BKG-08` request or `payment_attempt_result` event arrives (issue #97 R1, UC-12/13, DEC-10, API Design §§6.4 and 7.1).

#### Scenario: Customer leaves after acceptance and Payment succeeds in time
- **WHEN** the customer closes the browser after HTTP 202, sends no further requests, and the worker obtains matching verified success while the booking owns its complete active hold and still meets BR-32/56/80/84
- **THEN** Core confirms the booking, commits its seats, issues its tickets and records one logical ticket-email intent
- **AND** the outcome is observable without invoking the browser status recovery path

#### Scenario: Verified success reaches an expired hold or a reassigned seat
- **WHEN** the worker receives matching success at or after the guarded cutoff or after the original selection has lost seat ownership
- **THEN** Core applies its existing ineligible-success disposition, issues no tickets for the ineligible booking, and records one reversal for the verified unused charge
- **AND** the worker preserves any seats already held or booked by another booking

#### Scenario: Lookup remains unresolved or a worker restarts
- **WHEN** a lookup returns pending or unknown evidence, times out, or the worker restarts during a claim
- **THEN** Core preserves verified evidence and continues eligible read reconciliation within its durable lease and retry budget using the original operation ID
- **AND** an expired lease cannot apply a stale update, and exhausting the budget preserves the unresolved state and recovery evidence

#### Scenario: Webhook and lookup race or repeat
- **WHEN** concurrent workers, a repeated lookup or `S2S-05` report the same confirmed financial outcome
- **THEN** Core applies the existing identity checks and records at most one resulting confirmation, set of tickets, ticket-email intent or reversal as appropriate
- **AND** background lookups send no additional payment submission and preserve earlier verified outcomes when given stale or contradictory evidence
