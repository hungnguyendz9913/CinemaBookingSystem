# Design

## Context

See [proposal.md](proposal.md) for motivation and [spec.md](specs/ticket-check-in/spec.md) for observable requirements. On `main`, Core already provides:
- `tickets` (`202612240001_create_tickets.js`) with unique `qr_token`, `seat_selection_id`, `status IN ('valid', 'checked_in', 'cancelled')`, and `loadSelectionSeatGroups` (`services/core/src/services/ticket-issuance.js`).
- `booking-cancellation.js` (`cancelBooking` / `cancelLockedBooking`) and `payment-reconciliation.js` (`lockPaymentBooking`), which lock `showtimes` (`FOR UPDATE`) → `bookings` (`FOR UPDATE`) → `showtime_seats` (`FOR UPDATE`) → `tickets` (`FOR UPDATE`) and reject both self-service and Admin cancellations if any ticket has `status === "checked_in"`.
- Operational showtimes (`OPS-01`/`OPS-03` in `routes/showtimes.js`), cluster scoping (`scopeToCinema`, `assertClusterAccess`), `maskName`/`maskEmail` (`booking-detail.js`), `LOGGER_REDACT_PATHS` (`config/logger.js` already redacting `qrPayload`, `qr_token`, `qrToken`, `tickets`), and `OpsCheckInRoute` placeholder in `apps/web/src/routes/chunks/ops-routes.jsx` wrapped by `<RequireAuth allowedRoles={[ROLES.STAFF, ROLES.MANAGER]} />`.

No `check_ins` table, replay table, `OPS-10`/`OPS-11` routes, or `SCR-OPS-04` feature components exist yet.

## Goals / Non-Goals

**Goals:**
- Deliver Core-owned `OPS-10` and `OPS-11` endpoints conforming to `doc/api-design.md` `§5.7` (`AD-01`, `AD-02`, `AD-07`).
- Guarantee deadlock-free serialization between concurrent QR check-ins and self-service/Admin cancellations via canonical lock ordering.
- Support safe timeout reconciliation (`ADMISSION-10`) via durable `check_in_replays` without allowing a fresh scan of an already-admitted ticket to succeed.
- Deliver responsive, accessible Vietnamese `SCR-OPS-04` reusing existing Core/Web primitives without leaking QR tokens or unmasked PII.

**Non-Goals:**
- Granting `Admin` check-in or dedicated audience-list permissions (`BR-43`–`BR-45`).
- Changing `#46`'s `OPS-08` (`operational-booking-management`) contract or backfilling `checkedInAt` there (`#46` remains untouched).
- Modifying Payment or Notification services (check-in is local to Core under `AD-02` and `System Architecture §5.4`).
- Providing check-in undo, booking cancellation from `SCR-OPS-04`, or hardware scanner drivers.

## Decisions

### 1. API Contract (`doc/api-design.md §5.7`)
- **`OPS-10` (`GET /api/v1/operations/showtimes/{showtimeId}/audience`)**:
  - `Staff` or `Manager` only (`authorize(ROLES.STAFF, ROLES.MANAGER)`, `scopeToCinema()`). `Admin` and `Customer` receive `403 AUTH_FORBIDDEN`. Missing or out-of-cluster `showtimeId` returns `404 RESOURCE_NOT_FOUND` (`BR-92`, `SEC-03`).
  - Query: `page` (default `1`), `pageSize` (default `20`, max `100`), optional `status` (`valid | checked_in | cancelled`), optional `q` (trimmed `1–100` chars matching seat label, masked contact, or ticket ID).
  - Returns `200 Page<AudienceTicket>` with `Cache-Control: no-store`, sorted deterministically by `tickets.issued_at ASC, tickets.id ASC`:
    - `AudienceTicket = { ticketId, bookingId, seatLabels: string[], seatType: enum(regular, vip, couple), status: enum(valid, checked_in, cancelled), maskedName: Nullable<string>, maskedEmail: Nullable<string>, issuedAt: Instant, checkedInAt: Nullable<Instant>, checkedInBy: Nullable<{ id: Id, fullName: string }> }`.
  - Explicitly omits `qrToken`/`qrPayload` and unmasked contact fields. Does not restrict by `scheduledStart` cutoff or showtime status (`UC-22`, `BP-08`).
