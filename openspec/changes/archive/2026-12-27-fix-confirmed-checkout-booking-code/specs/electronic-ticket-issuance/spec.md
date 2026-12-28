## MODIFIED Requirements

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
