# Design

## Context

See [proposal.md](proposal.md) for motivation and scope.

Current codebase state verified prior to design:
- `services/core/src/services/payment-disposition.js` exposes `writeTicketIntent(tx, { booking, selectionIds, requestId })` inside `settleSuccessfulPayment`, after locking `showtimes -> bookings -> seat_reservations -> showtime_seats`, verifying post-lock `clock_timestamp()`, consuming the hold, and marking seats `booked`. Neither `services/core/src/app.js` nor `services/core/src/server.js` wires a default implementation yet.
- `services/core/src/services/checkout.js` returns a static `tickets: { available: false, count: 0, emailStatus: "not_queued" }` snapshot on `BKG-04` and does not recompute `tickets` for confirmed bookings.
- `services/core/src/db/migrations/` has no `tickets` table yet, while `services/notification/src/db/migrations/202612170001_create_notification_tables.js` already created `notification_jobs` (with the 7-value `template_type` check constraint), `delivery_attempts`, and `notification_inbox_events`.
- `services/notification` currently mounts only `POST /api/v1/internal/notifications/jobs` (`S2S-06`) for `email_verification`, sets `booking_id: null`, lacks `GET /api/v1/internal/notifications/jobs/{deliveryId}` (`S2S-07`), and scrubs `payload_ciphertext` immediately on any terminal failure.
- `services/core/src/workers/outbox-worker.js` currently builds only `email_verification` request bodies.
- `apps/web/src/features/booking/payment-checkout.jsx` renders the `SCR-BKG-05` shell (`BookingResult`), and `apps/web/src/routes/router.jsx` reserves the `/bookings/:bookingId` slot (`bookingDetailRoute`) for `DEV-04-05`.

## Goals / Non-Goals

**Goals:**
- Fulfill `payment-result-reconciliation`'s `#43` transaction participant so confirmed bookings atomically persist unique tickets (`1 QR` per `SeatSelection`, including `1 QR` per Couple pair) and one encrypted `ticket_e_tickets` outbox intent (`AD-02`, `AD-04`, `DEC-07`).
- Deliver accurate `BKG-04` `TicketSummary` projections (`available`, `count`, `emailStatus`) via Core DB + bounded post-commit `S2S-07` lookups without holding DB locks across network I/O (`AD-01`, `AD-08`, `DEC-10`).
- Extend `packages/shared`, `services/core`, and `services/notification` to implement `S2S-06` multi-template intake, caller-scoped `S2S-07` status reads, scannable QR e-ticket & account-security emails, `DEC-10` retry/replay-retention rules, and `SEC-09` redaction while maintaining `#20` backward compatibility.
- Deliver `SCR-BKG-05` ticket/delivery status enhancements (preserving existing `DEV-04-03` result contracts and tests) and reusable `SCR-BKG-07` ticket/QR presentation components under the `250 KB` gzip initial JS bundle gate (`AD-09`, `AD-10`).

**Non-Goals:**
- Implementing unapproved notification payload contracts (`password_reset`, `operational_invitation`, `booking_lookup_otp`) before their API contracts are approved (`doc/api-design.md §§1, 10`).
- Implementing `/bookings/:bookingId` route ownership, booking-code/OTP lookup, whole-booking cancellation (`DEV-04-05`), or QR check-in (`UC-22`).
- Adding unapproved manual resend buttons, PDF/image download/export buttons, or browser-direct calls to Notification Service (`AD-01`).

## Decisions

### 1. Atomic Ticket Issuance & Opaque QR Identity in Core (`AD-02`, `AD-04`, `DEC-07`, `BR-46`)

