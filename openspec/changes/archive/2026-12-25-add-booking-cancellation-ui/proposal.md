## Why

The authorized detail screen can display cancelled bookings and invalidated tickets. Guests and Customers still need to initiate an eligible whole-booking cancellation and see its independently verified refund status. T-044-06 of issue #44 completes that self-service journey (FR-09, UC-15, UF-07, BR-36–42).

## What Changes

- Add the authorized cancellation action on `SCR-BKG-07` and the `SCR-BKG-08` confirmation dialog. Present the booking, showtime, affected seats and concessions, ticket invalidation and the full simulated refund amount before the user confirms.
- Connect the dialog to `BKG-13`. Use current owner or booking-scoped OTP authority, stable intent keys for uncertain retries, and authorized `BKG-12` reads to reconcile committed, blocked and unknown outcomes.
- Present cancelled booking and unusable tickets alongside a separate pending or verified completed refund panel. Use the approved `SCR-BKG-08` wireframe and the shared cancelled-booking reference for review at 360, 768 and 1280 px.
- Keep this change on the existing detail route and Core contract. Admin cancellation, check-in implementation, partial cancellation, real gateway compensation and the account-history list are outside its scope.

## Capabilities

### New Capabilities

### Modified Capabilities

- `booking-lookup-ui` — Add self-service cancellation confirmation, uncertain-outcome recovery and verified refund presentation to authorized booking detail.

## Impact

- `apps/web` booking detail, existing dialog and ticket surfaces, and web/Compose tests. The change consumes `BKG-12/13` and the refund handoff completed in `T-044-04`. Core remains responsible for authorization, cancellation eligibility, seat and ticket state, and the verified refund projection.