- **`OPS-11` (`POST /api/v1/operations/showtimes/{showtimeId}/check-in`)**:
  - `Staff` or `Manager` only, `Content-Type: application/json`, required `Idempotency-Key` (`seatMapIdempotencyKeySchema`: `^[A-Za-z0-9_-]{16,128}$`), strict body `{ qrPayload: string }` (`trim().min(1).max(128)`).
  - Returns `200 CheckInResult` (`{ ticketId, bookingId, showtimeId, seatLabels, seatType, status: "checked_in", checkedInAt, checkedInBy: { id, fullName }, replayed: boolean }`) with `Cache-Control: no-store`.
  - Domain rejections:
    - `422 TICKET_INVALID`: unknown `qrPayload` (zero leaked data).
    - `409 TICKET_WRONG_SHOWTIME`: ticket belongs to a different showtime (zero alternate showtime/cluster data leaked).
    - `409 TICKET_ALREADY_CHECKED_IN`: ticket already admitted (`ErrorEnvelope` with optional `details` entries `{ field: "checkedInAt", message }`, `{ field: "checkedInBy", message }`, and `{ field: "seatLabels", message }` from the recorded `check_ins` row).
    - `409 TICKET_CANCELLED`: ticket is `cancelled` or booking is not `confirmed`.
    - `409 SHOWTIME_CLOSED`: showtime is not `on_sale` or `clock_timestamp() >= scheduled_start`.
    - `409 IDEMPOTENCY_CONFLICT`: same `Idempotency-Key` reused with a different `qrPayload`.
  - **Alternative considered:** Reusing generic `409 CONFLICT` for all check-in failures. Rejected because `SCR-OPS-04` (`ADMISSION-05`–`ADMISSION-09`) must distinguish invalid QR, wrong showtime, duplicate scan, cancelled ticket, and cutoff clearly for operators without fragile message-string matching.

### 2. Database Schema & Migration (`202612260001_create_check_ins.js`)
- Follow `database-design.md §2.5` and `202612250001_create_booking_cancellation_replays.js`:
  - `check_ins`: `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `ticket_id UUID NOT NULL REFERENCES tickets(id) ON DELETE RESTRICT`, `showtime_id UUID NOT NULL REFERENCES showtimes(id) ON DELETE RESTRICT`, `checked_in_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT`, `checked_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `CONSTRAINT uq_check_ins_ticket UNIQUE (ticket_id)`, indexes `(showtime_id, checked_in_at)` and `(checked_in_by)`.
  - `check_in_replays`: `(showtime_id, principal, key)` composite PK (`key VARCHAR(128) COLLATE "C" NOT NULL`), `request_digest VARCHAR(64) NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$')`, `response_status INTEGER NOT NULL`, `response_body JSONB NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()`.
  - `down()` acquires `LOCK TABLE ... IN ACCESS EXCLUSIVE MODE` on both tables and refuses rollback if either table contains rows, preserving `rollBackThrough` test compatibility on empty tables.
- **Seeds (`01_roles_and_demo_users.js`, `04_demo_bookings_and_tickets.js`):**
  - Add Cluster 2 operational accounts (`staff.td@cinema.local`, `manager.td@cinema.local` on `DEMO_CLUSTERS[1]`) while keeping existing `STAFF.Q1` assertions in `admin-users.test.js` and `migrations-and-seed.test.js` valid.
  - Seed deterministic confirmed Regular, VIP, Couple, and cancelled tickets on a dedicated non-`DEMO_SHOWTIME_IDS[1]` showtime (e.g., `DEMO_SHOWTIME_IDS[2]` / `DEMO_SHOWTIME_IDS[8]`) so existing `public-discovery.spec.js` and `public-share.spec.js` seat assertions on `DEMO_SHOWTIME_IDS[1]` remain untouched.