- **Table & constraints (`services/core` migration):** Create `tickets` strictly following `doc/database-design.md §§2.5, 5.1`:
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT`
  - `showtime_id UUID NOT NULL REFERENCES showtimes(id) ON DELETE RESTRICT`
  - `seat_selection_id UUID NOT NULL REFERENCES seat_selections(id) ON DELETE RESTRICT`
  - `qr_token VARCHAR(128) NOT NULL`
  - `status VARCHAR(20) NOT NULL DEFAULT 'valid' CHECK (status IN ('valid','checked_in','cancelled'))`
  - `issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `cancelled_at TIMESTAMPTZ NULL`, `CHECK (status <> 'cancelled' OR cancelled_at IS NOT NULL)`
  - Constraints/indexes: `uq_tickets_qr UNIQUE (qr_token)`, `uq_tickets_selection UNIQUE (seat_selection_id)`, `idx_tickets_booking (booking_id)`, `idx_tickets_showtime (showtime_id)`.
- **Opaque QR token format:** Generate `qr_token` via `crypto.randomBytes(24).toString("base64url")` prefixed with `tkt_` (36 ASCII characters, 192 bits of CSPRNG entropy). It fits well under `VARCHAR(128)`, contains zero PII or predictable identifiers (`SEC-08`), produces low-density scannable QR codes (Version 3–4), and is protected against collision by `uq_tickets_qr`.
  - *Alternative considered:* Signed JWT or structured JSON in QR payload. Rejected because JWTs bloat QR density (harder to scan on phones/email), risk leaking claims, and are unnecessary when Core validates tickets authoritatively in `core_db` (`BR-46/47`).
- **Transactional `writeTicketIntent` (`services/core/src/services/ticket-issuance.js`):**
  - Invoked by `settleSuccessfulPayment(tx, ...)` while canonical locks (`showtimes -> bookings -> seat_reservations -> showtime_seats`) are already held (`Database Design §5.2`).
  - Loads ordered active `seat_selections` matching `selectionIds` along with their joined physical `seats.seat_label` values (1 label for Regular/VIP, 2 labels ordered by `(grid_y, grid_x, seat_label)` for Couple) and showtime/movie/cinema/room metadata. Validates `booking.contact_email` and non-empty `selectionIds` (failing fast triggers transaction rollback so confirmation never commits incomplete tickets).
  - Inserts one row per `seat_selection_id` using `ON CONFLICT (seat_selection_id) DO NOTHING RETURNING *`, then queries the booking's persisted tickets to ensure idempotent exact cardinality (`tickets.length === selectionIds.length`).
  - Checks for an existing `core_outbox_events` row with `{ aggregate_id: booking.id, event_type: "ticket_e_tickets.requested" }`; if absent, encrypts `{ recipientEmail, data: TicketEmail }` with `encryptOutboxSecret` (AAD `ticket_e_tickets.requested:${deliveryId}`) and inserts one `core_outbox_events` row (`target_service: "notification"`, `operation_id: deliveryId`, `payload: { templateType: "ticket_e_tickets", bookingId, userId, sendBefore: showtime.scheduledStart, encrypted }`).
- **Default wiring (`app.js` & `server.js`):** Create the default `writeTicketIntent = createTicketIntentWriter({ config })` inside `createApp` and `startServer` whenever callers do not inject an explicit override (preserving existing `#42` unit/integration tests that inject custom `ticketWriterFixture` or `failingWriter`).

### 2. Post-Commit `BKG-04` `TicketSummary` Projection & `S2S-07` Client (`AD-01`, `AD-08`, `DEC-10`)

- **Strict separation of DB transaction and S2S I/O (`Architecture §4.3`):**
  - Inside `checkout.js`'s `repeatable read` read-only transaction (for locked/confirmed bookings), query:
    1. `tickets` count for `booking_id` (`SELECT count(*)::int FROM tickets WHERE booking_id = ?`).
    2. Latest `core_outbox_events` row for `{ aggregate_id: booking_id, target_service: "notification", event_type: "ticket_e_tickets.requested" }` (`operation_id`, `status`).
  - Close the DB transaction first. Only when `booking.status === "confirmed"` (or tickets exist) and the outbox row has `status === "delivered"` and a `notificationClient` is configured, execute a single post-commit `S2S-07` `GET /api/v1/internal/notifications/jobs/{deliveryId}` call (`5s` timeout, fresh Ed25519 JWT with `scope: "notification:read"`, `X-API-Key`, `X-Request-Id`).
