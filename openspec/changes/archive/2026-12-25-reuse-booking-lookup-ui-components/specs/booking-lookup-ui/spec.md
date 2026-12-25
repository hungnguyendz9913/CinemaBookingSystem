## MODIFIED Requirements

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
