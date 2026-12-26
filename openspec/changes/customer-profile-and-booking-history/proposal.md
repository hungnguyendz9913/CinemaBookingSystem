## Why

Authenticated Customers need to inspect and update their permitted profile fields (full name and optional phone), safely change their verified email address with dual-mailbox confirmation and full session revocation, and browse their own paginated booking history with filters and authorized detail links ([#37](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/37), parent epic [#29](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/29), `FR-10`, `UC-09`, `UF-02`, `BR-99`, `BR-109`, `BR-111`). The base branch already supports shared notification intake, status lookup and booking details. This change replaces the account placeholders and adds the account APIs and request storage.

## What Changes

- **Core database & seed:** Add `email_change_requests` migration with single-open-request uniqueness, proof-digest uniqueness, scrubbing constraints, 24-hour terminal metadata retention, and `bookings` user-history indexes (`doc/database-design.md` §§2.2, 5.1). Add an idempotent local/test demo booking seed for `customer@cinema.local` on completed historical showtimes without disturbing upcoming `on_sale` inventory.
- **Shared contracts and schemas:** Add BOOKING_STATUSES and ACC-01 through ACC-05 schemas. Reuse the notification contracts, status schema and notification:read scope from #43.
- **Notification service (S2S-06, S2S-07):** Reuse the shared intake and scoped status lookup, preserving the invitation and lookup OTP templates from #78 and #80. Enforce the SCR-ACC-01 confirmation path and proof fragment. Keep verification and electronic tickets compatible.
- **Core service (`ACC-01`..`ACC-05` & outbox):** Implement `GET /api/v1/account/profile`, `PATCH /api/v1/account/profile`, `GET /api/v1/account/bookings`, `POST /api/v1/account/email-changes`, and `POST /api/v1/account/email-changes/confirm` with `Cache-Control: no-store`, Customer-only RBAC, live `session_version` verification, atomic dual-mailbox confirmation, concurrent uniqueness conflict handling, full refresh-family and credential-proof revocation, outbox relay support for the two new templates, and secret/proof logger redaction. Regenerate Core OpenAPI 3.1.
- **Frontend (`SCR-ACC-01`, `SCR-ACC-02`):** Replace placeholders with real profile management, separate `Đổi email` request workflow, RAM-only fragment proof confirmation route `/account/confirm-email`, session termination/reauthentication UX (`AUTH-12`), and paginated/filtered owned booking history (`SCR-ACC-02`) respecting the `bookingDetailRoute` (`SCR-BKG-07`) boundary.

## Capabilities

### New Capabilities

- `customer-profile-and-email-change` — Customer profile reads/updates (`ACC-01`, `ACC-02`) and dual-mailbox email-change initiation/confirmation with session revocation (`ACC-04`, `ACC-05`, `SCR-ACC-01`).
- `customer-booking-history` — Customer-owned paginated/filtered booking history API (`ACC-03`) and responsive UI (`SCR-ACC-02`) with `SCR-BKG-07` handoff boundary.
- `notification-account-delivery` — Notification S2S template expansion (`email_change_confirmation`, `credential_change_notice`) on `S2S-06` and sender-scoped status lookup (`S2S-07`).

### Modified Capabilities

- None (existing `email_verification` intake, `#20` auth routes, and `BKG-04` checkout projection remain backward-compatible).

## Impact

- Affected workspaces: `packages/shared`, `services/core`, `services/notification`, `apps/web`, and `e2e`.
- Preserves strict three-service database isolation (`AD-03`) and Core-mediated browser communication (`AD-01`).
- Out of scope per #37: new registration/login foundation (#20), password change/recovery (`DEV-03-02` #38), user administration (`DEV-03-03` #39), Google sign-in/linking (`DEV-03-04` #75), and booking detail/ticket/cancellation screens (`DEV-04-05` #44, `DEV-04-04` #43).
- Visual alignment note (`doc/ui-prototype.md` §7): Figma `SCR-ACC-01` (node `10-15067`) predates `DEC-03` (optional phone) and `DEC-09` (email-change workflow); Figma `SCR-ACC-02` (node `10-15102`) includes booking-code search/column that is absent from the team-confirmed `ACC-03` contract in `doc/api-design.md` §4.2 (`status`, `dateFrom`, `dateTo`, no `bookingCode` in `BookingHistoryItem`). Implementation follows the approved `doc/api-design.md` contract and records both visual deltas explicitly.