- **Deterministic `emailStatus` mapping:**
  - Booking `pending`/`expired` or no outbox row → `not_queued`.
  - Outbox `pending` or `processing` → `queued`.
  - Outbox `failed_terminal` → `failed`.
  - Outbox `delivered` + `S2S-07`:
    - `queued | processing | retrying` → `queued`
    - `sent` → `submitted`
    - `failed_terminal` → `failed`
    - Timeout, network error, `5xx`, `404`, or unconfigured client → `unknown`.
  - Any `S2S-07` error is caught and logged (redacted); `BKG-04` still returns `200 Booking` with authoritative `tickets.available = count > 0` and `tickets.count = count`.
  - *Alternative considered:* Polling Notification in a background worker and caching `email_status` in `core_db`. Rejected because `ARC-04` / `AD-08` designate Notification as the authoritative owner of delivery status and `API Design §7.1` specifies internal `S2S-07` status polling on demand (1 call per user read per `DEC-10`).

### 3. Shared Schemas (`packages/shared`), Multi-Template `S2S-06` & Caller-Scoped `S2S-07` (`AD-03`, `AD-04`, `AD-10`, `SEC-07`)

- **Shared contracts (`packages/shared`):**
  - Add `NOTIFICATION_READ_SCOPE: "notification:read"` and `TICKET_E_TICKETS_EVENT_TYPE: "ticket_e_tickets.requested"`, `EMAIL_CHANGE_CONFIRMATION_EVENT_TYPE: "email_change_confirmation.requested"`, `CREDENTIAL_CHANGE_NOTICE_EVENT_TYPE: "credential_change_notice.requested"` to `S2S_CONTRACTS`.
  - Create `packages/shared/src/schemas/notification.js` (re-exported from `schemas/index.js`) with:
    - `emailVerificationJobDataSchema` (unchanged from `#20`)
    - `ticketEmailItemSchema` (`{ ticketId: z.uuid(), seatLabels: z.array(z.string().trim().min(1).max(30)).min(1).max(2), qrPayload: z.string().min(1).max(128) }`)
    - `ticketEmailJobDataSchema` (`bookingId`, `bookingCode`, `movieTitle`, `cinemaName`, `roomName`, `scheduledStart`, `tickets.min(1)`)
    - `emailChangeConfirmationJobDataSchema` (`{ confirmationUrl: z.url(), mailbox: z.enum(["current", "proposed"]) }`)
    - `credentialChangeNoticeJobDataSchema` (`{ change: z.literal("email_changed"), changedAt: z.iso.datetime({ offset: true }) }`)
    - `createNotificationJobRequestSchema` as a `z.discriminatedUnion("templateType", [...])` covering the 4 approved `#22` templates (compatible with `@asteasolutions/zod-to-openapi` OpenAPI 3.1 generation).
    - `notificationJobStatusParamsSchema` (`{ deliveryId: z.uuid() }`) and `notificationJobStatusResponseSchema` (`{ deliveryId: z.uuid(), status: z.enum(["queued", "processing", "retrying", "sent", "failed_terminal"]), sentAt: z.iso.datetime({ offset: true }).nullable() }`).
- **Notification DB additive migration (`services/notification`):**
  - Add `sender_service VARCHAR(50) NOT NULL DEFAULT 'core-service'` (backfilled from `notification_inbox_events`), `replay_expires_at TIMESTAMPTZ NULL`, and `manual_retry_used_at TIMESTAMPTZ NULL` to `notification_jobs`, plus index `idx_notif_jobs_replay_cleanup (replay_expires_at) WHERE payload_ciphertext IS NOT NULL AND replay_expires_at IS NOT NULL` and index `idx_notif_jobs_sender_delivery (sender_service, delivery_id)`.
  - *Why `sender_service` on `notification_jobs`:* Makes `S2S-07` caller isolation (`WHERE delivery_id = ? AND sender_service = ?`) direct, indexed, and immune to join drift, while `notification_inbox_events` remains the authoritative intake deduplication log (`(sender_service, delivery_id)`).
