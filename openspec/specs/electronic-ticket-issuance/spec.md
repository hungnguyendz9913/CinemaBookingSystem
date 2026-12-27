# electronic-ticket-issuance Specification

## Purpose

Defines authoritative Core electronic ticket issuance, opaque QR identity generation, Couple-seat ticket cardinality, transactional `ticket_e_tickets` outbox recording, and authorized `BKG-04` ticket summary projection under `FR-08` and `UC-13`.

## Requirements

### Requirement: Issue unique electronic tickets atomically with booking confirmation

Core SHALL issue electronic tickets with status `valid` and unique opaque QR identifiers inside the same database transaction that confirms an eligible booking and commits its seats (`FR-08`, `UC-12/13`, `BP-06`, `BR-29/32/33/46/80`, `TK-01`, `AD-02`, Database Design `§§2.5, 5.2`).

#### Scenario: Regular, VIP, and Couple units issue exact ticket cardinality
- **WHEN** a verified payment succeeds for an eligible locked booking containing Regular, VIP, and Couple seat selections
- **THEN** Core commits booking confirmation, seat consumption, and exactly one `valid` ticket per active `SeatSelection` — issuing **1 ticket (1 unique opaque QR identifier)** for each Regular seat, each VIP seat, and each 2-seat Couple pair (`DEC-07`), with every ticket referencing the confirmed booking and showtime

#### Scenario: Ticket QR identifiers are opaque and globally unique
- **WHEN** Core issues multiple tickets within one booking or across distinct bookings
- **THEN** every ticket receives a cryptographically unguessable, opaque QR identifier (`<= 128` characters) that contains no personal data or predictable sequence and is enforced unique at persistence level (`BR-46`, `SEC-08`)

#### Scenario: Ticket or outbox write failure rolls back confirmation
- **WHEN** ticket persistence or transactional outbox recording fails during confirmation
- **THEN** Core rolls back the entire confirmation transaction so the booking does not become `confirmed` without tickets or email intent, returning a retryable failure for `S2S-05` or payment reconciliation (`AD-02`)

### Requirement: Prevent duplicate ticket issuance across payment retries and non-confirming outcomes

Core SHALL enforce idempotent once-only ticket issuance per seat selection and SHALL NOT issue tickets for pending, failed, expired, or unusable payment outcomes (`BR-32/35/78–80`, `TK-01`, API Design `§§6.4, 7.2`, Database Design `§2.5`).

#### Scenario: Repeated payment success does not duplicate tickets
- **WHEN** the confirming payment event is replayed under the same or a new event ID, or reconciliation re-processes the confirmed booking
- **THEN** Core preserves the existing tickets and their original QR identifiers without creating duplicate ticket rows or additional ticket-email outbox jobs

#### Scenario: Unusable, late, wrong-amount, or failed payment issues zero tickets
- **WHEN** a payment attempt fails, arrives at or after hold or showtime cutoff, collects a mismatched amount, or succeeds after a different payment already confirmed the booking
- **THEN** Core issues zero new tickets for that attempt while preserving any previously confirmed booking and its original tickets

### Requirement: Persist encrypted ticket-email intent atomically with ticket issuance

Core SHALL record one durable encrypted `ticket_e_tickets` notification outbox job in the same confirmation transaction as ticket issuance, targeting Notification Service `S2S-06` with `sendBefore` set to the showtime's scheduled start (`FR-08`, `UC-13`, `AD-04`, `DEC-10`, `SEC-08`, API Design `§7.2`, Database Design `§2.5`).

#### Scenario: Confirmed booking queues one encrypted ticket-email snapshot
- **WHEN** Core confirms a booking and issues its tickets
- **THEN** Core inserts one `core_outbox_events` record for `target_service = "notification"` containing encrypted recipient email, booking code, movie/cinema/room/showtime details, and the issued `{ ticketId, seatLabels, qrPayload }` snapshot, with `sendBefore` equal to `showtime.scheduledStart`

#### Scenario: Notification outage does not undo confirmation or tickets
- **WHEN** Notification Service or SMTP is unreachable after the confirmation transaction commits
- **THEN** the booking remains `confirmed`, all issued tickets remain `valid` with unchanged QR identifiers, and Core's durable outbox retries `S2S-06` delivery within the `DEC-10` budget (`AD-08`, `BR-66`)

### Requirement: Project authoritative ticket and email delivery summary on BKG-04 without exposing QR payloads

Core SHALL expose `tickets` (`{ available, count, emailStatus }`) on `BKG-04` (`GET /api/v1/bookings/{bookingId}`) from Core ticket state, Core outbox state, and bounded post-commit `S2S-07` status reads. The response SHALL omit QR payloads. The stored booking code SHALL be returned only for an authorized confirmed checkout read under the confirmed checkout booking-code requirement (#97 R2, `AD-01/08`, `BR-34/66`, `DEC-10`, `SEC-08`, API Design `§§6.1–6.4, 7.1`).

#### Scenario: Confirmed booking reflects issued ticket count and Notification delivery status
- **WHEN** an authorized Customer owner or Guest checkout grant reads `BKG-04` for a confirmed booking
- **THEN** `tickets.available` is `true`, `tickets.count` equals the exact count of issued tickets (counting each Couple pair as `1`), `tickets.emailStatus` reflects the current delivery state (`not_queued`, `queued`, `submitted`, `failed`, or `unknown`), and no `qrPayload` is included in the `BKG-04` response

#### Scenario: Notification status lookup maps S2S-07 outcomes and degrades safely to unknown
- **WHEN** Core's ticket-email outbox row is `delivered` and Core queries `S2S-07` outside its database transaction with a 5-second timeout
- **THEN** Core maps `queued`, `processing`, and `retrying` to `queued`, maps `sent` to `submitted`, maps `failed_terminal` to `failed`, and maps timeout, transport error, or unexpected `S2S-07` failure to `unknown` while returning `200 CheckoutBooking` with `tickets.available = true` and unchanged `tickets.count`

#### Scenario: Unconfirmed or expired booking reports no issued tickets
- **WHEN** an authorized caller reads `BKG-04` for a `pending` or `expired` booking
- **THEN** Core returns `tickets: { available: false, count: 0, emailStatus: "not_queued" }` without calling `S2S-07`
