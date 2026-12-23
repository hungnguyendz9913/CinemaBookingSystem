# core-payment-attempts Specification

## Purpose

Define Core's authorized initiation, delivery and recovery of simulated payment attempts against a locked checkout under `FR-07` and `UC-12`.

## Requirements

### Requirement: Authorize and validate payment operations

Core SHALL enforce the booking-level Customer or Guest checkout scope on `BKG-07/08` according to API Design §§2.1, 6.2–6.3 and 11.5.

#### Scenario: Scoped access to an attempt
- **WHEN** the Customer owner or an active Guest checkout grant for the booking makes a valid request
- **THEN** Core can initiate or read that booking's attempt. An expired session or grant receives `401 AUTH_UNAUTHORIZED`. A missing or out-of-scope booking or attempt receives `404 RESOURCE_NOT_FOUND`. An authorized grant can read an attempt after the hold expires.

#### Scenario: Invalid input or request perimeter
- **WHEN** a request has invalid identifiers, an invalid mode, an invalid idempotency key, a disallowed Origin on a cookie-authenticated mutation or exceeds the applicable request limit
- **THEN** Core rejects it with the corresponding v1 error before creating or delivering an attempt. Private responses carry `Cache-Control: no-store`.

### Requirement: Durably accept a simulated attempt from locked checkout

Core SHALL enforce `BR-08`, `BR-28`, `BR-35`, `BR-56`, `BR-84` and `PA-01` when processing `BKG-07` and persist one Core attempt, replay association and Payment initiation intent atomically.

#### Scenario: First valid initiation
- **WHEN** an authorized request with a fresh key selects simulated payment for an eligible locked checkout
- **THEN** Core returns `202 Attempt` with a stable browser attempt ID, pending execution and confirmation, compensation `none`, the locked VND total and the original deadline. The collected amount and redirect are null, and `canStartNewAttempt` is false. The stored `S2S-01` command uses a distinct stable operation ID.

#### Scenario: Ineligible new initiation
- **WHEN** the checkout is unlocked, the original hold has expired, the sale has closed, or a recognized mode is unavailable
- **THEN** Core rejects the fresh intent with the applicable `409 CONFLICT`, `HOLD_EXPIRED`, `SHOWTIME_CLOSED` or `PAYMENT_MODE_UNAVAILABLE` response. This includes reaching either deadline exactly. It leaves the quote, hold and financial records unchanged.

#### Scenario: Matching replay or overlapping intent
- **WHEN** an authorized caller repeats the same key, booking and input, including after a lost response or later expiry of the hold
- **THEN** Core returns the original durable acceptance or pending identity. A changed input under that binding returns `409 IDEMPOTENCY_CONFLICT`. A different key while another attempt is unresolved returns `409 PAYMENT_IN_PROGRESS`, including when submissions overlap.

### Requirement: Recover delivery by operation identity

Core SHALL use `S2S-01/02`, `SEC-07`, `AD-04` and `DEC-10` to deliver and recover the same logical intent without coupling the Core and Payment databases.

#### Scenario: Lost response or worker restart
- **WHEN** initiation delivery times out, the response is lost or a worker restarts during delivery
- **THEN** Core uses the persisted operation ID to check Payment and, when the original checkout and delivery budget still allow, submits the identical command. The retry uses fresh service credentials, and multiple workers cannot create a second logical operation or reset the delivery budget.

#### Scenario: Uncertain outcome or checkout cutoff
- **WHEN** lookup times out, returns an unknown operation, yields inconsistent evidence, or the initiation budget is exhausted
- **THEN** Core keeps the last verified state and blocks a replacement while unresolved. After checkout cutoff, Core stops submitting initiation commands, and lookup of the recorded attempt remains possible.

### Requirement: Return verified execution and safe retry eligibility

Core SHALL project stored attempt information in `BKG-08` and the latest attempt in `BKG-04` according to `AD-08`, `PA-02/03` and API Design §§6.2–6.4 and 7.1–7.2. Retry eligibility SHALL agree with the decision enforced by `BKG-07`.

#### Scenario: Verified definitive failure
- **WHEN** matching Payment evidence establishes a definitive failure
- **THEN** Core records `failed` with no collected amount. It allows a fresh intent only for an eligible pending booking under the original hold and sale cutoff with no unresolved conflicting evidence or attempt. The failed attempt remains readable by its own ID after a later attempt.

#### Scenario: Verified success awaits booking disposition
- **WHEN** matching Payment evidence establishes a successful simulated execution
- **THEN** Core records the verified execution amount, applies the payment-result reconciliation guards and reports confirmation as pending until the booking confirmation transition is committed. An unresolved disposition or evidence conflict blocks a replacement attempt, and an older pending response cannot overwrite the verified result.

#### Scenario: Reload or read an earlier attempt
- **WHEN** a caller reads an authorized booking or a specific attempt after reload, checkout expiry or temporary Payment unavailability
- **THEN** `BKG-04` returns the latest stored attempt summary and current retry decision, and `BKG-08` returns the selected attempt's last verified projection in the existing v1 shape. `BKG-08` can recover terminal evidence through `S2S-02` and apply the same disposition as `S2S-05`. A status read never resubmits a command or extends the original hold.