- **`S2S-06` & `S2S-07` perimeter (`services/notification`):**
  - `POST /api/v1/internal/notifications/jobs`: `createS2sAuthMiddleware(config, { requiredScope: S2S_CONTRACTS.NOTIFICATION_WRITE_SCOPE })` + `Cache-Control: no-store` + JSON content type + Zod validation + template-specific URL validation (`APP_ORIGIN` + fragment check for `email_verification` on `/verify-email` and `email_change_confirmation` on `/account/email-change/confirm` or configured path without query string) + `booking_id` extraction (`body.data.bookingId` for `ticket_e_tickets`, else `null`).
  - `GET /api/v1/internal/notifications/jobs/:deliveryId`: `createS2sAuthMiddleware(config, { requiredScope: S2S_CONTRACTS.NOTIFICATION_READ_SCOPE })` + `Cache-Control: no-store` + UUID param validation (`422 VALIDATION_ERROR` on invalid UUID) + scoped repository lookup returning `404 RESOURCE_NOT_FOUND` for missing or foreign-sender jobs and allowlisted `{ deliveryId, status, sentAt }` on `200 OK`.
- **Core multi-template `outbox-worker.js`:**
  - Support both legacy `#20` `email_verification` outbox secret shape (`{ recipientEmail, fullName, verificationUrl }` + `payload.expiresInHours`) and the generalized encrypted shape (`{ recipientEmail, data }` + `payload.{ templateType, userId, sendBefore }`) so existing queued rows or tests continue working seamlessly alongside `ticket_e_tickets`, `email_change_confirmation`, and `credential_change_notice`.

### 4. Template Registry, Inline CID QR Emails, `DEC-10` Retention & `SEC-09` Redaction (`services/notification`)

- **Template registry (`services/notification/src/services/email-template.js`):**
  - Dispatch rendering by `templateType` through a map (`TEMPLATE_RENDERERS`) so future contracted templates (`password_reset`, `operational_invitation`, `booking_lookup_otp`) plug in without altering the worker or intake pipeline.
  - Use `qrcode` (`QRCode.toBuffer(ticket.qrPayload, { type: "png", margin: 4, width: 240, errorCorrectionLevel: "M" })`) to produce PNG buffers attached via `nodemailer` inline CID (`cid:ticket-qr-${index}@cinema.local`).
  - *Alternative considered:* Inline `<svg>` or `data:image/png;base64,...` in email HTML. Rejected because major webmail/desktop clients (Gmail, Outlook) strip inline SVG and block `data:` image URIs, whereas CID PNG attachments render reliably across SMTP clients and Mailpit.
  - Format showtimes in `Asia/Ho_Chi_Minh` using `@cinema-booking-system/shared` formatters (`DD/MM/YYYY`, 24-hour time), HTML-escape every dynamic field (`escapeHtml`), indicate Couple tickets explicitly when `seatLabels.length === 2` (*"Vé ghế đôi — 1 mã QR cho cả cặp ghế"*), and include plain-text fallback with booking code, showtime, seats, and ticket IDs.
- **DEC-10 retry & failed-ticket replay retention (`smtp-worker.js` & `notification-repository.js`):**
  - Keep `15s` SMTP timeout, `60s` claim lease, 4 attempts, `[30, 120, 300]` backoff, and deterministic `Message-ID` (`<notif-${deliveryId}@${domain}>`).
  - On `sent`: always set `payload_ciphertext = NULL`, `replay_expires_at = NULL`, `sent_at = clock_timestamp()`.
  - On `failed_terminal`:
    - For `ticket_e_tickets` when `db_now < send_before` and `manual_retry_used_at IS NULL`: preserve `payload_ciphertext` and set `replay_expires_at = LEAST(clock_timestamp() + INTERVAL '24 hours', send_before)` (`Architecture §5.4`).
    - For all other templates, or when `send_before <= db_now`, or after a manual retry fails: scrub `payload_ciphertext = NULL` and `replay_expires_at = NULL`.
  - Add a lightweight cleanup sweep on worker tick (`scrubExpiredReplayPayloads`) that clears `payload_ciphertext = NULL` whenever `status = 'failed_terminal' AND payload_ciphertext IS NOT NULL AND (replay_expires_at <= clock_timestamp() OR send_before <= clock_timestamp())`.
