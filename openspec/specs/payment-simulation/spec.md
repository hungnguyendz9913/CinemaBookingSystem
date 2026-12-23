# payment-simulation Specification

## Purpose

Provide the private Payment Service capability for creating, processing and recovering identified simulated payment executions under `FR-07`, `UC-12` and `BP-06`.

## Requirements

### Requirement: Payment Service readiness and ownership

Payment SHALL run on its own service boundary and access only its designated database under `ARC-04`, `OPS-01/03/04`, `AD-01/03` and `doc/database-design.md` §§3 and 6.

#### Scenario: Empty Payment database startup
- **WHEN** the service starts with a newly provisioned `payment_db` and valid configuration
- **THEN** it applies its required migrations before reporting ready and exposes its service-owned API contract in OpenAPI.

#### Scenario: Database readiness failure
- **WHEN** a running Payment instance cannot reach its own database
- **THEN** the health check reports it as unavailable without exposing the connection string or underlying error details.

### Requirement: Authenticate and scope internal calls

Payment SHALL apply `SEC-07` and `doc/api-design.md` §§2 and 7.1 to `S2S-01` and `S2S-02` before processing or disclosing an execution.

#### Scenario: Authorized Core call
- **WHEN** Core sends a valid service API key and a valid short-lived token for Payment, includes `X-Request-Id` and has the scope `payment:write` for initiation or `payment:read` for lookup
- **THEN** Payment handles the request using Core's authenticated sender identity.

#### Scenario: Rejected credentials or missing scope
- **WHEN** credentials are absent, invalid or expired, the token targets a different audience, or the request presents browser credentials
- **THEN** Payment rejects authentication with `401` before lookup or replay. An authenticated token lacking the required scope receives `403`.

### Requirement: Accept one durable simulated execution per operation

Under `BR-28/35/84`, `PA-01`, `AD-04` and API Design §7.1, `S2S-01` SHALL bind the sender and `operationId` to one execution, preserving the submitted `bookingId`, amount and deadline. It SHALL keep money in integer VND and validate input before execution.

#### Scenario: First valid initiation
- **WHEN** Core submits a valid `simulated` command for a new operation
- **THEN** Payment durably accepts it and returns `202` with one assigned `paymentId`, the original `operationId`, `bookingId`, `amountVnd` and `expiresAt`, and an initial state of `pending` with null collected amount, evidence and redirect URL.

#### Scenario: Matching retry after a lost reply
- **WHEN** the same sender retries an operation with the same validated command, including concurrent submissions or a retry after restart
- **THEN** Payment returns the same identified execution with its recorded state, without creating another execution or result event.

#### Scenario: Invalid or conflicting command
- **WHEN** a command has malformed or missing fields, or asks for an unsupported mode
- **THEN** Payment returns `422 VALIDATION_ERROR` without creating an execution.
- **WHEN** a valid command reuses an existing sender and `operationId` with different payment data
- **THEN** Payment returns `409 CONFLICT` and preserves the original execution.

#### Scenario: Command at the expiry boundary
- **WHEN** a fresh command reaches Payment at or after `expiresAt`
- **THEN** Payment returns `422 VALIDATION_ERROR` without creating an execution. A matching retry of an accepted operation still returns its recorded execution.

### Requirement: Resolve the recorded execution by operation

`S2S-02` SHALL expose the authorized sender's current `PaymentExecution` view under API Design §7.1, including retained execution evidence after a restart or deadline.

#### Scenario: Authorized lookup
- **WHEN** Core requests its previously accepted `operationId`
- **THEN** Payment returns `200` with the same execution and association, current status, requested amount and any verified collected amount. The lookup has no execution side effects.

#### Scenario: Unknown or inaccessible operation
- **WHEN** an authenticated request cannot access an execution identified by `operationId`
- **THEN** Payment returns `404 RESOURCE_NOT_FOUND` without disclosing another sender's execution. A missing record provides no definitive payment outcome.

### Requirement: Persist simulated results and result events atomically

Payment SHALL use `PA-02/03` and `AD-04/08` to record a definitive simulated result and its pending `payment_attempt_result` event in one local transaction. Payment owns the execution result. Core owns booking confirmation under `BR-32/56/64`.

#### Scenario: Definitive simulated success
- **WHEN** the simulator completes an accepted pending attempt successfully
- **THEN** the execution becomes `succeeded`, the collected amount equals its locked requested amount, and one pending event records the stable identities and `simulated` evidence.

#### Scenario: Definitive simulated failure or unresolved execution
- **WHEN** the simulator records a definitive failure
- **THEN** the execution becomes `failed` and one pending event records the failure with null collected amount and `simulated` evidence.
- **WHEN** the simulator has not produced a definitive result or a caller loses its HTTP response
- **THEN** the absence of a result alone leaves the unresolved execution pending.

#### Scenario: Accepted attempt expires before collection
- **WHEN** the simulator processes an accepted pending attempt at or after `expiresAt` with no collection
- **THEN** Payment stores a definitive `failed` result with no collected amount and one pending failure event.

#### Scenario: Rollback, concurrent worker or restart
- **WHEN** a write fails before commit or the worker is restarted or repeated around a terminal transition
- **THEN** no partial terminal state becomes visible. A pending execution remains recoverable, and a committed outcome and its single event retain their original identities. Repeated work preserves terminal state and recorded amount.
