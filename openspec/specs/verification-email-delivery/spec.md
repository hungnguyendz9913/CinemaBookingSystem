# verification-email-delivery Specification

## Purpose

Delivers verification emails asynchronously between Core and Notification Services using durable outbox/inbox guarantees, dual S2S cryptographic authentication, at-rest payload encryption/scrubbing, and bounded SMTP retries.

## Requirements

### Requirement: Core outbox relays verification jobs durably and supersedes stale pending jobs
Per `AD-04`, `DEC-10`, `BR-98`, `SEC-08`, `QAS-16`, `database-design.md §2.5`, and `system-architecture.md §5.4`, Core SHALL persist encrypted verification jobs in `core_outbox_events` (`email_verification.requested`) and cancel superseded `pending` jobs as `failed_terminal` (`last_error = 'superseded'`) with scrubbed payloads. Its worker SHALL lease jobs for 60s, retry up to 6 attempts before proof expiry, and scrub secrets on completion.

#### Scenario: Proof replacement cancels and scrubs prior pending outbox job
- **WHEN** a resend or re-registration replaces an unverified Customer's prior unused verification proof while its earlier outbox job is still `pending`
- **THEN** Core atomically marks the older `pending` outbox job `failed_terminal` with `last_error = 'superseded'` and scrubs sensitive fields from its `payload` so dead verification links are never dispatched

#### Scenario: Transient notification outage retries up to budget and scrubs on terminal outcome
- **WHEN** Notification returns `5xx`/`429` or times out (`5s`) during outbox relay
- **THEN** Core increments `attempts`, schedules exponential backoff up to 6 attempts while before proof `expires_at`, and stops and scrubs sensitive payload data once delivered, expired, or terminally failed (`400`/`401`/`403`/`409`)

### Requirement: Notification S2S intake enforces cryptographic authentication and idempotency
Per `SEC-07`, `AD-03`, `AD-04`, `ARC-04`, `QAS-11`, `QAS-19`, `database-design.md §4.2`, and `system-architecture.md §5.3`, `POST /api/v1/internal/notifications/jobs` SHALL validate `X-API-Key`, an `Ed25519` service JWT (`iss: core-service`, `aud: notification-service`, `scope: notification:write`, `exp - iat <= 60s`), and `X-Request-Id`, deduplicating atomically via `(sender_service, delivery_id)` in `notification_inbox_events`.

#### Scenario: Valid S2S delivery is queued and idempotent across retries
- **WHEN** Core calls `POST /api/v1/internal/notifications/jobs` with valid `X-API-Key`, valid `Ed25519` JWT, and `X-Request-Id` once or retries with identical `deliveryId` and payload
- **THEN** Notification returns `202 Accepted` (`{ deliveryId, status: "queued" }`) and creates exactly one logical `notification_jobs` record

#### Scenario: Invalid credentials, wrong audience/scope, or conflicting digest are rejected
- **WHEN** an internal call presents an invalid `X-API-Key`, expired/wrong-`aud` service JWT, missing `notification:write` scope, or reused `deliveryId` with a different payload digest
- **THEN** Notification returns `401` prior to inbox deduplication for invalid auth/signature/`aud`, `403` for missing scope, or `409 Conflict` for conflicting payload digest

### Requirement: Notification SMTP worker escapes templates, retries safely, and scrubs ciphertext
Per `SEC-04`, `SEC-08`, `DEC-10`, `QAS-16`, `database-design.md §4.2`, and `system-architecture.md §5.4`, Notification SHALL encrypt `payload_ciphertext` at rest, HTML-escape template data containing `<APP_ORIGIN>/verify-email#<token>`, dispatch over SMTP (`15s` timeout, max `4` attempts before `send_before`), log sanitized `delivery_attempts`, and scrub `payload_ciphertext` upon terminal state or expiry.

#### Scenario: Verification email escapes HTML and scrubs ciphertext after delivery
- **WHEN** Notification processes a queued `email_verification` job whose `fullName` contains HTML characters (e.g., `<script>`)
- **THEN** Notification sends an HTML-escaped verification email with `/verify-email#<token>` to SMTP, records the `accepted` attempt with `smtp_message_id`, marks the job `sent`, and sets `payload_ciphertext = NULL`

#### Scenario: Expired or permanently rejected job stops retrying and scrubs ciphertext
- **WHEN** SMTP returns a permanent rejection or `clock_timestamp() >= send_before` after transient failures
- **THEN** Notification marks the job `failed_terminal` without exceeding 4 attempts or `send_before` and clears `payload_ciphertext` while retaining `payload_digest` and `delivery_attempts`
