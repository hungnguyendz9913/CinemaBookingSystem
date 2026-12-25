## ADDED Requirements

### Requirement: Confirm eligible whole-booking cancellation from booking detail

The web app SHALL provide `SCR-BKG-08` within `SCR-BKG-07` for eligible self-service cancellation under FR-09, UC-15, BR-36–42 and API Design §§6.6/11.9.

#### Scenario: Review and confirm the complete booking
- **WHEN** an owner or caller with a current booking-scoped OTP grant opens an eligible confirmed booking and chooses to cancel
- **THEN** the dialog identifies the booking, showtime, all affected seats and concession quantities, ticket invalidation and the full simulated refund based on the retained total
- **AND** only explicit confirmation submits exactly `{ "confirm": true }` to `BKG-13` using the selected explicit credential and an `Idempotency-Key`

#### Scenario: Dismiss or lack cancellation authority
- **WHEN** the user dismisses the dialog before submission, the detail is ineligible, or the reader has only a Guest checkout cookie
- **THEN** the web app sends no cancellation request, restores focus appropriately and offers booking-code verification when the Guest needs proof to proceed
- **AND** expiry or lost authorization clears restricted content and shows safe recovery without falling back to a different credential

#### Scenario: Use the confirmation dialog on mobile or keyboard
- **WHEN** the dialog opens on a supported viewport or the user navigates by keyboard
- **THEN** it exposes an accessible title and description, focuses the safe action first, contains navigation in the dialog and allows a long item list to scroll while keeping actions reachable

### Requirement: Reconcile an uncertain cancellation without duplicate submission

The web app SHALL preserve the approved cancellation intent and recovery behavior under API Design §§2.1/6.6, BR-42, `BOOKING-07/09` and `COMMON-11/13`.

#### Scenario: Confirm while a cancellation request is in flight
- **WHEN** a user confirms the same intent more than once while a request is pending
- **THEN** the screen announces pending state and submits at most one in-flight cancellation request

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
