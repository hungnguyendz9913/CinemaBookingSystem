# Design

## Context

See [proposal.md](proposal.md) for scope and the [spec delta](specs/operational-booking-management/spec.md) for behavior. The implementation base is `16f4e8e` (merged #44 and #39). API design §6.6 and the shared cancellation service are available. The existing Operations booking route is a placeholder. Core already has booking audit/refund columns and the #44 replay store.

## Goals / Non-Goals

- Deliver Core-owned Operations read models and a small Admin adapter over the existing cancellation transaction.
- Keep the self-service authority and ticket-disclosure contracts intact. Payment remains responsible for refund execution. New customer-facing notifications and provider changes are outside the design.

## Decisions

### Operational booking contract

The implementation follows `doc/api-design.md` §5.6. Use the common v1 conventions, `ErrorEnvelope`, UUIDs, UTC timestamps, safe integer VND, bearer authorization and `Cache-Control: no-store`.

| ID | Core operation under `/api/v1` | Request | Success |
| --- | --- | --- | --- |
| `OPS-07` | `POST /operations/bookings/search` | Admin or Manager. Strict JSON `OpsBookingSearch`. Read-only search whose explicit body carries the optional booking code. | `200 Page<OpsBookingSummary>` |
| `OPS-08` | `GET /operations/bookings/{bookingId}` | Admin or Manager. UUID path, no body or filters. | `200 OpsBookingDetail` |
| `OPS-09` | `POST /operations/bookings/{bookingId}/cancel` | Admin. UUID path, §2.1 `Idempotency-Key`, strict JSON `{reason: string}`. | `200 BookingCancellation` after commit or authorized replay, with the shape from the #44 supplement |

```text
OpsBookingSearch = {page?: integer, pageSize?: integer, bookingCode?: string,
                    showtimeId?: Id, status?: BookingStatus, cinemaClusterId?: Id}
OpsBookingSummary = {bookingId: Id, bookingCode: string, status: BookingStatus,
                     showtime: OpsShowtime, totalVnd: VND,
                     maskedName: Nullable<string>, maskedEmail: Nullable<string>,
                     refundStatus: RefundStatus}
OpsBookingDetail = OpsBookingSummary + {
  seats: {seatLabels: string[], seatType: enum(regular, vip, couple), amountVnd: VND}[],
  concessions: {name: string, quantity: integer, unitPriceVnd: VND}[],
  tickets: {ticketId: Id, seatLabels: string[], seatType: enum(regular, vip, couple),
            status: enum(valid, checked_in, cancelled), checkedInAt: Nullable<Instant>}[],
  cancellation?: CancellationEligibility, cancelledAt: Nullable<Instant>
}
```

Use existing `OpsShowtime`, `BookingStatus`, `RefundStatus` and `CancellationEligibility` from API design §§5.4, 6.1 and the #44 supplement. Only Admin detail includes `cancellation`. Build seat, concession, admission and amount fields from the stored showtime and booking records, retaining locked snapshots for confirmed and cancelled bookings. Missing contact values return null. Ticket status is authoritative for admission. The integrated base has no check-in timestamp storage, so `checkedInAt` is null until the check-in capability provides a recorded timestamp. Keep the cancellation actor and reason in the audit record. The operation DTOs include neither value and have no raw contact, QR, OTP, payment identifiers or provider data.

- `OPS-07` matches the trimmed booking code exactly using the #44 1–32 ASCII letter, digit or hyphen validation. Apply the other optional filters conjunctively. `cinemaClusterId` is Admin-only. Scope the row query and total to the Manager's server-derived cluster and page in `created_at DESC, id DESC` order. Page defaults to 1 and size to 20, capped at 100. Unknown fields, unknown enum values and malformed filter values return `422`. A valid filter that matches no rows returns an empty page. A Manager supplying `cinemaClusterId` receives `403`, matching the existing showtime query guard.
- `OPS-08` resolves the booking inside the authorized scope through the booking's showtime. Missing and out-of-scope IDs return the same `404`. This endpoint uses a separate read model because `BKG-04` and `BKG-12` carry checkout or self-service grants and fields.
- `OPS-09` trims the reason to 1–255 characters and rejects missing, blank or overlong values and unknown fields with `422`. The UI confirmation submits this command. For blocked writes return `409 SHOWTIME_CLOSED` at the time/lifecycle boundary and `409 CONFLICT` for the ineligible booking, payment or admission state. An already-cancelled booking with a valid cancellation snapshot follows the existing #44 behavior and returns the current result without another effect. Return `422` for invalid UUIDs, `400 BAD_REQUEST` for malformed JSON or an invalid or missing command key, `401 AUTH_UNAUTHORIZED` for invalid credentials, `403 AUTH_FORBIDDEN` for disallowed roles, and `404 RESOURCE_NOT_FOUND` for a missing target. Honor common payload, rate and error conventions in §§2–2.1.
- The approved §2 default gives reads no body. For this search, use the approved POST-search exception, following the precedent of the #44 booking-code lookup. A GET list with the code in query parameters would put private lookup material in URLs under `BR-103` and Architecture §6.3. Search has no side effects, needs no idempotency key, and redacts the code from request and response logging. Keep safe filters in route search params and the booking code in session-scoped in-memory UI state that survives list/detail navigation. Clear it on sign-out, role change or cluster change.

### Transaction and refund

Use current Core auth middleware and the #44 cancellation transaction boundary (`AD-01/02/03/04/07/08`, Architecture §§5.4, 6.3, 8.4, 11). The Admin adapter authorizes the current role before resource lookup or replay and supplies the authenticated actor and trimmed reason to `cancelLockedBooking` as `source: admin`. Reuse the existing locking order and transaction-time authorization safeguards. Keep the hints advisory and recheck them under the shared transaction using database time. Keep the same protection against checkout, check-in and concurrent cancellation. Extending the self-service browser route would mix Admin authority with owner and OTP grants, so the adapter has its own API route and shares the domain operation.

Reuse the #44 replay store with an Admin principal namespace, booking ID, key and canonical normalized-reason digest. Bind a successful intent in the same transaction. Same key and changed payload returns `409 IDEMPOTENCY_CONFLICT`. A still-running identical call may wait or return `409 OPERATION_PENDING` with `Retry-After`. Keep existing financial retention under `DEC-10` and resolve a valid repeat from current committed state. Keep the first actor, reason and cancellation timestamp across replays.

Reuse the `payment_compensation.required` outbox intent, `S2S-03` dispatch and `S2S-04` reconciliation for `kind: refund`, `reason: user_cancellation`. The transport reason is the existing enum. The Admin's free text stays in Core. Correlate authenticated `payment_compensation_result` via `S2S-05` with the exact booking, confirming payment and compensation operation. Shared reconciliation keeps `required` until completion is verified and preserves terminal `completed` against stale or duplicate results. Dispatch and seat availability publication follow the shared post-commit path. This requires no new Notification template, Payment command or event enum.

### Operations interaction

Use `OpsAdminShell`, the existing Manager/Admin route guard, and the shared list, pagination, dialog, skeleton, feedback and form primitives. Reuse `OPS-01` for authorized showtime choices and `ADM-01` for Admin cluster choices, including records needed for historical filters. Use server amounts and Vietnamese status text. The [Manager list](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=10-19488), [Manager detail](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=10-19616), [Admin list](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=10-22058) and [Admin detail](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=10-22202) establish the layout and filter set. The Admin frame shows an unmasked contact example and predates the cancellation addition. Follow the privacy-limited projection and approved cancellation interaction in `SCR-OPS-06`, `BR-93`, `ui-prototype.md` §7, `ui-traceability.md` §6 and `wireframes.md`'s Operations note.

Support detail refetch after a conflict or an uncertain response, refresh the cached list after cancellation, and clear stale private data when scope is lost. Show `Đã hủy` independently of `Đang hoàn tiền` or `Đã hoàn tiền`. Use labelled inputs, focus recovery and responsive list/detail at 768 and 1280 px, with a compact-layout check at 360 px (Design System §§6–10 and UI States §§13–14).

## Risks / Trade-offs

- Branch mismatch for #44 → Verify the approved supplement and shared operation on the implementation base. Use contract-shaped stubs for callers while integrating; keep real transaction, refund and Compose acceptance open until the dependency is in place.
- Prototype privacy and dialog differences → Verify against approved rules and screen states during contract review and component acceptance.
- Scope drift and pagination totals leaking other clusters → Apply the same authorized join and filters to row and count queries. Exercise direct detail requests and changed Manager assignments in the isolated Core test database.
- Stale eligibility and interrupted submit → Rely on locked Core guards, stable operation identity and authorized detail refresh.

## Migration Plan

After contract approval, integrate #39/#41/#44 and generate Core OpenAPI 3.1 from runtime schemas before deploying the SPA consumers. Inspect the existing cancellation audit checks, booking/showtime indexes and replay constraints against Database Design §§2.5, 5.1–5.2. Validate the search plan with representative multi-cluster data before adding any index. Add a forward migration only for a demonstrated constraint or index gap and preserve existing booking, payment and audit records. Seed deterministic Manager, Admin and Staff scenarios across two clusters with pending, eligible, ineligible and cancelled bookings and both refund outcomes. Use test/demo seed paths and existing fixture helpers. Roll back routes and SPA together if needed while retaining committed financial and audit data and allowing the shared refund worker to drain.

## Verification

| Scenarios | Applicable test layers |
| --- | --- |
| Scoped search/detail, privacy, filter validation and list recovery | Vitest unit for schema and projection; Core Vitest/Supertest with isolated Postgres for pagination, counts, role/scope and error parity; React Testing Library for list/detail state changes; Playwright on Compose for Manager, Admin and Staff journeys and back navigation. |
| Confirmation, validation, guarded writes, replay and races | Vitest unit for reason and intent mapping; Core Supertest with isolated Postgres and independent connections for atomic writes, equality cutoff and competing check-in/cancellation; React Testing Library for dialog, focus and refresh; Playwright on Compose for Admin success/recovery and Manager read-only behavior. |
| Verified refund | Vitest and Core Supertest with stubbed Payment for pending, mismatch, duplicate and verified completion; React Testing Library for independent status rendering; Playwright on Compose for the real simulated refund handoff. Reuse Payment's integration regression suites for the shared contract. |

Follow `requirement.md` §§5–7 and Architecture §§7.1, 9.4, 10.3. Require at least eight unit cases per module, success and error integration coverage on each main endpoint, required component coverage and the Compose E2E/CI gates. Maintain service database isolation and the per-service QA-06 60% coverage thresholds. Record security checks, OpenAPI parity and published CI evidence. Notification has no new test surface for #46 because it has no new interaction in this workflow. Preserve its existing suite and CI coverage gate.
