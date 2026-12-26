# Spec Delta

## Purpose

Define scoped showtime audience-list retrieval (`OPS-10`), atomic one-time QR ticket check-in (`OPS-11`), concurrency and timeout reconciliation behavior, rate limiting, and the `SCR-OPS-04` operational admission interface for issue `#45` (`FR-17`, `UC-22`, `UC-05`, `BP-08`).

## ADDED Requirements

### Requirement: Scoped showtime audience list enforces role, cluster, and privacy boundaries
Core SHALL serve paginated, privacy-restricted showtime audience tickets through `OPS-10` (`GET /api/v1/operations/showtimes/{showtimeId}/audience`) for authenticated `Staff` and `Manager` callers within their server-derived assigned cinema cluster (`FR-17`, `UC-22`, `BP-08`, `BR-43`–`BR-45`, `BR-92`, `BR-101`, `DEC-07`, `SEC-03`, `SEC-08`, API Design `§§2.1, 5.7`).

#### Scenario: Staff or Manager views an assigned-cluster audience list
- **WHEN** an authenticated `Staff` or `Manager` requests `OPS-10` for a showtime in their current assigned cinema cluster with valid `page` (default `1`), `pageSize` (default `20`, max `100`), optional `status` (`valid | checked_in | cancelled`), or optional `q` (trimmed `1–100` chars)
- **THEN** Core returns `200` with `Cache-Control: no-store` and a `Page<AudienceTicket>` ordered by `issuedAt ASC, ticketId ASC` containing `ticketId`, `bookingId`, `seatLabels` (2 labels for a Couple pair under `DEC-07`), `seatType`, `status`, `maskedName`, `maskedEmail`, `issuedAt`, `checkedInAt`, and `checkedInBy` (`{ id, fullName }` or `null`)
- **AND** the response never includes raw `qrToken`/`qrPayload`, unmasked personal contact values, payment data, or credentials
- **AND** valid queries with no matching tickets return an empty page with `totalItems: 0`

#### Scenario: Audience list remains accessible outside the check-in time window
- **WHEN** an authorized `Staff` or `Manager` requests `OPS-10` for an assigned-cluster showtime that is `draft`, `started`, `completed`, or `on_sale` at or after `scheduledStart`
- **THEN** Core returns `200` with the scoped audience page without enforcing the admission cutoff window (`UC-22`, `BP-08`)

#### Scenario: Audience list rejects unauthorized roles, invalid queries, and cross-cluster IDs
- **WHEN** `Admin` or `Customer` calls `OPS-10`, an unauthenticated/revoked caller requests `OPS-10`, a `Staff`/`Manager` supplies a showtime from another cluster or an unknown UUID, or query parameters fail validation
- **THEN** Core returns `403 AUTH_FORBIDDEN` for `Admin`/`Customer` or stale role, `401 AUTH_UNAUTHORIZED` for missing/invalid/revoked credentials, `404 RESOURCE_NOT_FOUND` identically for missing or cross-cluster showtimes (`BR-92`), and `422 VALIDATION_ERROR` for invalid `showtimeId` or query filters

### Requirement: Atomic QR check-in verifies scope, eligibility, and cutoff inside one transaction
Core SHALL expose `OPS-11` (`POST /api/v1/operations/showtimes/{showtimeId}/check-in`) for authenticated `Staff` and `Manager` callers within their assigned cinema cluster to admit an eligible ticket at most once under `FR-17`, `UC-22`, `BP-08`, `BR-43`–`BR-50`, `BR-68`, `G-08`, `TK-02`, `AD-02`, `DEC-07`, and API Design `§5.7`.

