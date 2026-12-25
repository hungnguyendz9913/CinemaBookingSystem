# Spec Delta

## Purpose

Provide scoped operational booking inspection and authorized whole-booking cancellation with independently verified refund feedback.

## ADDED Requirements

### Requirement: Operational booking search applies role and cluster scope
Core SHALL serve paginated booking summaries through `OPS-07` for Admins and Managers under `FR-15`, `UC-20`, `BR-75/76/92` and `SCR-OPS-05`. Manager scope SHALL come from the authenticated account's current assignment.

#### Scenario: Manager searches assigned cluster
- **WHEN** a Manager searches or changes page using supported booking-code, showtime or booking-status filters
- **THEN** only matching bookings from the assigned cluster appear, and the total reflects that same scope
- **AND** a client-supplied cluster filter returns `403 AUTH_FORBIDDEN`

#### Scenario: Admin filters system-wide results
- **WHEN** an Admin searches without a cluster filter or combines it with other allowed filters
- **THEN** Core applies the requested filters and returns a stable page, including an empty page for a valid query with no matches
- **AND** invalid filters and invalid pagination return `422 VALIDATION_ERROR`

#### Scenario: Booking reads reject an unauthorized role
- **WHEN** Staff or Customer calls `OPS-07` or `OPS-08`, or the request lacks a valid session
- **THEN** Core returns `403 AUTH_FORBIDDEN` for the disallowed role or `401 AUTH_UNAUTHORIZED` for the invalid session without disclosing booking data

### Requirement: Operational detail discloses only authorized booking facts
Core SHALL return a privacy-limited read model in `OPS-07` and `OPS-08`, under `FR-15`, `UC-20`, `BR-70/92`, `SEC-03/08` and API design §2.1. Private responses SHALL use `Cache-Control: no-store`.

#### Scenario: Authorized caller inspects a booking
- **WHEN** an Admin or an in-scope Manager reads a booking detail
- **THEN** Core returns authorized booking status, reference, showtime, historical seats and concessions, stored amounts, limited contact, ticket/admission facts and the booking refund projection
- **AND** neither booking read exposes raw contact values, QR payloads, credentials or provider details
- **AND** only the Admin receives cancellation eligibility

#### Scenario: Manager requests an out-of-scope booking
- **WHEN** a Manager supplies another cluster's booking ID or an unknown booking ID
- **THEN** Core returns the same `404 RESOURCE_NOT_FOUND` response without disclosing existence or ownership

### Requirement: Admin cancellation applies the shared whole-booking guards
`OPS-09` SHALL require an authenticated Admin and a reason that trims to 1–255 characters. It SHALL apply the shared cancellation under `BR-38`–`BR-42/93`, `BP-07`, `BK-04`, `TK-03`, `SS-05` and `PC-02`.

#### Scenario: Admin confirms an eligible cancellation
- **WHEN** the Admin confirms a whole booking with a valid reason while the booking is confirmed, its showtime is `on_sale`, authoritative server time is strictly before scheduled start and no ticket is checked in
- **THEN** Core returns `200` with the cancelled booking and authoritative refund status after committing cancellation, ticket invalidation, seat release, Admin actor, trimmed reason, cancellation time and one full refund obligation for the confirming payment together

#### Scenario: Invalid or unauthorized command
- **WHEN** a Manager, Staff or Customer attempts cancellation, or an Admin submits a missing, blank or overlong reason
- **THEN** Core returns `403 AUTH_FORBIDDEN` for the disallowed role or `422 VALIDATION_ERROR` for invalid reason without changing the booking

#### Scenario: Eligibility changes before commit
- **WHEN** an uncancelled booking is ineligible because it is unconfirmed, its showtime is outside `on_sale`, time reaches scheduled start or check-in has won the race
- **THEN** the cancellation returns `409 SHOWTIME_CLOSED` for time or lifecycle closure or `409 CONFLICT` for an ineligible booking or checked-in ticket, and creates no new audit record, seat release or refund obligation

#### Scenario: Cancellation retries and races
- **WHEN** requests for the same booking race or the Admin retries after an uncertain response
- **THEN** at most one cancellation takes effect and at most one refund is owed
- **AND** an authorized replay or new request for an already cancelled booking returns the current cancellation outcome, and a changed payload with the same scoped key returns `409 IDEMPOTENCY_CONFLICT`

### Requirement: Refund feedback reflects verified compensation
Core SHALL expose booking cancellation and its refund as separate states. `S2S-03/04/05`, `payment_compensation.required`, `payment_compensation_result`, `PC-02/04`, `BR-40/42` and API design §7 govern the transition from refund `required` to `completed`.

#### Scenario: Compensation is pending or uncertain
- **WHEN** cancellation commits and Payment has only accepted the request, timed out or returned an unresolved result
- **THEN** the booking is shown as cancelled with refund pending
- **AND** retries retain the original compensation identity

#### Scenario: Completion is verified for the confirming payment
- **WHEN** Core receives a verified completion correlated to the booking, confirming payment and refund operation
- **THEN** the next authorized read shows refund completed
- **AND** duplicate, stale or unrelated outcomes do not regress or complete that refund

### Requirement: Operations screens preserve scope and support recovery
The SPA SHALL deliver `SCR-OPS-05/06` in Vietnamese under `UF-08/09`, `OPERATIONS-01`, `BOOKING-06`–`09`, `PAYMENT-09`–`11` and Design System §§6–10.

#### Scenario: List-to-detail navigation preserves filters
- **WHEN** an Admin or Manager opens a detail and returns to the list
- **THEN** the authorized filters and page are restored without putting the booking code in the URL
- **AND** loading, empty, recoverable failure and forbidden or missing states have distinct feedback

#### Scenario: Admin reviews and explicitly confirms
- **WHEN** an eligible Admin opens the dialog
- **THEN** the dialog lists the affected seats and combos, explains ticket invalidation and refund processing, and requires a valid `Lý do hủy` and explicit confirmation
- **AND** Managers and ineligible Admins have no cancellation action

#### Scenario: Conflict or uncertain submit refreshes detail
- **WHEN** cancellation conflicts or the response is lost
- **THEN** the UI prevents duplicate submission while resolving, reloads the authorized detail and shows the authoritative booking and refund outcomes when available
- **AND** a failed refresh presents a retry without declaring cancellation or refund success

#### Scenario: Operational layouts support keyboard and responsive use
- **WHEN** an operator uses the list, detail or dialog at 768 px or 1280 px
- **THEN** filters, pagination, details and permitted actions remain reachable, readable and keyboard accessible