### 3. Concurrency, Lock Ordering & Replay Semantics (`AD-02`, `G-08`)
- Inside `db.transaction(async (tx) => { ... })`:
  1. Recheck live operational account (`users` `forShare()`: `role_code IN ('staff', 'manager')`, `session_version`, `is_locked = false`, `email_verified_at IS NOT NULL`, `cinema_cluster_id === req.auth.cinemaClusterId`; `BR-101`, matching `booking-cancellation.js`).
  2. Lock the selected `showtimes` row first (`FOR UPDATE`), joined with `screening_rooms`, verifying `cinema_cluster_id === req.auth.cinemaClusterId` (`404` otherwise).
  3. Check `check_in_replays` for `(showtime_id, principal, key)` where `principal = "${role}:${userId}"`:
     - If found and `request_digest !== sha256Hex(JSON.stringify({ qrPayload }))` → throw `409 IDEMPOTENCY_CONFLICT`.
     - If found and `request_digest === digest` → return stored `response_body` with `replayed: true`.
  4. Look up `tickets` by `qr_token` (unlocked):
     - If missing → `422 TICKET_INVALID`.
     - If `ticket.showtime_id !== showtimeId` → `409 TICKET_WRONG_SHOWTIME` (never locks foreign showtime/booking rows; never leaks foreign showtime/cluster data).
  5. Lock parent `bookings` row (`FOR UPDATE`), then lock `tickets` row (`FOR UPDATE`). This strictly follows `showtimes → bookings → tickets`, matching `booking-cancellation.js` (`lockPaymentBooking` locks `showtimes` then `bookings`, then `cancelLockedBooking` locks `showtime_seats` then `tickets`) and `lockedCheckIn` in `booking-tickets-summary.test.js`—eliminating deadlocks.
  6. Re-evaluate `showtimes.status === 'on_sale'` and `clock_timestamp() < showtimes.scheduled_start` inside the transaction (`409 SHOWTIME_CLOSED` if false).
  7. Check `booking.status === 'confirmed'` and `ticket.status !== 'cancelled'` (`409 TICKET_CANCELLED` if false).
  8. Check `ticket.status === 'valid'`. If `'checked_in'`, query `check_ins` + `users` and throw `409 TICKET_ALREADY_CHECKED_IN`.
  9. Atomically update `tickets` (`status = 'checked_in'`) where `id = ticket.id AND status = 'valid'`, insert into `check_ins`, insert into `check_in_replays`, and return `200`.
- **Alternative considered:** Relying solely on `UNIQUE (ticket_id)` error catching without locking `showtimes → bookings → tickets`. Rejected because catching unique violations does not serialize against `cancelLockedBooking` or enforce `clock_timestamp() < scheduled_start` after lock acquisition (`AD-02`, `BR-80`).

### 4. Rate Limiting & Privacy (`BR-71`, `SEC-06`, `SEC-08`, `SEC-09`)
- Add `RATE_LIMIT_CHECKIN_IP_MAX` and `RATE_LIMIT_CHECKIN_USER_MAX` to `services/core/src/config/env.js` and `.env.example`, and register `checkInIpLimiter` and `checkInUserLimiter` in `middlewares/rate-limit.js`.
- Apply `Cache-Control: no-store` on all `OPS-10` and `OPS-11` responses.
- Redact `qrPayload` and `qr_token` in logs (already covered by `LOGGER_REDACT_PATHS` in `config/logger.js`; verified by unit/integration checks) and avoid putting QR tokens in URLs or Web Storage.

