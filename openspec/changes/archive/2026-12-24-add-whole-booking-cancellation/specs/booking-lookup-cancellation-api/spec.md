## ADDED Requirements

### Requirement: Authorized whole-booking cancellation command

Core SHALL implement `BKG-13` under API Design §§2.1/6.6/11.9, FR-09, UC-15, BR-37/102 and SEC-03/08. The endpoint SHALL accept explicit whole-booking confirmation under current Customer ownership or booking-scoped OTP authority.

#### Scenario: Confirm with a current credential

- **WHEN** a Customer owner or a caller with a current OTP grant for the same booking submits `{ "confirm": true }` and a valid `Idempotency-Key`
- **THEN** Core checks cancellation eligibility under locks for a new mutation and returns `Cache-Control: no-store`

#### Scenario: Reject a caller without current booking authority

- **WHEN** the caller supplies only a checkout cookie, a missing, expired or wrong-booking OTP grant, or a Customer credential that does not own the booking
- **THEN** Core returns `404 RESOURCE_NOT_FOUND` without disclosing private booking data or changing the booking
- **AND** invalid account credentials and a disallowed account role return the applicable `401` and `403` responses

#### Scenario: Reject an invalid cancellation command

- **WHEN** both explicit credentials are supplied or `Idempotency-Key` is missing or fails the approved syntax
- **THEN** Core returns `400 BAD_REQUEST`
- **AND** an otherwise authorized new command that omits explicit confirmation or adds unsupported fields returns `422 VALIDATION_ERROR` without side effects

### Requirement: Atomic cancellation under current booking and showtime state

Core SHALL apply G-07, BK-04, SS-05 and TK-03 in one transaction under BR-38–42, DEC-07, Architecture §§4.3/6.3 and Database Design §5.2. Core SHALL record the authorized cancellation audit and retain the committed booking prices and concessions for detail.

#### Scenario: Commit cancellation for a paid Couple booking

- **WHEN** the authorized command wins the locks before scheduled start on an `on_sale` showtime and no ticket has been checked in
- **THEN** Core returns `200` with the cancelled booking, its cancellation timestamp and `refundStatus: required`
- **AND** the transaction invalidates all its tickets, releases both physical seats of each Couple selection, preserves the booked prices and concessions, and writes the audit fields and exactly one `payment_compensation.required` refund intent for the verified confirming payment
- **AND** committed inventory becomes available through the existing seat update path, and authorized `BKG-12` retains the readable ticket IDs while omitting their QR payloads

#### Scenario: Recheck eligibility after waiting for locks

- **WHEN** the showtime leaves `on_sale` or Core's post-lock time reaches or exceeds scheduled start before a new cancellation can write
- **THEN** Core returns `409 SHOWTIME_CLOSED` without creating a refund or releasing seats
- **AND** a booking that fails the confirmed state or check-in guard returns `409 CONFLICT` without a new cancellation

#### Scenario: Serialize cancellation with check-in

- **WHEN** a valid ticket competes with a cancellation for the same booking
- **THEN** if check-in wins the locks and commits first, cancellation returns `409 CONFLICT` and leaves the booking and inventory unchanged
- **AND** if cancellation commits first, the ticket is invalidated and cannot be checked in

#### Scenario: Roll back on failure to persist the cancellation intent

- **WHEN** any cancellation write fails before commit
- **THEN** the booking, ticket, seat ownership, payment state and replay binding retain their previous committed values
- **AND** the transaction publishes no seat release or refund intent

### Requirement: Replay preserves a single cancellation and refund obligation

Core SHALL enforce the `BKG-13` actor-and-booking replay scope under API Design §§2.1/6.6, BR-40/42 and DEC-10. The `payment_compensation.required` intent SHALL identify the original confirming payment and full verified amount derived by Core.

#### Scenario: Retry the same cancellation after a lost reply

- **WHEN** a currently authorized actor retries an identical command, or submits another valid whole-cancel command for an already cancelled booking
- **THEN** Core returns the original cancellation timestamp and current refund status, including `completed` only after verified result evidence
- **AND** the transaction does not create a second refund or release inventory again

#### Scenario: Reject a changed request under the same scoped key

- **WHEN** the same currently authorized actor sends a different JSON command under the same key for that booking
- **THEN** Core returns `409 IDEMPOTENCY_CONFLICT` with the previously committed state intact

#### Scenario: Receive competing cancellation requests

- **WHEN** two authorized cancellation requests compete for the same booking, whether they reuse a key or use different valid keys
- **THEN** at most one request commits a new cancellation and creates the refund intent
- **AND** an authorized matching request either receives the current committed snapshot or receives `409 OPERATION_PENDING` with `Retry-After` while its identical command remains in flight
