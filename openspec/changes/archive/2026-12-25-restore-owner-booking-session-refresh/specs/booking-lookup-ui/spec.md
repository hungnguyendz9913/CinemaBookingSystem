## MODIFIED Requirements

### Requirement: Respect the authority selected for booking detail

The web app SHALL guard `SCR-BKG-07` through Core `BKG-12` under API Design §6.6, DEC-05 and SEC-03/08. Customer owner requests SHALL follow the existing account renewal rules under SEC-02, BR-101 and the session-authentication spec.

#### Scenario: Open from checkout, ownership or verified lookup
- **WHEN** an eligible Guest opens detail from checkout, a Customer opens a booking as its owner, or a code-path user verifies an OTP
- **THEN** the detail request uses the matching checkout cookie, Customer bearer or in-memory `X-Booking-Access` grant respectively, and never combines explicit credentials

#### Scenario: Recover owner detail after access-token expiry
- **WHEN** an initial or manual owner detail read receives `401 AUTH_TOKEN_EXPIRED` and the shared account flow renews the same Customer session
- **THEN** the web app retries the same BKG-12 operation once with the renewed bearer and shows the authorized booking response within the current visit

#### Scenario: Lose authorization or leave the booking context
- **WHEN** Guest proof expires, the selected authority is definitively denied, owner renewal fails, or the user changes booking or account while a private request is in flight
- **THEN** restricted content disappears, stale responses cannot restore it and the UI offers safe lookup or sign-in recovery without attempting another credential after explicit denial
- **AND** the app keeps codes, OTPs, tokens and QR data out of URLs, persistent storage and telemetry

### Requirement: Confirm eligible whole-booking cancellation from booking detail

The web app SHALL provide `SCR-BKG-08` within `SCR-BKG-07` for eligible self-service cancellation under FR-09, UC-15, BR-36–42 and API Design §§6.6/11.9.

#### Scenario: Review and confirm the complete booking
- **WHEN** an owner or caller with a current booking-scoped OTP grant opens an eligible confirmed booking and chooses to cancel
- **THEN** the dialog identifies the booking, showtime, all affected seats and concession quantities, ticket invalidation and the full simulated refund based on the retained total
- **AND** only explicit confirmation submits exactly `{ "confirm": true }` to `BKG-13` using the selected explicit credential and an `Idempotency-Key`

#### Scenario: Dismiss or lack cancellation authority
- **WHEN** the user dismisses the dialog before submission, the detail is ineligible, or the reader has only a Guest checkout cookie
- **THEN** the web app sends no cancellation request, restores focus appropriately and offers booking-code verification when the Guest needs proof to proceed
- **AND** expiry of Guest booking proof or definitive loss of authorization clears restricted content and shows safe recovery without falling back to a different credential

#### Scenario: Use the confirmation dialog on mobile or keyboard
- **WHEN** the dialog opens on a supported viewport or the user navigates by keyboard
- **THEN** it exposes an accessible title and description, focuses the safe action first, contains navigation in the dialog and allows a long item list to scroll while keeping actions reachable

### Requirement: Reconcile an uncertain cancellation without duplicate submission

The web app SHALL preserve the approved cancellation intent and recovery behavior under API Design §§2.1/6.6, BR-42, `BOOKING-07/09` and `COMMON-11/13`.

#### Scenario: Confirm while a cancellation request is in flight
- **WHEN** a user confirms the same intent more than once while a request is pending
- **THEN** the screen announces pending state and submits at most one in-flight cancellation request

#### Scenario: Renew the same owner session during cancellation
- **WHEN** a confirmed Customer owner cancellation receives `401 AUTH_TOKEN_EXPIRED` and the shared account flow renews the same Customer session while the booking visit is current
- **THEN** the web app retries the same BKG-13 request once with the renewed bearer, using the original `Idempotency-Key` and `{ "confirm": true }` body
- **AND** the screen continues the existing receipt verification, ticket invalidation and refund reporting flow for that intent

#### Scenario: Owner renewal fails or authority changes during cancellation
- **WHEN** owner renewal fails, the session is revoked, or the booking or account changes before the cancellation can be retried
- **THEN** the web app abandons that attempt for the old visit, ignores late results and clears its restricted data and pending controls without retrying under another credential

#### Scenario: Recover from a lost or pending response
- **WHEN** `BKG-13` times out, has an indeterminate outcome or reports `OPERATION_PENDING`
- **THEN** the screen reads `BKG-12` before permitting a repeat, acknowledges an already cancelled booking from the authorized read and keeps unresolved results visibly pending or unverified
- **AND** a permitted, explicit repeat uses the original key and body for the same actor and booking after any server retry delay

#### Scenario: Core definitively refuses the cancellation
- **WHEN** Core reports a time cutoff, prior check-in or another definitive state or idempotency conflict
- **THEN** the UI explains the permitted outcome, refreshes eligibility and detail if authorized, and does not submit a new cancellation automatically
- **AND** a throttled request honors the server retry delay, while denied proof or ownership causes safe private-data removal
