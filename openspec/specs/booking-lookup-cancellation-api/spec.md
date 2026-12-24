# Booking Lookup and Cancellation API Specification

## Purpose

Define the Core API contracts for booking-code lookup, booking-scoped email OTP, authorized ticket detail, and whole-booking cancellation with verified refund status for issue #44.

## Requirements

### Requirement: Limited booking-code lookup

Core SHALL accept booking codes in the body of the summary operation (`BKG-09`) under UC-14, BR-34/102 and SEC-08.

#### Scenario: Submit a valid booking code
- **WHEN** a Guest or Customer submits a valid code without an authorized detail credential
- **THEN** Core returns only the movie, cinema, showtime and booking status

#### Scenario: Submit an unknown code
- **WHEN** the booking code is unknown
- **THEN** Core returns a safe 404 with no private booking data, and codes are excluded from URLs and logs

### Requirement: Booking-scoped email proof

Core SHALL issue and verify email OTP challenges through the approved request and verification operations (`BKG-10/11`) under BR-102/103 and Architecture §6.3. Notification SHALL deliver the OTP through the `booking_lookup_otp` template on `S2S-06`.

#### Scenario: Request proof for a known booking
- **WHEN** a caller requests an OTP and the booking and send limits permit issuance
- **THEN** Core atomically persists the challenge and its email intent addressed to the booking's recorded email, and reports that the job is queued

#### Scenario: Verify once before expiry
- **WHEN** the caller submits the current six-digit OTP before its 10-minute expiry
- **THEN** Core consumes the proof once and grants 10 minutes of access to that booking through `X-Booking-Access`

#### Scenario: Resend or reach a limit
- **WHEN** the caller replaces a proof, attempts verification with a used, replaced or expired OTP, or reaches a send or verification limit
- **THEN** Core rejects unusable proof with safe feedback, keeps the rolling five-failure budget across challenge replacement, and observes the 60-second resend cooldown and five sends per rolling hour
- **AND** a throttled response includes `Retry-After` and contains no private booking data

### Requirement: Authorized booking and ticket detail

Core SHALL expose detail (`BKG-12`) under UC-13/14, BR-29/37/102 and SEC-03/08. `BKG-04` SHALL keep its approved checkout projection. The detail contract SHALL document the approved scope of a live Guest checkout grant separately from OTP authorization.

#### Scenario: Customer owner or scoped Guest reads confirmed booking detail
- **WHEN** the authenticated Customer owns the booking or the caller presents a live OTP grant for that booking
- **THEN** Core returns the booking snapshot, permitted masked contact, ticket status and readable IDs, cancellation eligibility and current refund status
- **AND** the snapshot includes the booked showtime format, duration from the stored showtime interval and each retained seat selection's type and price, with recipient name and email masked or `null` when unavailable
- **AND** it returns QR payloads only for valid tickets on the confirmed booking, with one ticket for a Couple selection

#### Scenario: Credential or ticket is no longer usable
- **WHEN** the caller lacks a current credential for this booking, or an authorized read includes cancelled or checked-in tickets
- **THEN** Core withholds private data from unauthorized callers and omits usable QR payloads for tickets that can no longer be used
- **AND** the response is not stored in a shared cache

#### Scenario: Guest opens the completed booking from checkout
- **WHEN** a live checkout grant matches a confirmed Guest booking
- **THEN** Core returns authorized detail and valid QR tickets for that booking without extending the grant
- **AND** Guest cancellation still requires OTP authorization, and loss of the checkout grant leads to code lookup and OTP verification

### Requirement: Whole-booking cancellation and verified refund

Core SHALL expose idempotent whole-booking cancellation (`BKG-13`) and refund status under UC-15, BR-36–42, G-07 and DEC-10. Payment SHALL execute the single refund using `S2S-03/04` and Core SHALL reconcile verified `payment_compensation_result` evidence through `S2S-05`.

#### Scenario: Eligible cancellation commits
- **WHEN** the Customer owner or a caller with a live booking OTP grant confirms cancellation and Core rechecks G-07 under the shared locks
- **THEN** Core cancels the whole booking, invalidates tickets, releases seats and records one durable refund obligation for the full confirming payment in the same transaction
- **AND** the response reports cancellation and refund `required` independently

#### Scenario: Retry or check-in race
- **WHEN** an authorized cancellation is replayed, or check-in and cancellation compete on the same booking
- **THEN** an authorized replay returns the current cancellation and refund state without creating another refund
- **AND** only the operation that wins the applicable locks and passes its guards commits a conflicting state transition

