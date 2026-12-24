# Proposal

## Why

Issue #42 (`DEV-04-03`) implemented simulated payment execution, reconciliation, and compensation, leaving the booking confirmation transaction wired to a placeholder `writeTicketIntent` seam and `BKG-04` returning a static unissued `tickets` summary. Meanwhile, Notification Service from #20 (PR #25) supports only `email_verification` intake with no delivery-status lookup. Issue #43 (`DEV-04-04`, parent epic #30) completes the authoritative booking-confirmation and post-payment ticket delivery loop (`FR-08`, `UC-13`, `BP-06`, `UF-06`) and extends Notification Service into the shared email delivery layer for approved account-security and booking workflows (`FR-10`, `FR-16`).

## What Changes

- **Core electronic ticket issuance (`T-043-01`):**
  - Add the `tickets` persistence schema (`core_db`) with strict uniqueness and integrity constraints (`UNIQUE(seat_selection_id)`, `UNIQUE(qr_token)`).
  - Supply the production `writeTicketIntent` participant inside Core's atomic confirmation transaction (`settleSuccessfulPayment`) so verified confirmation issues unique opaque QR tickets exactly once — enforcing **1 Ticket (1 QR)** per `SeatSelection`, including **1 QR per Couple pair** (`DEC-07`) — and durably records an encrypted `ticket_e_tickets` outbox job in the same transaction.
  - Project authoritative `tickets` summary (`available`, `count`, `emailStatus`) on `BKG-04` (`GET /api/v1/bookings/{bookingId}`) using Core ticket counts, Core outbox status, and bounded post-commit `S2S-07` lookups without exposing QR payloads on `BKG-04`.
- **Shared Notification Service & S2S contracts (`T-043-02`):**
  - Extend `packages/shared` contracts and Zod schemas with `notification:read`, discriminated multi-template `S2S-06` job envelopes, and `S2S-07` job-status schemas while keeping `#20` `email_verification` backward-compatible.
  - Extend `S2S-06` (`POST /api/v1/internal/notifications/jobs`) to accept the approved `#22` templates (`email_verification`, `ticket_e_tickets`, `email_change_confirmation`, `credential_change_notice`), persist `booking_id` and caller scope, and preserve durable `(sender_service, delivery_id)` idempotency.
  - Implement `S2S-07` (`GET /api/v1/internal/notifications/jobs/{deliveryId}`) with `SEC-07` authentication, `notification:read` scope enforcement, caller-scoped `404` isolation, and a minimal non-sensitive response (`deliveryId`, `status`, `sentAt`).
  - Generalize Core's notification outbox relay (`outbox-worker`) to deliver multi-template encrypted jobs and expand structured log/error redaction (`SEC-09`) across Core and Notification to cover QR payloads, booking codes, and confirmation proofs.
  - Keep the Notification template registry extensible for future `password_reset`, `operational_invitation`, and `booking_lookup_otp` contracts (`doc/api-design.md §1, §10`) without inventing unapproved schemas prior to contract review.
- **QR e-ticket email delivery & resilience (`T-043-03`):**
  - Render Vietnamese HTML-escaped (`SEC-04`) and plain-text email templates for `ticket_e_tickets` (with scannable inline CID PNG QR images preserving quiet zones and human-readable ticket identifiers), `email_change_confirmation` (`current` / `proposed` origin-validated fragment links), and `credential_change_notice` (no credential proof).
  - Preserve `DEC-10` SMTP retry/backoff (`15s` timeout, 4 attempts, `[30s, 120s, 300s]`, stable `Message-ID` and ticket identities) and apply the `DEC-10` bounded encrypted replay retention window (`min(24h, send_before)`) for terminal `ticket_e_tickets` failures while scrubbing secrets on completion/expiry.
  - Keep Core ticket validity completely independent of email delivery failure (`AD-08`, `BR-66`).
- **Reusable electronic ticket presentation & `SCR-BKG-05` integration (`T-043-04`):**
  - Enhance the ticket and email-delivery status presentation on `SCR-BKG-05` (`/checkout/:bookingId/result`) within the existing `DEV-04-03` result shell, surfacing issued ticket counts, independent email-failure reassurance (`BOOKING-05`), and bounded status recheck without exposing QR codes on the result screen.
  - Deliver reusable, responsive (`1280` / `768` / `360`), Vietnamese electronic-ticket UI components (`TicketQrCode`, `TicketDeliveryStatus`, `ElectronicTicketCard`, `ElectronicTicketSection`) for `DEV-04-05` to mount inside `SCR-BKG-07` (`/bookings/:bookingId`), covering loading, empty, error/recovery, unauthorized, valid, checked-in, cancelled (QR hidden/invalidated), Couple pair cardinality, and email-failure states.
