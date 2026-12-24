## Why

Issue [#44](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/44) now has booking lookup and scoped ticket access. `T-044-03` implements `BKG-13` so the authorized Guest or Customer can cancel an eligible booking under FR-09, UC-15 and BR-36–42.

## What Changes

- Add Core `POST /api/v1/bookings/{bookingId}/cancel` using the approved confirmation, authorization, idempotency and error contract from API Design §§2.1/6.6/11.9.
- Cancel the whole booking in one Core transaction, invalidate the issued tickets, release its booked seats, retain the booked prices and concessions, and record the cancellation audit and one full refund obligation.
- Make replay return the current cancellation and refund snapshot under current authorization. Keep the booking, seat, ticket and refund state consistent under concurrent cancellation, cutoff and check-in.
- Expose a Core cancellation operation that the future Admin path can call after applying BR-93 authorization and reason requirements. Publish runtime OpenAPI and verify the HTTP journey that will be used by SCR-BKG-08.

## Capabilities

### New Capabilities

### Modified Capabilities

- `booking-lookup-cancellation-api` — Add observable implementation requirements for `BKG-13` authorization, idempotent replay, atomic cancellation and its refund handoff.

## Impact

Core owns cancellation, replay, booking audit, ticket state and inventory release. The change consumes `BKG-12` and the OTP grants from `T-044-02` and uses the existing Payment compensation outbox contract from #42. `T-044-04` verifies refund coordination through `S2S-03/04/05`, and `T-044-06` implements the cancellation dialog and refund display. Admin-specific routes, production QR check-in and partial cancellation are outside `T-044-03`.