- **SEC-09 log & error redaction:**
  - Extend `LOGGER_REDACT_PATHS` in both `services/core/src/config/logger.js` and `services/notification/src/config/logger.js` with `qrPayload`, `qr_token`, `qrToken`, `bookingCode`, `booking_code`, `confirmationUrl`, `otp`, `resetUrl`, `invitationUrl`, `*.qrPayload`, `*.qr_token`, `*.qrToken`, `*.bookingCode`, `*.booking_code`, `*.confirmationUrl`, `*.otp`, `*.tickets`, `data.tickets`.
  - Extend `sanitizeSmtpErrorSummary` in `smtp-worker.js` to also strip `tkt_[A-Za-z0-9_-]+` tokens and Bearer/hex secrets alongside emails and URLs.

### 5. Frontend Ticket Presentation Components & `SCR-BKG-05` Integration (`apps/web`, `AD-01`, `AD-09`)

- **Module structure (`apps/web/src/features/tickets/`):**
  - `ticket-qr-code.jsx` (`TicketQrCode`): renders a crisp `<svg>` QR code (using lightweight `qrcode` SVG matrix/string generation, rendered cleanly via React SVG `<path>`/`<rect>` — zero `dangerouslySetInnerHTML`, zero inline scripts, compatible with strict CSP) with guaranteed 4-module white quiet zone, `role="img"` + Vietnamese `aria-label`, and visible monospace human-readable ticket reference below. When `invalidated` (`cancelled` or unauthorized), renders an invalidated/hidden placeholder instead of any QR graphic.
  - `ticket-delivery-status.jsx` (`TicketDeliveryStatus`): renders ticket availability, exact issued ticket count (`tickets.count`), email delivery label matching the established `SCR-BKG-05` Vietnamese vocabulary (`Chưa xếp hàng gửi`, `Đã xếp hàng gửi tới <email>`, `Máy chủ email đã tiếp nhận`, `Gửi email thất bại`, `Chưa xác minh được`), and an independent `BOOKING-05` reassurance callout when `emailStatus === "failed"` on a confirmed booking with issued tickets.
  - `electronic-ticket-card.jsx` (`ElectronicTicketCard`) & `electronic-ticket-section.jsx` (`ElectronicTicketSection`): accepts a strict, documented view-model prop contract for `DEV-04-05`'s `SCR-BKG-07` (`status: "loading" | "ready" | "error" | "unauthorized"`, `booking`, `tickets`, `emailStatus`, `onRetry`, `lookupHref`) covering:
    - Loading skeleton, empty state, error state with `>= 44×44 px` retry button, unauthorized/expired state (`BOOKING-13`) suppressing QR and linking to `/booking-lookup`.
    - Confirmed `valid` tickets (single Regular/VIP and Couple pairs labeled *"Ghế đôi • 1 mã QR cho cả cặp ghế"*), `checked_in` badge + admission timestamp, and `cancelled` (`BOOKING-08`) invalidation suppressing usable QR display.
    - Independent `BOOKING-05` banner when `emailStatus === "failed"` while keeping valid tickets visible; zero unapproved resend or export buttons.
    - Responsive layout across `1280px` (2-column ticket grid), `768px`, and `360px` (stacked single-column cards without horizontal overflow).
- **Bundle budget protection (`apps/web/scripts/check-bundle.js`):**
  - Keep `features/tickets/` imported only inside lazy route chunks (`/checkout/:bookingId/result` and future `/bookings/:bookingId`) — never imported from `router.jsx` or initial shell chunks — so the initial JS gzip stays well under `250 KB`.