#### Scenario: Refund result has not been verified
- **WHEN** the refund is pending, retryable or uncertain
- **THEN** the booking remains cancelled and the detail reports the outstanding refund
- **AND** the detail retains the locked `totalVnd` equal to the full verified confirming payment for display as the whole-booking refund amount
- **AND** Core reports completion only after verified evidence for the original obligation

### Requirement: Public lookup validation and throttling

Core SHALL validate `BKG-09`–`BKG-11`, enforce the public IP limits and return only the approved projections under API Design §6.6, BR-67/71/102/103 and SEC-06/08.

#### Scenario: Normalize a valid stored code

- **WHEN** a Guest or Customer submits a valid booking code with surrounding whitespace
- **THEN** `BKG-09` returns `200` with only `movieTitle`, `cinemaName`, `scheduledStart` and `status`, including when the stored code uses the existing hyphenless UUID format

#### Scenario: Reject malformed or unknown input safely

- **WHEN** the code is malformed, contains forbidden characters, exceeds the bound, or is supplied with an unknown field
- **THEN** Core returns a safe `422 VALIDATION_ERROR`
- **AND** a syntactically valid unknown code returns `404 RESOURCE_NOT_FOUND` on lookup or issuance

#### Scenario: Reach an IP limit

- **WHEN** a public lookup, issuance or verification caller exceeds the applicable IP limit
- **THEN** Core returns `429 RATE_LIMIT_EXCEEDED` with `Retry-After` and no private booking fields

### Requirement: Durable OTP delivery and redemption

Core and Notification SHALL exercise the approved `BKG-10/11` lifecycle and `S2S-06` `booking_lookup_otp` contract under BR-103, Architecture §§5.4/6.3 and Database Design §2.5.

#### Scenario: Queue OTP after commit and retry delivery

- **WHEN** an eligible caller requests proof for a booking with a recorded email
- **THEN** `BKG-10` returns `202` with only `challengeId`, `expiresAt` and `resendAvailableAt` after Core commits both the challenge and the encrypted delivery intent
- **AND** only the recorded email receives the OTP, and a transport retry reuses the same delivery ID and original `sendBefore` deadline

#### Scenario: Replace proof under the rolling budgets

- **WHEN** a replacement request reaches the 60-second resend boundary with fewer than five accepted sends in the previous hour
- **THEN** the new issuance has a distinct delivery ID and the prior unused proof becomes invalid
- **AND** failure history in the rolling 10-minute window and existing grant expirations are preserved
- **AND** a request that exceeds the applicable send or failure limit receives `429` with `Retry-After`

#### Scenario: Redeem the current OTP with concurrent requests

- **WHEN** two requests submit the same valid six-digit OTP before expiry
- **THEN** exactly one consumes it and receives a `200` grant scoped to the booking for 10 minutes from redemption
- **AND** at deadline equality and for an invalid, unknown, replaced or used OTP, `BKG-11` returns the approved safe `422` unless a rate limit already applies

### Requirement: Authorized detail projection and credential precedence

Core SHALL implement the `BKG-12` authorization matrix and allowlisted detail payload in API Design §§6.6/11.9, BR-24/29/37/102, DEC-07 and SEC-03/08.

#### Scenario: Confirmed booking is read with current authority

- **WHEN** a Customer owner or holder of a live matching OTP grant requests authorized detail
- **THEN** Core returns the booked format and duration, retained seat types and prices, combo prices, locked total, masked recipient fields, ticket/email state, the advisory eligibility hint and current refund state
- **AND** a confirmed booking's valid Couple ticket uses one QR for both seats

#### Scenario: Do not fall back from explicit credentials

- **WHEN** the client sends both explicit credentials
- **THEN** Core returns `400 BAD_REQUEST`
- **AND** with one expired or wrong-booking OTP grant or a Customer non-owner, Core returns the safe `404` without falling back to a checkout cookie
- **AND** an invalid bearer or disallowed role receives the applicable common `401` or `403` response

#### Scenario: Read with the existing Guest checkout cookie

- **WHEN** neither explicit credential is supplied and the `guest_checkout` grant is current and matches a confirmed Guest booking
- **THEN** `BKG-12` returns authorized detail without extending the grant or authorizing cancellation

#### Scenario: Read invalidated tickets and protect private values

- **WHEN** a currently authorized owner or OTP grant holder reads a cancelled booking or detail containing a checked-in ticket
- **THEN** the response preserves readable ticket identifiers and current state while omitting usable QR payloads for those tickets
- **AND** browser responses use `Cache-Control: no-store` and booking codes, OTP, authorization credentials and QR values are excluded from URLs and logs