### 5. Frontend `SCR-OPS-04` Architecture (`apps/web`)
- Add `apps/web/src/features/check-in/` with:
  - `admission-state.js`: Pure reducer/state machine for `ADMISSION-01` through `ADMISSION-11` tracking active input, submission lock (`ADMISSION-03`), current outcome banner/card, and pending `{ idempotencyKey, qrPayload }` for `ADMISSION-10` timeout reconciliation.
  - `api.js`: TanStack Query hook for `OPS-10` scoped by `["check-in-audience", user?.id, user?.role, user?.cinemaClusterId, showtimeId, filters]` and mutation for `OPS-11` sending `Idempotency-Key`.
  - `check-in-page.jsx`, `admission-result-panel.jsx`, `audience-table.jsx`: Reuses `useShowtimeQuery`, `LoadingOrError`, `DataTable`, `Pagination`, `Badge`, `EmptyState`, `Skeleton`, `ApiErrorFeedback`, and `formatTicketSeatPresentation` / `getTicketStatusMeta` (`features/tickets/ticket-formatters.js`).
- Replace `OpsCheckInRoute` placeholder in `apps/web/src/routes/chunks/ops-routes.jsx`, preserving `<RequireAuth allowedRoles={[ROLES.STAFF, ROLES.MANAGER]} />` in `router.jsx`.

## Risks / Trade-offs

- **Audience table N+1 queries on seat labels (`PERF-01`)** → Batch-load `seat_selection_items` + `seats` for all `seat_selection_id`s in the page via `loadSelectionSeatGroups` (or grouped SQL query) and verify with `EXPLAIN ANALYZE`.
- **Timeout leaving operator unsure if admission succeeded (`ADMISSION-10`)** → Preserve pending `Idempotency-Key` and `qrPayload` in reducer state and provide an explicit reconciliation action ("Kiểm tra lại trạng thái") that replays `OPS-11` with the same key or refreshes the audience list, never creating a duplicate check-in.
- **Seed collisions with existing E2E / integration suites** → Seed new tickets only on dedicated non-`DEMO_SHOWTIME_IDS[1]` showtimes and verify `migrations-and-seed.test.js`, `demo-seeds.test.js`, and existing Playwright specs stay green.

## Migration Plan

1. Extend and approve `doc/api-design.md` (`§3`, `§5.7`, `§8`, `§11.11`) alongside this OpenSpec change (`T-045-01`).
2. Add shared contracts/schemas, forward migration `202612260001_create_check_ins.js`, and idempotent seeds.
3. Implement `OPS-10` and `OPS-11` in Core and regenerate/validate `services/core/openapi.yaml`.
4. Implement `SCR-OPS-04` in `apps/web` and verify bundle size (`<= 250 KB` gzip).
5. Run full unit, integration, RTL component, Compose E2E, and CI checks.

## Verification

| Scenarios | Applicable test layers |
| --- | --- |
| Shared check-in schemas & error codes | Vitest unit (`packages/shared/tests/unit/check-in-schemas.test.js`, `>= 8` cases). |
| Migration, constraints & seeds | Core Vitest integration (`check-in-migration.test.js`, `migrations-and-seed.test.js`, `demo-seeds.test.js`) against isolated Postgres. |
| Scoped audience list (`OPS-10`) & privacy DTO | Core Vitest unit (`>= 8` cases) + Supertest integration with isolated Postgres (`check-in-audience.test.js`). |
| Atomic QR check-in, races, replay & rate limit (`OPS-11`) | Core Vitest unit (`>= 8` cases + OpenAPI schema parity) + Supertest integration (`check-in.test.js`, `booking-tickets-summary.test.js`) with concurrent `Promise.all` Postgres connections. |
| `SCR-OPS-04` state machine & UI (`ADMISSION-01`–`11`) | Web Vitest unit (`admission-state.test.js`, `>= 10` cases) + RTL component (`check-in-page.test.jsx`) + `shells-and-guards.test.jsx` / `system-feedback.test.jsx` regressions. |
| End-to-end `UC-22` / `UC-05` & responsive UI | Playwright on Docker Compose (`e2e/tests/check-in.spec.js`) covering `768px`/`1280px`, roles, cross-cluster `404`, Couple check-in, duplicate/error scans, and empty Web Storage. |
| Omitted layers | Payment and Notification test surfaces are omitted because QR check-in and audience lists are self-contained in Core (`System Architecture §5.4`) and issue no payment or email events; existing Payment/Notification CI suites remain unchanged. |