- **`SCR-BKG-05` integration (`apps/web/src/features/booking/payment-checkout.jsx`):**
  - Integrate `TicketDeliveryStatus` into `BookingResult` while preserving all existing labels/contracts verified by `DEV-04-03` tests in `apps/web/tests/component/shells-and-guards.test.jsx`.
  - Extend `needsCheck` to include bounded recheck while a confirmed booking's `tickets.emailStatus` is `not_queued` or `queued` (sharing the existing 6-check ceiling, visibility check, offline guard, and `Retry-After` throttle) so customers see `Đã xếp hàng gửi` transition to `Máy chủ email đã tiếp nhận` automatically without manual reload.

## Risks / Trade-offs

- **[Risk] Default `writeTicketIntent` affects existing `#42` tests that expect `503` when `writeTicketIntent` is omitted or run without the `tickets` migration** → Mitigation: Run full `services/core` unit & integration suites after wiring; support explicit `writeTicketIntent: null` or injected failing writer in tests that specifically test missing/failing writer rollback, while real `createApp`/`startServer` provide the production writer by default.
- **[Risk] Adding `qrcode` to `apps/web` could inflate initial bundle size** → Mitigation: Import QR rendering strictly inside lazy-loaded ticket/checkout chunks and verify `pnpm --filter @cinema-booking-system/web build && pnpm --filter @cinema-booking-system/web check:bundle` (`<= 250 KB` gzip initial JS, 0 secrets).
- **[Risk] `BKG-04` calling `S2S-07` could slow down or break booking result reads during Notification outage** → Mitigation: Run `S2S-07` strictly post-commit outside any DB transaction, enforce a hard `5s` timeout (`DEC-10`), invoke at most once per `BKG-04` read when outbox is `delivered`, and degrade any error cleanly to `emailStatus: "unknown"`.
- **[Risk] Unapproved contracts for `password_reset`, `operational_invitation`, and `booking_lookup_otp` could cause rework for `DEV-03-01/02/03` and `DEV-04-05`** → Mitigation: Keep `notification_jobs` CHECK constraint, `NOTIFICATION_TEMPLATE_TYPES`, template registry, and shared URL-origin validators cleanly extensible so new templates add only a Zod schema variant and renderer entry once their contracts are approved.
- **[Risk] `S2S-07` scope check could leak existence across callers** → Mitigation: Filter by `(delivery_id, sender_service)` and return identical `404 RESOURCE_NOT_FOUND` for both unknown and foreign-sender deliveries; cover both in integration tests.

## Migration Plan

1. **Core migration (`services/core/src/db/migrations/`):** Add `tickets` table with constraints and indexes after `202612220004_payment_compensation_completed_at.js`. Rollback (`down`) drops `tickets` cleanly on empty test DBs (guarding populated rows only if required by project rollback checks; verify `migrate:latest` → `down` → `up` on disposable PostgreSQL).
2. **Notification migration (`services/notification/src/db/migrations/`):** Add additive columns (`sender_service`, `replay_expires_at`, `manual_retry_used_at`) and indexes to `notification_jobs`, backfilling `sender_service` from `notification_inbox_events` for any pre-existing jobs. Verify `migrate:latest` → `down` → `up` on disposable PostgreSQL.
3. **Deployment order (`doc/api-design.md §2`):** Deploy Notification Service (supporting new `S2S-06` templates and `S2S-07`) before enabling Core to emit `ticket_e_tickets` jobs and query `S2S-07`. Because `email_verification` intake remains backward-compatible and `BKG-04` degrades `S2S-07` failures to `unknown`, rolling updates remain safe.
4. **OpenAPI & Docker verification:** Regenerate `services/notification/openapi.yaml` and `services/core/openapi.yaml`, pass `check:openapi` (`redocly lint`), and verify `docker compose config --quiet` and startup migrations across `core` and `notification`.

## Verification

Mapping change scenarios to required test layers and QA gates (`doc/requirement.md §§5–7`, `doc/system-architecture.md §§7.1, 9.4, 10.3`):

