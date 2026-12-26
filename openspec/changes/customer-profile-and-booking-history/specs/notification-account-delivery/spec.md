## ADDED Requirements

### Requirement: Account email-change notification templates (`S2S-06`)
Notification Service SHALL use `POST /api/v1/internal/notifications/jobs` (scope `notification:write`) to accept `email_change_confirmation` and `credential_change_notice` while preserving full backward compatibility with `operational_invitation`, `booking_lookup_otp`, `ticket_e_tickets` and `email_verification` (`BR-111`, `SEC-04`, `SEC-07`, `SEC-08`, `doc/api-design.md` §§7.1–7.2).

#### Scenario: Enqueue and dispatch email-change confirmation
- **WHEN** Core submits `S2S-06` with `templateType: "email_change_confirmation"` and `data: { confirmationUrl, mailbox }` (`current` or `proposed`)
- **THEN** Notification validates that `confirmationUrl` matches configured `APP_ORIGIN`, path `/account/confirm-email`, no query parameters, and a non-empty `#proof=` fragment (`422 VALIDATION_ERROR` otherwise), encrypts the payload at rest, deduplicates by `(sender_service, delivery_id)` (`409 CONFLICT` on digest mismatch), returns `202 { deliveryId, status: "queued" }` with `Cache-Control: no-store`, and dispatches an HTML-escaped Vietnamese confirmation email via SMTP while scrubbing ciphertext upon terminal outcome.

#### Scenario: Enqueue and dispatch credential-change notice
- **WHEN** Core submits `S2S-06` with `templateType: "credential_change_notice"` and `data: { change: "email_changed", changedAt }`
- **THEN** Notification accepts, encrypts, deduplicates, and dispatches an HTML-escaped Vietnamese alert email containing no credential proof and formatted in `Asia/Ho_Chi_Minh`.

### Requirement: Sender-scoped notification job status lookup (`S2S-07`)
Notification Service SHALL expose `GET /api/v1/internal/notifications/jobs/:deliveryId` requiring dual-factor S2S authentication with scope `notification:read` (`doc/api-design.md` §§7.1, 11.6).

#### Scenario: Query owned vs foreign notification delivery status
- **WHEN** an authenticated service with `notification:read` requests `GET /api/v1/internal/notifications/jobs/:deliveryId`
- **THEN** Notification returns `200 { deliveryId, status, sentAt }` with `Cache-Control: no-store` only if `deliveryId` belongs to the authenticated `sender_service`, omitting recipient email, proofs, QR, and SMTP details.
- **AND** unknown IDs or deliveries belonging to another sender return `404 RESOURCE_NOT_FOUND`, missing `notification:read` scope returns `403 AUTH_FORBIDDEN`, and malformed UUIDs return `422 VALIDATION_ERROR`.