#### Scenario: Eligible Regular, VIP, or Couple ticket is admitted once
- **WHEN** an authorized `Staff` or `Manager` submits `OPS-11` with a valid `Idempotency-Key` (`^[A-Za-z0-9_-]{16,128}$`) and `{ qrPayload }` matching a `valid` ticket whose booking is `confirmed`, whose `showtimeId` matches the selected in-cluster showtime, whose showtime status is `on_sale`, and where PostgreSQL `clock_timestamp() < scheduled_start`
- **THEN** Core atomically transitions `tickets.status` from `valid` to `checked_in`, inserts exactly one `check_ins` row (`ticket_id`, `showtime_id`, `checked_in_by`, `checked_in_at`), and persists the replay outcome inside the same transaction
- **AND** Core returns `200` with `Cache-Control: no-store` and `{ ticketId, bookingId, showtimeId, seatLabels, seatType, status: "checked_in", checkedInAt, checkedInBy, replayed: false }`
- **AND** Couple tickets admit the complete 2-seat pair from 1 QR scan (`DEC-07`), while the owning booking remains `confirmed` and its seats remain `booked` (`BP-08`)

#### Scenario: Invalid, wrong-showtime, duplicate, cancelled, and cutoff scans are rejected safely
- **WHEN** `OPS-11` receives an unknown QR payload, a QR belonging to another showtime (same or different cluster), an already `checked_in` ticket with a new `Idempotency-Key`, a `cancelled` ticket or non-confirmed booking, or a showtime that is not `on_sale` or has `clock_timestamp() >= scheduled_start`
- **THEN** Core commits zero new `check_ins` rows and returns the standard `ErrorEnvelope` with `422 TICKET_INVALID`, `409 TICKET_WRONG_SHOWTIME`, `409 TICKET_ALREADY_CHECKED_IN` (including safe prior `checkedInAt`, `checkedInBy`, and `seatLabels` metadata in `details`), `409 TICKET_CANCELLED`, or `409 SHOWTIME_CLOSED` respectively
- **AND** `TICKET_INVALID` and `TICKET_WRONG_SHOWTIME` disclose zero private ticket, booking, foreign showtime, or foreign cluster details

#### Scenario: Malformed inputs, disallowed roles, and cross-cluster check-ins are blocked
- **WHEN** `OPS-11` receives a wrong `Content-Type` or malformed JSON/missing/invalid `Idempotency-Key`, invalid `showtimeId` UUID or invalid/unknown body fields, an `Admin` or `Customer` caller, an unauthenticated/revoked/reassigned session (`BR-101`), or a missing/cross-cluster `showtimeId`
- **THEN** Core returns `400 BAD_REQUEST`, `422 VALIDATION_ERROR`, `403 AUTH_FORBIDDEN`, `401 AUTH_UNAUTHORIZED`, or `404 RESOURCE_NOT_FOUND` (`BR-92`) respectively with `Cache-Control: no-store` and zero `qrPayload`/PII in application logs (`SEC-09`)

### Requirement: Concurrent scans, cancellations, and uncertain timeouts resolve consistently
Core SHALL serialize concurrent check-ins and whole-booking cancellations in canonical lock order (`showtimes -> bookings -> tickets`) and reconcile interrupted requests through `Idempotency-Key` replay (`BR-48`, `BR-80`, `BR-93`, `G-08`, `AD-02`, API Design `§§2.1, 5.7`).

#### Scenario: Concurrent check-in attempts admit at most once
- **WHEN** two concurrent `OPS-11` requests with distinct `Idempotency-Key` headers scan the same `valid` ticket
- **THEN** exactly one request commits `check_ins` and returns `200` (`replayed: false`), and the losing request observes `tickets.status = "checked_in"` and returns `409 TICKET_ALREADY_CHECKED_IN`

#### Scenario: Check-in and whole-booking cancellation race safely
- **WHEN** `OPS-11` check-in and self-service (`BKG-13`) or Admin (`OPS-09`) cancellation execute concurrently on the same booking
- **THEN** Core serializes both operations without deadlock (`showtimes -> bookings -> tickets`) so only the lock winner commits; if cancellation wins, `OPS-11` returns `409 TICKET_CANCELLED`, and if check-in wins, cancellation returns `409 CONFLICT`

