## Why

Issue [#44](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/44) requires approved contracts for the booking lookup, ticket detail and cancellation flows in `SCR-BKG-06/07/08` before implementation. The existing checkout API and Payment compensation endpoints cover parts of the flow. `T-044-01` defines the missing public contracts for `UC-14/15` and the Notification OTP handoff.

## What Changes

- Define Core operations for code-only booking summary, OTP issuance and verification, authorized booking and ticket detail, and whole-booking cancellation with refund status.
- Specify credential precedence, allowed response fields, errors, idempotency, seat and ticket transitions, and the boundary between cancellation and verified refund.
- Extend `doc/api-design.md` in the documentation apply step and record team approval before the implementation changes proceed. Submit Guest checkout-grant access to QR detail as an explicit review decision.

## Capabilities

### New Capabilities

- `booking-lookup-cancellation-api` — API contracts for secure lookup, ticket disclosure, cancellation and refund status under FR-06/08/09, BR-36–42 and BR-102/103.

### Modified Capabilities

None.

## Impact

Core owns the public endpoints, booking-scoped grants and cancellation transaction. Notification delivers OTP through `S2S-06`. Payment executes and reconciles the refund through `S2S-03/04/05`. The later implementation changes consume these contracts for `SCR-BKG-06/07/08`. `BKG-04` keeps its approved checkout contract. This change delivers documentation and review. Runtime code, migrations, Admin UI, check-in UI and partial cancellation are outside its scope.
