## ADDED Requirements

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
