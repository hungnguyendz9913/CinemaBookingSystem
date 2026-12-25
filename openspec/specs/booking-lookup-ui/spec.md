# booking-lookup-ui Specification

## Purpose

Define the public booking-code lookup and authorized booking detail screens for issue #44, T-044-05, using Core's approved lookup and proof contracts.

## Requirements

### Requirement: Public booking-code lookup and email proof

The web app SHALL implement `SCR-BKG-06` using `BKG-09`–`BKG-11` under API Design §6.6, UC-14, BR-102/103 and SEC-08.

#### Scenario: Submit a stored booking code
- **WHEN** a Guest or Customer submits a valid stored booking code
- **THEN** the screen shows only the movie, cinema, showtime and booking status, and offers the email verification action before opening detailed tickets

#### Scenario: Recover from invalid input, unknown code or temporary failure
- **WHEN** lookup or proof issuance encounters invalid input, an unknown code, throttling or a network error
- **THEN** the form keeps safe, localized feedback with the `COMMON-12` not-found presentation shared by equivalent missing responses, respects `Retry-After`, and does not show private booking data

#### Scenario: Verify or replace an email challenge
- **WHEN** the caller requests email proof, enters a six-digit code or asks to resend
- **THEN** the screen honors approved challenge and resend deadlines, permits leading zeroes, displays safe verification feedback and opens detail only after successful current verification
- **AND** a stale response from a different lookup or superseded challenge cannot restore prior access

#### Scenario: Identify required booking-code and verification fields
- **WHEN** the lookup field is shown or the email challenge opens the OTP field
- **THEN** the visible label is associated with its required input and includes the standard visible required-field cue under UI-04 and Design System §9
- **AND** the accessible name identifies the field, with required and invalid states exposed separately and booking-code help still associated with its input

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

### Requirement: Present authorized detail and electronic tickets

The web app SHALL render `SCR-BKG-07` from the approved detail projection using the reusable electronic ticket components, `BOOKING-04/05/08/11/13`, DEC-07 and UI-04.

#### Scenario: Inspect and refresh a confirmed booking
- **WHEN** an authorized reader opens or refreshes details
- **THEN** the screen presents the retained showtime and pricing snapshot, masked contact, ticket state and readable ticket identifiers, offers origin-aware navigation, and renders a usable QR only for valid tickets of a confirmed booking with one QR per Couple pair

#### Scenario: Inspect cancelled or checked-in tickets
- **WHEN** an authorized read returns a cancelled booking or checked-in ticket
- **THEN** the screen identifies the status, retains allowed readable details and suppresses the affected QR images

#### Scenario: Review the lookup, error and detail layouts
- **WHEN** either screen is used at 360, 768 or 1280 pixels, including keyboard use
- **THEN** localized labels, statuses, errors and controls are operable and readable with no horizontal overflow, and reflect the supplied lookup, not-found, detail and cancelled-ticket references within T-044-05 scope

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

### Requirement: Keep cancellation, invalidated tickets and verified refund distinct

The web app SHALL present authoritative cancellation and simulated refund outcomes under `BOOKING-08`, `PAYMENT-09/10/11`, BR-39–42, PC-02/04 and API Design §6.6.

#### Scenario: Cancellation succeeds before refund completion
- **WHEN** the authorized command or read confirms cancellation with a refund in `required`
- **THEN** detail shows the booking as cancelled, keeps permitted readable ticket identifiers and retained totals, removes all usable QR and repeat cancellation actions, and shows the full simulated refund amount as awaiting verification

#### Scenario: A refresh confirms the refund or remains uncertain
- **WHEN** an authorized refresh or replay reports `completed`, or a refund status check instead times out or stays unresolved
- **THEN** the browser shows completed refund only when Core reports verified completion, and retains outstanding status or safe check-again feedback for an unresolved outcome
- **AND** earlier requests cannot overwrite committed cancellation or restore invalidated tickets

#### Scenario: Read the simulated refund badge
- **WHEN** an authorized detail displays a cancelled booking with a verified `required` or `completed` refund state
- **THEN** the separate refund panel shows a warning or success badge respectively, with explicit status text and the retained total under UI-04 and Design System §7.1
- **AND** the status region announces updates, the text and amount stay readable at supported widths, and a booking with refund state `none` has no refund badge

#### Scenario: Receive an unusable cancellation receipt
- **WHEN** an apparent BKG-13 success references a different booking or fails the approved cancellation receipt schema
- **THEN** SCR-BKG-07 leaves the receipt unverified and reads authorized detail through BKG-12 before treating cancellation or refund as confirmed by that attempt

#### Scenario: Receive older detail after verified cancellation
- **WHEN** the same authorized view already shows a verified cancellation and an earlier BKG-12 projection shows a confirmed booking or an older refund state
- **THEN** SCR-BKG-07 keeps cancellation terminal, preserves the furthest verified refund state, and keeps previously invalidated ticket QR unusable
