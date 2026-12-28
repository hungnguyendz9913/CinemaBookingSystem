# operational-booking-check-in-timestamp Specification

## Purpose

Expose the recorded ticket admission time to authorized operators in booking detail for issue #97 R3.

## Requirements

### Requirement: Operational booking detail shows the recorded ticket check-in time

Core SHALL report each ticket's stored check-in instant in `OPS-08` (`GET /api/v1/operations/bookings/{bookingId}`) under `FR-15/17`, `UC-20/22`, `BR-48/92`, `SEC-03/08`, and API Design §§5.6–5.7. `SCR-OPS-06` SHALL display the recorded value in the cinema business timezone when available.

#### Scenario: An authorized operator reads an admitted ticket
- **WHEN** an Admin or an in-scope Manager reads a booking with a ticket admitted through `OPS-11`
- **THEN** that ticket's `checkedInAt` is the stored `check_ins.checked_in_at` instant serialized in UTC, and the ticket reports its stored `checked_in` status
- **AND** the existing detail screen displays that instant beside the ticket's status

#### Scenario: A ticket has no recorded admission timestamp
- **WHEN** an authorized operator reads a booking with an unscanned ticket or a historical ticket with no admission record
- **THEN** the ticket stays in the response with its stored status and `checkedInAt: null`, and the detail screen shows its status without an admission time
- **AND** another ticket's recorded timestamp applies only to that ticket

#### Scenario: The caller lacks access to operational booking detail
- **WHEN** a Manager requests a booking outside their current cinema cluster, or the requested booking is unknown
- **THEN** Core returns the same `404 RESOURCE_NOT_FOUND` response without revealing ticket or admission details
- **AND** an invalid or absent session receives `401 AUTH_UNAUTHORIZED`, and a disallowed authenticated role receives `403 AUTH_FORBIDDEN`

#### Scenario: A private detail response preserves its existing disclosure and cancellation rules
- **WHEN** an authorized Admin or Manager reads a booking that includes ticket admission facts
- **THEN** the response retains `Cache-Control: no-store`, includes neither QR payloads nor the check-in operator identity, and exposes cancellation eligibility only to the Admin
- **AND** an otherwise eligible booking with a checked-in ticket remains ineligible for cancellation
