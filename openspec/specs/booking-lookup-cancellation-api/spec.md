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
