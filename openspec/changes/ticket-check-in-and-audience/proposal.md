# Proposal

## Why

Staff and Managers need a scoped operational view of showtime ticket holders and a safe, atomic, one-time QR ticket check-in workflow to fulfill `FR-17`, `UC-22`, and `UC-05` ([Issue #45](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/45)). Core already issues opaque ticket QR tokens and enforces cancellation serialization (`#43`, `#44`, `#46`), but lacks the `check_ins` persistence table, the `OPS-10`/`OPS-11` Core APIs, and the `SCR-OPS-04` admission interface.

## What Changes

- Extend `doc/api-design.md` (`§3`, `§5.7`, `§8`, `§11.11`) and review/approve the contract before endpoint or client implementation (`T-045-01`):
  - `OPS-10` (`GET /api/v1/operations/showtimes/{showtimeId}/audience`): Scoped, paginated, privacy-restricted audience list for `Staff` and `Manager` within their server-derived cinema cluster (`BR-43`–`BR-45`, `BR-92`, `SEC-03/08`), accessible outside the check-in time window (`UC-22`, `BP-08`).
  - `OPS-11` (`POST /api/v1/operations/showtimes/{showtimeId}/check-in`): Rate-limited, idempotent, atomic QR ticket admission for `Staff` and `Manager` within their assigned cluster (`BR-46`–`BR-50`, `BR-68`, `BR-71`, `G-08`, `TK-02`, `AD-02`).
- Add shared check-in error codes (`TICKET_INVALID`, `TICKET_WRONG_SHOWTIME`, `TICKET_ALREADY_CHECKED_IN`, `TICKET_CANCELLED`) and strict Zod request/response/query schemas in `packages/shared`.
- Add Core migration `202612260001_create_check_ins.js` (`check_ins` with `UNIQUE (ticket_id)` and `check_in_replays`) and deterministic demo booking/ticket seeds without colliding with existing E2E showtimes.
- Implement `OPS-10` and `OPS-11` in `services/core` with live session/cluster recheck (`BR-101`), canonical lock ordering (`showtimes → bookings → tickets`) compatible with `booking-cancellation.js`, dedicated check-in rate limiters (`429` + `Retry-After`), `Cache-Control: no-store`, zero QR/PII logging, and OpenAPI 3.1 parity (`T-045-02`, `T-045-03`).
- Deliver `SCR-OPS-04` (`/operations/showtimes/:showtimeId/check-in`) in `apps/web` in Vietnamese, responsive at `768px` and `1280px`, covering `ADMISSION-01`–`ADMISSION-11`, `OPERATIONS-01`, `COMMON-11`, and `COMMON-13`, with no undo control and safe timeout reconciliation (`T-045-04`).

## Capabilities

### New Capabilities

- `ticket-check-in`: Covers Staff/Manager cluster-scoped showtime audience inspection (`OPS-10`), atomic one-time QR ticket admission (`OPS-11`), duplicate/cancellation race serialization, timeout reconciliation, rate limiting, and the `SCR-OPS-04` operational check-in interface.

### Modified Capabilities

<!-- None. Existing operational showtime reads (OPS-01/03), booking cancellation (BKG-13, OPS-09), and customer/guest ticket views (BKG-12, SCR-BKG-07) retain their existing contracts. -->

## Impact

- **Core (`services/core`):** New `check_ins` and `check_in_replays` tables, demo ticket seeds, check-in repository/service/router, check-in rate-limiter configuration, and OpenAPI 3.1 spec registrations. Preserves `booking-cancellation.js` lock ordering and leaves `#46` (`OPS-08` `checkedInAt: null` on un-admitted/baseline bookings) untouched. Payment and Notification services require no changes (`System Architecture §2.3`, `§5.4`).
- **Shared (`packages/shared`):** New check-in error codes and Zod schemas.
- **Web (`apps/web`):** Replaces the `OpsCheckInRoute` placeholder with `features/check-in/` (`SCR-OPS-04`), reusing `OpsAdminShell`, `<RequireAuth allowedRoles={[ROLES.STAFF, ROLES.MANAGER]} />`, `ticket-formatters.js`, `showtimes/data.js`, `DataTable`, and `ApiErrorFeedback`.
- **Dependencies & Governance:** Builds on `#20`/`#25` (auth/cluster RBAC), `#21` (Compose/CI), `#22` (API design), `#36` (`OPS-01`/`OPS-03`), `#39` (live user assignments), `#43` (`tickets` table & QR issuance), `#44` (`booking-cancellation.js`), `#46` (`Admin` cancellation race), and `#48` (`ApiErrorFeedback`). Out of scope: Admin check-in/audience permission, Admin booking cancellation, general reporting (`UC-23`), check-in undo, and external scanner hardware procurement.