#### Scenario: Timeout retry reconciles safely without duplicate admission
- **WHEN** a client retries `OPS-11` with the same `Idempotency-Key`, same `showtimeId`, same `qrPayload`, and same authorized principal after a lost response
- **THEN** Core returns `200` with `replayed: true` and the original `checkedInAt`/`checkedInBy` without creating a second `check_ins` row
- **AND** reusing the same `Idempotency-Key` with a different `qrPayload` returns `409 IDEMPOTENCY_CONFLICT`

### Requirement: Check-in endpoint enforces rate limits
Core SHALL rate-limit `OPS-11` per authenticated user and per client IP under `BR-71` and `SEC-06`.

#### Scenario: Excessive scan requests are throttled
- **WHEN** a user or IP exceeds the configured check-in rate limit on `OPS-11`
- **THEN** Core returns `429 RATE_LIMIT_EXCEEDED` with a `Retry-After` header and commits no admission

### Requirement: SCR-OPS-04 presents Vietnamese, accessible, and recoverable admission workflows
The web SPA SHALL deliver `SCR-OPS-04` at `/operations/showtimes/:showtimeId/check-in` for `Staff` and `Manager` within `OpsAdminShell`, covering `ADMISSION-01`–`ADMISSION-11`, `OPERATIONS-01`, `COMMON-11`, and `COMMON-13` (`UI-01`–`UI-06`, Screen Specification `SCR-OPS-04`, User Flows `UF-10`, UI States `§10`).

#### Scenario: Operator views scoped audience list and admits a ticket on SCR-OPS-04
- **WHEN** an authenticated `Staff` or `Manager` opens `/operations/showtimes/:showtimeId/check-in`
- **THEN** `SCR-OPS-04` displays the selected showtime summary, paginated audience table (rendering Couple seats as 1 ticket row under `DEC-07`, masked contact, Vietnamese status badges, and no raw QR tokens), and QR scan/input controls (`ADMISSION-01`)
- **AND** submitting an incomplete/empty QR prompts locally without sending `OPS-11` (`ADMISSION-02`)
- **AND** submitting a valid QR transitions through `ADMISSION-03` (locking duplicate submission) to `ADMISSION-04` with distinct icon + badge + Vietnamese label + seat/time/operator details, refreshes the audience list, clears/prepares the input for the next scan, and renders no check-in undo or booking cancellation control

#### Scenario: Exceptional scan outcomes and timeout recovery are clearly labelled
- **WHEN** `OPS-11` returns invalid QR (`422 TICKET_INVALID`), wrong showtime (`409 TICKET_WRONG_SHOWTIME`), duplicate scan (`409 TICKET_ALREADY_CHECKED_IN`), cancelled ticket (`409 TICKET_CANCELLED`), cutoff (`409 SHOWTIME_CLOSED`), rate limit (`429 RATE_LIMIT_EXCEEDED`), or times out (`ADMISSION-10`)
- **THEN** `SCR-OPS-04` renders accessible, non-color-only Vietnamese feedback (`ADMISSION-05`–`ADMISSION-11`, `COMMON-11`), never displays a duplicate scan as success, and on `ADMISSION-10` preserves the pending `Idempotency-Key`/`qrPayload` with a reconciliation action ("Kiểm tra lại trạng thái") to resolve the authoritative outcome without creating a duplicate check-in

#### Scenario: Access boundaries and responsive layout are enforced on SCR-OPS-04
- **WHEN** `Admin` navigates to `/operations/showtimes/:showtimeId/check-in`, `Staff`/`Manager` deep-links to an out-of-cluster showtime, or an authorized user interacts at `768px` or `1280px`
- **THEN** `Admin` is blocked (`403` → `/forbidden`) and sees no check-in CTA on `SCR-OPS-01`/`SCR-OPS-03`, out-of-cluster showtime requests render `404` (`SCR-SYS-01`), and `768px`/`1280px` layouts remain responsive without horizontal overflow or Web Storage persistence of tokens/QR data