| Behavior Area | Unit (`QA-01`, Vitest, ≥ 8 cases/module) | API Integration (`QA-02`, Supertest + isolated test DB + stub peers) | Component (`QA-03`, React Testing Library) | E2E (`QA-04/05`, Playwright on Compose + Mailpit) |
| --- | --- | --- | --- | --- |
| Core ticket issuance, QR opacity & Couple cardinality (`T-043-01`) | QR token format/entropy/uniqueness, Couple vs Regular/VIP cardinality, outbox payload encryption/AAD, `emailStatus` mapping | `S2S-05` & payment reconciliation confirmation creates exact tickets once (Regular/VIP/Couple), replays/duplicates create 0 extra tickets, late/wrong-amount creates 0 tickets, writer failure rolls back confirmation, `BKG-04` returns accurate `available`/`count`/`emailStatus` with stubbed `S2S-07` and no QR leak | — | Confirmed simulated checkout (including Couple seats) updates `SCR-BKG-05` with exact issued ticket count |
| Notification `S2S-06`, `S2S-07` & Core outbox relay (`T-043-02`) | Discriminated Zod schemas for 4 templates + `S2S-07` DTO, scope auth checks, URL origin/fragment validation, multi-template outbox body builder, logger redaction | `S2S-06` `202`/`400`/`401`/`403`/`409`/`422` across all 4 templates & `booking_id` persistence; `S2S-07` `200`/`400`/`401`/`403`/`404` (unknown + foreign sender) & response allowlist; Core outbox worker relay, retry, `Retry-After`, scrubbing | — | Core outbox → real Notification `S2S-06` → `S2S-07` progression verified live on Compose |
| Ticket & account-security emails, SMTP retry & `DEC-10` retention (`T-043-03`) | HTML escaping (`SEC-04`), QR PNG generation & CID mapping, localized `Asia/Ho_Chi_Minh` formatting, Couple labels, error classification/redaction, `replay_expires_at` math | SMTP worker sends `ticket_e_tickets` with inline QR CID & `email_change_confirmation` / `credential_change_notice`, retries transient errors with same `Message-ID` & ticket IDs, preserves `payload_ciphertext` until `min(24h, send_before)` on failed ticket email and scrubs after expiry/success without affecting Core tickets | — | Real Mailpit API verification that delivered email contains booking code, movie/showtime details, and inline QR PNG attachment |
| Ticket presentation components & `SCR-BKG-05` (`T-043-04`) | Ticket view-model / status formatting helpers if extracted | — | `TicketQrCode` (quiet zone, readable code, cancelled/unauthorized QR suppression), `TicketDeliveryStatus` (all 5 `emailStatus` + `BOOKING-05`), `ElectronicTicketSection` (loading, empty, error/retry, valid Regular/VIP/Couple, checked-in, cancelled, unauthorized, no resend/export), `SCR-BKG-05` `BookingResult` regression + recheck | `SCR-BKG-05` responsive states and email delivery progression on Compose; full `/bookings/:bookingId` route E2E is explicitly owned by `DEV-04-05` (omitted here because `DEV-04-05` owns the route & authorization API) |

- **Additional QA gates (`QA-06`, `QA-07`, `OPS-03`):**
  - Coverage `>= 60%` across lines, statements, branches, and functions for `services/core` and `services/notification`.
  - `lint`, `typecheck`, `check:openapi` (`redocly lint`), `apps/web` `build` + `check:bundle` (`<= 250 KB` gzip, 0 secrets), and `audit:ci`.
  - Service `README.md` updates for `services/core` and `services/notification` covering the new `tickets` table, `S2S-06` templates, and `S2S-07` endpoint.

## Open Questions

- **Deferred contract additions (does not block this change):** `password_reset`, `operational_invitation`, and `booking_lookup_otp` payload schemas remain to be approved with `DEV-03-01/02/03` and `DEV-04-05` under `doc/api-design.md §§1, 10`. Once approved, each plugs into the shared Zod discriminated union and `TEMPLATE_RENDERERS` registry without database schema changes.
- **Operator manual retry CLI:** This change persists the `DEC-10` replay retention metadata (`replay_expires_at`, `manual_retry_used_at`) and enforces bounded ciphertext retention/scrubbing; an operator-invoked manual retry CLI command can be layered on top if requested in operations review.
