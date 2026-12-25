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

### Requirement: Respect the authority selected for booking detail

The web app SHALL guard `SCR-BKG-07` through Core `BKG-12` under API Design §6.6, DEC-05 and SEC-03/08.

#### Scenario: Open from checkout, ownership or verified lookup
- **WHEN** an eligible Guest opens detail from checkout, a Customer opens a booking as its owner, or a code-path user verifies an OTP
- **THEN** the detail request uses the matching checkout cookie, Customer bearer or in-memory `X-Booking-Access` grant respectively, and never combines explicit credentials

#### Scenario: Lose authorization or leave the booking context
- **WHEN** the selected credential expires or is denied, or the user changes booking or account while a private request is in flight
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