- **Explicit non-changes / boundaries:**
  - Do not create a duplicate `/bookings/:bookingId` page (owned by `DEV-04-05`), booking-code/OTP lookup or cancellation flows (`UC-14/15`), QR check-in operations (`UC-22`), or unapproved resend/export features.

## Capabilities

### New Capabilities

- `electronic-ticket-issuance`: Authoritative Core ticket issuance and opaque QR token generation inside booking confirmation, Couple-seat 1-QR cardinality, durable `ticket_e_tickets` outbox intent, and authorized `BKG-04` `TicketSummary` projection.
- `shared-notification-service`: Multi-template `S2S-06` notification job intake, caller-scoped `S2S-07` delivery status lookup, generalized Core notification outbox relay, QR e-ticket and account-security email rendering, redacted diagnostics, and `DEC-10` SMTP retry/replay-retention behavior.
- `electronic-ticket-presentation`: `SCR-BKG-05` ticket and email-delivery status integration and reusable `SCR-BKG-07` electronic ticket and QR presentation components across all required UI and responsive states.

### Modified Capabilities

<!-- None: existing verification-email-delivery and payment-result-reconciliation requirements remain intact and backward-compatible; this change fulfills payment-result-reconciliation's #43 writer handoff and adds new capabilities alongside verification-email-delivery. -->

## Impact

- **Services & packages affected:**
  - `packages/shared`: S2S scope/event constants and Zod schemas for `S2S-06` and `S2S-07`.
  - `services/core`: `tickets` migration (and idempotent dev/test seed support where applicable), `ticket-issuance` service, `notification-client` (`S2S-07`), default `writeTicketIntent` wiring in `app.js`/`server.js`, `BKG-04` `TicketSummary` projection in `checkout.js`, multi-template `outbox-worker.js`, logger redaction, OpenAPI regeneration.
  - `services/notification`: additive `notification_jobs` migration (`sender_service`, DEC-10 replay metadata), `qrcode` dependency, `S2S-06` extension, new `S2S-07` route/controller/service/repository, template registry and QR CID email renderer, `smtp-worker` retention/scrubbing updates, logger/error redaction, OpenAPI regeneration (`services/notification/openapi.yaml`).
  - `apps/web`: lightweight QR rendering dependency (respecting the `250 KB` gzip initial bundle gate), reusable electronic ticket presentation components, and `SCR-BKG-05` ticket/delivery status enhancement in `payment-checkout.jsx`.
  - `e2e`: Compose end-to-end journey covering confirmed simulated payment → ticket issuance → `SCR-BKG-05` status → Mailpit QR e-ticket delivery.
- **Upstream traceability:** `FR-08`, `FR-10`, `FR-16`; `UC-03`, `UC-04`, `UC-12`, `UC-13`; `BP-06`; `UF-06`; `BR-29`, `BR-32`, `BR-33`, `BR-46`–`BR-50`, `BR-66`, `BR-80`, `BR-111`; `TK-01`–`TK-03`; `AD-01`–`AD-04`, `AD-08`, `AD-10`; `DEC-07`, `DEC-09`, `DEC-10`; `SEC-04`, `SEC-07`, `SEC-08`, `SEC-09`; `QA-01`–`QA-07`; `OPS-03`; API contracts `BKG-04`, `S2S-06`, `S2S-07` (`doc/api-design.md §§6.1–6.4, 7.1–7.2, 10, 11.6`); Database Design `§§2.5, 4.2, 5.1–5.2`; Screens `SCR-BKG-05`, `SCR-BKG-07` (`BOOKING-03/04/05/08/13`, `PAYMENT-07`).
- **Contract gaps documented for coordination:** `password_reset`, `operational_invitation`, and `booking_lookup_otp` remain separate unapproved contracts per `doc/api-design.md §1` and `§10`; their payload schemas are intentionally deferred until approved with `DEV-03-01/02/03` and `DEV-04-05`, while the shared template registry and S2S infrastructure are structured for clean extension. Similarly, authorized per-ticket QR retrieval for `SCR-BKG-07` stays owned by `DEV-04-05`; `electronic-ticket-presentation` exposes a strict component prop contract for immediate integration.
