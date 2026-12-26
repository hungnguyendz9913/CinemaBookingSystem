# Spec Delta

## MODIFIED Requirements

### Requirement: Accept approved multi-template notification jobs idempotently via S2S-06

Notification Service SHALL extend `S2S-06` (`POST /api/v1/internal/notifications/jobs`) to validate, encrypt at rest, and idempotently enqueue `email_verification`, `ticket_e_tickets`, `email_change_confirmation`, `password_reset`, and `credential_change_notice` (`email_changed`, `password_changed`, `password_reset`) under `SEC-07`, `AD-04`, and API Design `§§7.1–7.2, 10, 11.6`.

#### Scenario: Approved template envelopes are accepted and deduplicated by sender and deliveryId
- **WHEN** an authenticated caller with `notification:write` submits a valid `ticket_e_tickets`, `email_change_confirmation`, `password_reset`, `credential_change_notice` (`email_changed`, `password_changed`, or `password_reset`), or `email_verification` payload and optionally replays the identical request with the same `deliveryId`
- **THEN** Notification returns `202 Accepted` with `{ deliveryId, status: "queued" }`, persists exactly one logical `notification_jobs` row with encrypted `payload_ciphertext`, records `booking_id` for `ticket_e_tickets` and the authenticated caller scope, and preserves `#20` compatibility

#### Scenario: Conflicting replay digest or invalid payload is rejected
- **WHEN** a caller reuses an existing `deliveryId` with a different payload digest, or submits an unapproved template, invalid schema, empty ticket list, or a proof/confirmation/reset URL outside the configured `APP_ORIGIN`, with a query string, wrong path, or missing a fragment token
- **THEN** Notification returns `409 CONFLICT` for a conflicting digest or `422 VALIDATION_ERROR` for schema or URL validation failures without creating a duplicate job

#### Scenario: Invalid S2S credentials or missing write scope are rejected before deduplication
- **WHEN** `S2S-06` receives an invalid `X-API-Key`, expired/wrong-audience Ed25519 JWT, missing `notification:write` scope, or missing `X-Request-Id`
- **THEN** Notification returns `401 AUTH_UNAUTHORIZED`, `403 AUTH_FORBIDDEN`, or `400 BAD_REQUEST` respectively before touching `notification_inbox_events`

### Requirement: Relay encrypted multi-template notification outbox jobs from Core

Core's notification outbox relay SHALL decrypt and deliver all approved notification template events (including `password_reset.requested`) to Notification `S2S-06` using `DEC-10` budgets (`5s` timeout, `60s` lease, 6 attempts `[15s, 60s, 300s, 900s, 3600s]`), honoring `sendBefore` and scrubbing secrets on terminal disposition (`AD-04`, `DEC-10`, `SEC-08`, Database Design `§2.5`).

#### Scenario: Multi-template outbox job is relayed and scrubbed on acceptance
- **WHEN** Core's outbox worker claims a due encrypted `ticket_e_tickets.requested`, `email_change_confirmation.requested`, `password_reset.requested`, `credential_change_notice.requested`, or `email_verification.requested` outbox job before `sendBefore` and Notification returns `202`
- **THEN** Core signs a fresh `notification:write` JWT, preserves the original `deliveryId` (`operation_id`) and `X-Request-Id`, marks the outbox row `delivered`, and scrubs encrypted recipient/ticket/proof secrets from `core_outbox_events.payload`

#### Scenario: Transient S2S outage retries within budget and stops at sendBefore or terminal rejection
- **WHEN** `S2S-06` times out or returns `408`, `429`, or `5xx`
- **THEN** Core retries with the same `deliveryId` within the 6-attempt budget while the next attempt remains before `sendBefore`, honoring `Retry-After`, and transitions to `failed_terminal` with scrubbed secrets upon budget exhaustion, deadline expiry, or terminal `4xx` rejection

### Requirement: Render escaped QR e-ticket and account-security email templates

Notification Service SHALL render Vietnamese HTML-escaped (`SEC-04`) and plain-text emails for `ticket_e_tickets`, `email_change_confirmation`, `password_reset`, and `credential_change_notice` (`email_changed`, `password_changed`, `password_reset`) alongside `#20` `email_verification` (`FR-08/10/16`, `BR-29/109/110/111`, `DEC-07/09`, API Design `§7.2`).

#### Scenario: Ticket email includes scannable QR images, quiet zones, Couple labels, and booking details
- **WHEN** Notification processes a `ticket_e_tickets` job containing single and Couple tickets
- **THEN** Notification generates one scannable PNG QR image with standard quiet zone per ticket attached inline (CID), renders HTML-escaped booking code, movie title, cinema name, room name, local showtime (`Asia/Ho_Chi_Minh`), seat labels (showing both physical seats on a single Couple ticket), and human-readable ticket identifiers, plus an equivalent plain-text fallback

#### Scenario: Account-security templates enforce origin and proof boundaries
- **WHEN** Notification processes `email_change_confirmation` (`current` or `proposed` mailbox), `password_reset`, or `credential_change_notice` (`email_changed`, `password_changed`, or `password_reset`)
- **THEN** `email_change_confirmation` and `password_reset` validate their fragment URLs against `APP_ORIGIN` (with `/reset-password` exact path and no query string for `password_reset`) and escape all dynamic values, `password_reset` states the expiry window in Vietnamese HTML and plain text and scrubs `payload_ciphertext` on terminal disposition, and `credential_change_notice` renders the event-specific Vietnamese security alert with localized timestamp and zero credential proofs
